import ZohoSync from '../../models/ZohoSync.js';
import TaxInvoice from '../../models/TaxInvoice.js';
import Payment from '../../models/Payment.js';
import Booking from '../../models/Booking.js';
import logger from '../../utils/logger.js';
import { NotFoundError, BadRequestError } from '../../utils/errors.js';
import * as client from './zoho.client.js';
import * as customers from './zoho.customers.js';
import * as invoices from './zoho.invoices.js';
import { getConfig, assertReadyFor } from './zoho.config.js';

/**
 * Money received, and deposits returned.
 *
 * Zoho draws a hard line that the rest of this app does not: a payment against
 * a rental invoice is revenue collection, while a security deposit is a
 * liability that attracts no GST until it is either refunded or forfeited. The
 * deposit is billed on an invoice of its own as the mapped deposit item, whose
 * account is that liability, so keeping both in one module keeps that
 * distinction in one place.
 *
 * Deposits pushed before the item existed went in as customer advances
 * (`is_advance_payment`) and stay that way; their refunds still go against
 * the advance.
 */

const toZohoDate = (date) => new Date(date).toISOString().slice(0, 10);
const round = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Our payment vocabulary mapped onto Zoho's fixed list.
const PAYMENT_MODE = {
  UPI: 'banktransfer',
  CARD: 'creditcard',
  NET_BANKING: 'banktransfer',
  ONLINE: 'banktransfer',
  BANK_TRANSFER: 'banktransfer',
  CHEQUE: 'check',
  CASH: 'cash',
  WALLET: 'others',
};

export const zohoModeOf = (method) => PAYMENT_MODE[String(method || '').toUpperCase()] || 'others';

/**
 * Which Zoho account the money landed in. Cash collected at a hub is not in the
 * bank yet, and wallet credit never was, so neither may be booked to bank.
 */
export const depositAccountFor = (method, config) => {
  const normalised = String(method || '').toUpperCase();
  if (normalised === 'CASH') return config.accounts?.cash;
  if (normalised === 'WALLET') return config.accounts?.wallet || config.accounts?.bank;
  return config.accounts?.bank;
};

const recordFor = async (entity, localId, localModel) => {
  const existing = await ZohoSync.findOne({ entity, localId });
  return existing || new ZohoSync({ entity, localModel, localId });
};

/**
 * The invoice a payment paid for: its own for an extension, the rental's for
 * everything else. A rental invoice from before invoices were split has no
 * `part`, and is the rental's all the same.
 */
const invoiceForPayment = (payment) => TaxInvoice.findOne({
  booking: payment.booking,
  documentType: 'INVOICE',
  ...(payment.purpose === 'EXTENSION'
    ? { part: 'EXTENSION', payment: payment._id }
    : { part: { $in: ['BASE', null] } }),
});

/**
 * Applies a payment against the tax invoice it paid for.
 *
 * The invoice must already be in Zoho, so it is pushed first if needed -- a
 * payment that applied to nothing would sit as an unallocated credit and the
 * invoice would still read as unpaid.
 */
