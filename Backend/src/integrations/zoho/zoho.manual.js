import ZohoSync from '../../models/ZohoSync.js';
import Invoice from '../../models/Invoice.js';
import User from '../../models/User.js';
import logger from '../../utils/logger.js';
import { NotFoundError, BadRequestError } from '../../utils/errors.js';
import * as client from './zoho.client.js';
import * as customers from './zoho.customers.js';
import * as invoices from './zoho.invoices.js';
import * as lookups from './zoho.lookups.js';
import { zohoModeOf, depositAccountFor } from './zoho.payments.js';
import { getConfig, assertReadyFor } from './zoho.config.js';

/**
 * Invoices an admin writes by hand (Tax & Billing -> Create invoice).
 *
 * They have no booking and no rider, so they cannot go through the TaxInvoice
 * path. The customer is whoever the admin typed: matched to a rider by phone
 * when there is one, otherwise created as a plain Zoho contact. Everything
 * else -- payload, status, rounding -- is shared with the booking invoices.
 */

const INVOICE_ENTITY = 'MANUAL_INVOICE';
const PAYMENT_ENTITY = 'MANUAL_PAYMENT';

const round = (n) => Math.round((Number(n) || 0) * 100) / 100;
const last10 = (phone) => String(phone || '').replace(/\D/g, '').slice(-10);

const recordFor = async (entity, localId, localModel) => {
  const existing = await ZohoSync.findOne({ entity, localId });
  return existing || new ZohoSync({ entity, localModel, localId });
};

const loadInvoice = async (invoiceOrId) => {
  const invoice = typeof invoiceOrId === 'object' && invoiceOrId?._id
    ? invoiceOrId
    : await Invoice.findById(invoiceOrId);
  if (!invoice || invoice.source !== 'MANUAL') throw new NotFoundError('Manual invoice not found');
  return invoice;
};

/** A rider with this phone is reused, so their invoices sit under one contact. */
const customerIdFor = async (invoice, config) => {
  const phone = last10(invoice.customerPhone);
  if (phone) {
    const user = await User.findOne({ phone: new RegExp(`${phone}$`) });
    if (user) return customers.syncCustomer(user);
  }

  const name = String(invoice.customerName || '').trim() || 'Customer';
  const contactName = phone ? `${name} (${phone})` : name;
  const localId = `manual:${contactName.toLowerCase()}`;

  const record = await recordFor('CONTACT', localId, 'Invoice');
  if (record.zohoId) return record.zohoId;

  const payload = {
    contact_name: contactName,
    contact_type: 'customer',
    customer_sub_type: 'individual',
    gst_treatment: 'consumer',
    place_of_supply: config.supplierStateCode,
    contact_persons: [{
      first_name: name,
      email: invoice.customerEmail || '',
      phone: invoice.customerPhone || '',
      mobile: invoice.customerPhone || '',
      is_primary_contact: true,
    }],
  };

  let contact;
  try {
    contact = (await client.post('/contacts', payload)).contact;
  } catch (error) {
    // 3062: the contact already exists in Zoho under this name, so adopt it.
    if (!/\b3062\b/.test(error.message || '')) throw error;
    const found = await client.get('/contacts', { contact_name: contactName });
    contact = (found.contacts || [])[0];
    if (!contact) throw error;
  }

  record.zohoId = contact.contact_id;
  record.zohoNumber = contact.contact_name;
  record.status = 'SYNCED';
  record.syncedAt = new Date();
  record.payload = payload;
  await record.save();
  return record.zohoId;
};

/**
 * The liability account the deposit line is credited to. When none is mapped,
 * a single active liability account named like a deposit is adopted, because
 * that is the only account this line can belong to; anything less certain is
 * left for the admin to map rather than guessed.
 */
const withDepositAccount = async (config) => {
  if (config.accounts?.securityDeposit) return config;

  const candidates = (await lookups.listLiabilityAccounts())
    .filter((account) => /deposit/i.test(account.name));
  if (candidates.length !== 1) {
    throw new BadRequestError(
      'No Zoho account mapped for security deposit. Map one under Zoho Books -> Mapping -> Security deposit account'
    );
  }

  logger.info(`Zoho security deposit account not mapped; using "${candidates[0].name}"`);
  return { ...config, accounts: { ...config.accounts, securityDeposit: candidates[0].id } };
};

/** The manual invoice shaped like an issued tax document, which is what the shared payload builder reads. */
const asDocument = (invoice, config) => {
  const rate = Number.parseFloat(invoice.gstRate) || 0;
  const line = (name, amount, sac) => ({
    name, description: invoice.description || '', rate: amount, quantity: 1, unit: 'nos', sac, taxRate: rate,
  });

  const lineItems = [];
  if (invoice.baseAmount > 0) {
    lineItems.push(line(invoice.vehicleName ? `Rental - ${invoice.vehicleName}` : 'Vehicle rental', invoice.baseAmount, config.sac?.rental));
  }
  if (invoice.serviceFee > 0) lineItems.push(line('Service fee', invoice.serviceFee, config.sac?.serviceFee));
  if (invoice.platformFee > 0) lineItems.push(line('Platform fee', invoice.platformFee, config.sac?.platformFee));

  return {
    _id: invoice._id,
    documentType: 'INVOICE',
    invoiceNumber: invoice.invoiceId,
    bookingId: invoice.bookingId || '',
    date: invoice.date,
    placeOfSupply: config.supplierStateCode,
    gstTreatment: 'consumer',
    totalAmount: invoice.totalAmount,
    depositLine: round(invoice.securityDeposit),
    discountAmount: 0,
    lineItems,
  };
};