export const pushPayment = async (paymentOrId, { force = false } = {}) => {
  const payment = typeof paymentOrId === 'object' && paymentOrId?._id
    ? paymentOrId
    : await Payment.findById(paymentOrId);
  if (!payment) throw new NotFoundError('Payment not found');

  // A deferred deposit is paid against its own deposit invoice.
  if (payment.purpose === 'DEPOSIT') return pushDeposit(payment.booking, { force });

  const localId = String(payment._id);
  const record = await recordFor('PAYMENT', localId, 'Payment');
  if (record.zohoId && !force) return record.zohoId;

  const config = await getConfig();
  assertReadyFor(config, 'PAYMENT');

  const taxInvoice = await invoiceForPayment(payment);
  if (!taxInvoice) {
    throw new BadRequestError('The payment has no tax invoice yet, so it cannot be applied');
  }

  record.attempts += 1;
  record.lastAttemptAt = new Date();

  try {
    const zohoInvoiceId = await invoices.pushDocument(taxInvoice);
    // Zoho's total can be paise off ours (see alignInvoiceTotal), and a
    // payment larger than its balance is rejected outright.
    const zohoInvoice = await invoices.alignInvoiceTotal(taxInvoice);
    const customerId = await customers.customerIdFor(taxInvoice.user);

    const accountId = depositAccountFor(payment.method, config);
    if (!accountId) throw new BadRequestError(`No Zoho account mapped for payment method ${payment.method}`);

    // The rental payment carries the security deposit too, and that part is
    // already in Zoho against its deposit invoice (pushDeposit). Sending it again here
    // would count the same money twice. Not so when the rider deferred the
    // deposit: then the rental payment never included it.
    const booking = payment.purpose === 'EXTENSION'
      ? null
      : await Booking.findById(payment.booking).select('securityDeposit depositPayLater');
    const deposit = booking && !booking.depositPayLater ? round(booking.securityDeposit) : 0;
    const amount = round(Math.max(0, round(payment.amount) - deposit));
    if (amount <= 0) throw new BadRequestError('Nothing left to apply once the deposit is taken off');

    // Zoho rejects an application larger than the invoice balance, and a
    // booking can be paid in instalments, so never apply more than is due.
    const applied = Math.min(amount, round(zohoInvoice.balance));
    if (applied <= 0) throw new BadRequestError(`Zoho invoice ${zohoInvoice.invoice_number} is already paid`);

    const payload = {
      customer_id: customerId,
      payment_mode: zohoModeOf(payment.method),
      amount,
      date: toZohoDate(payment.paidAt || payment.updatedAt || new Date()),
      reference_number: payment.razorpayPaymentId || payment.zohoPaymentId || String(payment._id),
      account_id: accountId,
      invoices: [{ invoice_id: zohoInvoiceId, amount_applied: applied }],
      description: `Booking ${taxInvoice.bookingId || ''}`.trim(),
    };

    const data = await client.post('/customerpayments', payload);
    record.zohoId = data.payment.payment_id;
    record.zohoNumber = data.payment.payment_number || null;
    record.status = 'SYNCED';
    record.syncedAt = new Date();
    record.lastError = null;
    record.payload = payload;
    await record.save();
    return record.zohoId;
  } catch (error) {
    record.status = 'FAILED';
    record.lastError = error.message;
    await record.save();
    throw error;
  }
};

/**
 * The rental invoice's GST particulars, which the deposit invoice and its
 * credit note repeat so Zoho reads them as the same customer and supply.
 */
const depositDocumentFor = async (booking, fields, config) => {
  const rental = await TaxInvoice.findOne({
    booking: booking._id,
    documentType: 'INVOICE',
    part: { $in: ['BASE', null] },
  }).select('placeOfSupply gstTreatment customer');

  return {
    bookingId: booking.bookingId,
    placeOfSupply: rental?.placeOfSupply || config.supplierStateCode,
    gstTreatment: rental?.gstTreatment || 'consumer',
    customer: rental?.customer,
    discountAmount: 0,
    lineItems: [],
    ...fields,
  };
};

/**
 * The deposit billed as the mapped deposit item, on an invoice of its own.
 *
 * Kept off the rental invoice because that one is a filed GST document whose
 * total must match what the rider was invoiced, and because a deferred deposit
 * is paid long after it. Returns the Zoho invoice id.
 */
const pushDepositInvoice = async (booking, { customerId, amount, date, config }) => {
  const record = await recordFor('DEPOSIT_INVOICE', String(booking._id), 'Booking');
  if (record.zohoId) return record.zohoId;

  record.attempts += 1;
  record.lastAttemptAt = new Date();

  try {
    const document = await depositDocumentFor(booking, {
      documentType: 'INVOICE',
      invoiceNumber: `DEP-${booking.bookingId}`,
      date,
      depositLine: amount,
    }, config);
    const payload = invoices.buildPayload(document, customerId, config);
    const params = config.useOwnInvoiceNumbers ? { ignore_auto_number_generation: true } : {};

    const created = (await client.post('/invoices', payload, params)).invoice;
    record.zohoId = created.invoice_id;
    record.zohoNumber = created.invoice_number;
    record.payload = payload;
    await record.save();

    try {
      await client.post(`/invoices/${record.zohoId}/status/sent`);
    } catch (error) {
      logger.warn(`Zoho deposit invoice ${record.zohoNumber} created but not marked sent: ${error.message}`);
    }

    record.status = 'SYNCED';
    record.syncedAt = new Date();
    record.lastError = null;
    await record.save();
    return record.zohoId;
  } catch (error) {
    record.status = 'FAILED';
    record.lastError = error.message;
    await record.save();
    throw error;
  }
};

/**
 * Records a security deposit: invoiced as the deposit item, then paid.
 *
 * The item posts to a liability account, so Zoho holds the deposit as owed to
 * the rider rather than as income. This is the single correction that most
 * changes the filed numbers: a deposit booked as revenue would be taxed, and
 * it is not a supply at all until it is forfeited.
 */
export const pushDeposit = async (bookingOrId, { force = false } = {}) => {
  const booking = typeof bookingOrId === 'object' && bookingOrId?._id
    ? bookingOrId
    : await Booking.findById(bookingOrId);
  if (!booking) throw new NotFoundError('Booking not found');

  const amount = round(booking.securityDeposit);
  if (amount <= 0) return null;

  // A deferred deposit is pushed once it is paid, as its own payment: its own
  // method (and so account), date and reference. Until then there is nothing
  // to record.
  let depositPayment = null;
  if (booking.depositPayLater) {
    depositPayment = await Payment.findOne({ booking: booking._id, purpose: 'DEPOSIT', status: 'SUCCESS' });
    if (!depositPayment) return null;
  }
  const method = depositPayment?.method || booking.paymentMethod;

  const localId = String(booking._id);
  const record = await recordFor('DEPOSIT', localId, 'Booking');
  if (record.zohoId && !force) return record.zohoId;

  const config = await getConfig();
  assertReadyFor(config, 'DEPOSIT');

  record.attempts += 1;
  record.lastAttemptAt = new Date();

  try {
    const customerId = await customers.customerIdFor(booking.user);
    const accountId = depositAccountFor(method, config);
    if (!accountId) throw new BadRequestError(`No Zoho account mapped for ${method}`);

    const date = toZohoDate(depositPayment?.paidAt || booking.actualPickupAt || booking.startDate || new Date());
    const zohoInvoiceId = await pushDepositInvoice(booking, { customerId, amount, date, config });

    const payload = {
      customer_id: customerId,
      payment_mode: zohoModeOf(method),
      amount,
      date,
      reference_number: `DEP-${booking.bookingId}`,
      account_id: accountId,
      invoices: [{ invoice_id: zohoInvoiceId, amount_applied: amount }],
      description: `Security deposit, booking ${booking.bookingId}`,
    };

    const data = await client.post('/customerpayments', payload);
    record.zohoId = data.payment.payment_id;
    record.zohoNumber = data.payment.payment_number || null;
    record.status = 'SYNCED';
    record.syncedAt = new Date();
    record.lastError = null;
    record.payload = payload;
    await record.save();
    return record.zohoId;
  } catch (error) {
    record.status = 'FAILED';
    record.lastError = error.message;
    await record.save();
    throw error;
  }
};

/**
 * The amount being returned, credited against the deposit invoice as the same
 * item, so it comes off the liability. Returns the Zoho credit note id. What
 * is kept back (netted against a late fee or damage) is not credited.
 */
const pushDepositCreditNote = async (booking, { depositInvoice, amount, date, reason, config }) => {
  const record = await recordFor('DEPOSIT_CREDIT_NOTE', String(booking._id), 'Booking');
  if (record.zohoId) return record.zohoId;

  record.attempts += 1;
  record.lastAttemptAt = new Date();

  try {
    const document = await depositDocumentFor(booking, {
      documentType: 'CREDIT_NOTE',
      invoiceNumber: `CN-DEP-${booking.bookingId}`,
      date,
      depositLine: amount,
      reason: reason || 'Security deposit returned',
    }, config);
    const payload = invoices.buildPayload(document, depositInvoice.payload.customer_id, config);
    const params = {
      invoice_id: depositInvoice.zohoId,
      ...(config.useOwnInvoiceNumbers ? { ignore_auto_number_generation: true } : {}),
    };

    const created = (await client.post('/creditnotes', payload, params)).creditnote;
    record.zohoId = created.creditnote_id;
    record.zohoNumber = created.creditnote_number;
    record.payload = payload;
    await record.save();

    try {
      await client.post(`/creditnotes/${record.zohoId}/status/open`);
    } catch (error) {
      logger.warn(`Zoho deposit credit note ${record.zohoNumber} created but not opened: ${error.message}`);
    }

    record.status = 'SYNCED';
    record.syncedAt = new Date();
    record.lastError = null;
    await record.save();
    return record.zohoId;
  } catch (error) {
    record.status = 'FAILED';
    record.lastError = error.message;
    await record.save();
    throw error;
  }
};

/**
 * Refunds a deposit: credited and paid out against its deposit invoice, or,
 * for a deposit pushed as an advance before the deposit item existed, against
 * that advance.
 *
 * Keyed by booking rather than by any refund row, because a deposit is settled
 * once per rental; `amount` is whatever survived a late fee or damage netting.
 */