/** Pushes one manual invoice. Idempotent, like every other push. */
export const pushManualInvoice = async (invoiceOrId, { force = false } = {}) => {
  const invoice = await loadInvoice(invoiceOrId);
  const localId = String(invoice._id);

  const record = await recordFor(INVOICE_ENTITY, localId, 'Invoice');
  if (record.zohoId && !force) return record.zohoId;

  const config = await getConfig();
  assertReadyFor(config, 'INVOICE');

  record.attempts += 1;
  record.lastAttemptAt = new Date();

  try {
    const document = asDocument(invoice, config);
    if (!document.lineItems.length) throw new BadRequestError('Invoice has no amount to bill');

    const customerId = await customerIdFor(invoice, config);
    const payloadConfig = document.depositLine > 0 ? await withDepositAccount(config) : config;
    const payload = invoices.buildPayload(document, customerId, payloadConfig);
    const params = config.useOwnInvoiceNumbers ? { ignore_auto_number_generation: true } : {};

    const created = (await client.post('/invoices', payload, params)).invoice;
    record.zohoId = created.invoice_id;
    record.zohoNumber = created.invoice_number;
    record.payload = payload;
    await record.save();

    if (round(created.total) !== round(invoice.totalAmount)) {
      try {
        await invoices.alignInvoiceTotal(document, { entity: INVOICE_ENTITY });
      } catch (error) {
        logger.warn(`Zoho invoice ${record.zohoNumber} not rounded to the local total: ${error.message}`);
      }
    }

    try {
      await client.post(`/invoices/${record.zohoId}/status/sent`);
    } catch (error) {
      logger.warn(`Zoho invoice ${record.zohoNumber} created but not marked sent: ${error.message}`);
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

/** A manual invoice marked Paid is settled in Zoho too, so it does not sit as receivable. */
export const pushManualPayment = async (invoiceOrId, { force = false } = {}) => {
  const invoice = await loadInvoice(invoiceOrId);
  if (invoice.status !== 'Paid') return null;

  const localId = String(invoice._id);
  const record = await recordFor(PAYMENT_ENTITY, localId, 'Invoice');
  if (record.zohoId && !force) return record.zohoId;

  const config = await getConfig();
  assertReadyFor(config, 'PAYMENT');

  const zohoInvoiceId = await pushManualInvoice(invoice);
  const invoiceRecord = await ZohoSync.findOne({ entity: INVOICE_ENTITY, localId });

  record.attempts += 1;
  record.lastAttemptAt = new Date();

  try {
    const { invoice: zohoInvoice } = await client.get(`/invoices/${zohoInvoiceId}`);
    const applied = Math.min(round(invoice.totalAmount), round(zohoInvoice.balance));
    if (applied <= 0) {
      record.status = 'SKIPPED';
      record.lastError = 'Zoho invoice has no balance to settle';
      await record.save();
      return null;
    }

    const accountId = depositAccountFor(invoice.paymentMethod, config);
    if (!accountId) throw new BadRequestError(`No Zoho account mapped for payment method ${invoice.paymentMethod}`);

    const payload = {
      customer_id: invoiceRecord.payload.customer_id,
      payment_mode: zohoModeOf(invoice.paymentMethod),
      amount: applied,
      date: new Date(invoice.date).toISOString().slice(0, 10),
      reference_number: invoice.invoiceId,
      account_id: accountId,
      invoices: [{ invoice_id: zohoInvoiceId, amount_applied: applied }],
      description: `Manual invoice ${invoice.invoiceId}`,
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

/** Retry-button driver: manual invoices (and their payments) not yet in Zoho. */
export const pushPendingManual = async ({ limit = 50 } = {}) => {
  const synced = await ZohoSync.find({ entity: INVOICE_ENTITY, status: 'SYNCED' }).distinct('localId');
  const pending = await Invoice.find({ source: 'MANUAL', deletedAt: null, _id: { $nin: synced } })
    .sort({ date: 1 }).limit(limit);

  const result = { attempted: pending.length, synced: 0, failed: 0, errors: [] };
  for (const invoice of pending) {
    try {
      await pushManualInvoice(invoice);
      await pushManualPayment(invoice);
      result.synced += 1;
    } catch (error) {
      result.failed += 1;
      result.errors.push({ invoiceNumber: invoice.invoiceId, message: error.message });
    }
  }
  return result;
};