export const refundDeposit = async ({ bookingId, amount, date, reason, mode = 'CASH' }) => {
  const booking = await Booking.findById(bookingId);
  if (!booking) throw new NotFoundError('Booking not found');

  const value = round(amount);
  if (value <= 0) throw new BadRequestError('Refund amount must be positive');

  const localId = String(booking._id);
  const [depositRecord, depositInvoice] = await Promise.all([
    ZohoSync.findOne({ entity: 'DEPOSIT', localId }),
    ZohoSync.findOne({ entity: 'DEPOSIT_INVOICE', localId }),
  ]);
  if (!depositRecord?.zohoId) {
    throw new BadRequestError('The deposit was never pushed to Zoho, so there is nothing to refund against');
  }

  const record = await recordFor('DEPOSIT_REFUND', localId, 'Booking');
  if (record.zohoId) return record.zohoId;

  const config = await getConfig();
  assertReadyFor(config, 'DEPOSIT_REFUND');

  record.attempts += 1;
  record.lastAttemptAt = new Date();

  try {
    const fromAccountId = depositAccountFor(mode, config);
    if (!fromAccountId) throw new BadRequestError(`No Zoho account mapped for ${mode}`);

    const payload = {
      date: toZohoDate(date || new Date()),
      amount: value,
      refund_mode: zohoModeOf(mode),
      from_account_id: fromAccountId,
      reference_number: `REF-DEP-${booking.bookingId}`,
      description: reason || 'Deposit returned at checkout',
    };

    if (depositInvoice?.zohoId) {
      const creditNoteId = await pushDepositCreditNote(booking, {
        depositInvoice, amount: value, date: payload.date, reason, config,
      });
      const data = await client.post(`/creditnotes/${creditNoteId}/refunds`, payload);
      record.zohoId = data.creditnote_refund?.creditnote_refund_id || creditNoteId;
    } else {
      const data = await client.post(`/customerpayments/${depositRecord.zohoId}/refunds`, payload);
      record.zohoId = data.refund?.payment_refund_id || data.payment_refund?.payment_refund_id || depositRecord.zohoId;
    }
    record.status = 'SYNCED';
    record.syncedAt = new Date();
    record.lastError = null;
    record.payload = payload;
    await record.save();
    return record.zohoId;
  } catch (error) {
    record.status = 'FAILED';
    record.lastError = error.message;
    await record.save();
    throw error;
  }
};

/** Pushes successful payments that have an invoice in Zoho but no payment yet. */
export const pushPendingPayments = async ({ limit = 50 } = {}) => {
  const synced = await ZohoSync.find({ entity: 'PAYMENT', status: 'SYNCED' }).distinct('localId');
  const invoicedBookings = await TaxInvoice.find({ documentType: 'INVOICE' }).distinct('booking');

  const payments = await Payment.find({
    _id: { $nin: synced },
    status: 'SUCCESS',
    // Deferred deposits go with the held deposits below.
    purpose: { $ne: 'DEPOSIT' },
    booking: { $in: invoicedBookings },
  }).sort({ paidAt: 1 }).limit(limit);

  const result = { attempted: payments.length, synced: 0, failed: 0, errors: [] };

  // Deposits still held for an invoiced rental, so the rental
  // payments below -- which leave the deposit out -- add up. One already
  // returned is not sent: it would sit in Zoho as a deposit nobody owes.
  // localId is a string, so the synced set is filtered here rather than in
  // the query, where it would never match an ObjectId.
  const syncedDeposits = new Set(await ZohoSync.find({ entity: 'DEPOSIT', status: 'SYNCED' }).distinct('localId'));
  const held = await Booking.find({
    _id: { $in: invoicedBookings.filter((id) => !syncedDeposits.has(String(id))) },
    depositStatus: 'COLLECTED',
    securityDeposit: { $gt: 0 },
  }).limit(limit);
  for (const booking of held) {
    try {
      await pushDeposit(booking);
    } catch (error) {
      result.errors.push({ bookingId: booking.bookingId, message: `deposit: ${error.message}` });
    }
  }

  for (const payment of payments) {
    try {
      await pushPayment(payment);
      result.synced += 1;
    } catch (error) {
      result.failed += 1;
      result.errors.push({ paymentId: String(payment._id), message: error.message });
    }
  }
  return result;
};
