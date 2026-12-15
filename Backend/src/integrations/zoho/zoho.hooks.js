import Payment from '../../models/Payment.js';
import TaxInvoice from '../../models/TaxInvoice.js';
import * as taxInvoiceService from '../../modules/finance/taxInvoice.service.js';
import logger from '../../utils/logger.js';
import * as client from './zoho.client.js';
import * as invoices from './zoho.invoices.js';
import * as payments from './zoho.payments.js';
import * as expenses from './zoho.expenses.js';
import * as manual from './zoho.manual.js';
import { getConfig, depositItemIdOf, rentalItemIdOf } from './zoho.config.js';

/**
 * Where business events reach Zoho.
 *
 * Same contract as the ledger hooks: nothing here may throw. A rider returning
 * a scooter must not fail because an accounting API is down, and every push is
 * idempotent, so anything missed is picked up by the retry endpoint rather
 * than being lost. That is the whole reason this file exists instead of the
 * services calling the push modules directly.
 */

const guard = (name, fn) => async (...args) => {
  try {
    await fn(...args);
  } catch (error) {
    logger.error(`Zoho hook ${name} failed: ${error.message}`);
  }
};

/**
 * Wraps a push so an unconfigured Zoho is a no-op rather than an error. Used
 * around the push half of each hook only: issuing a GST document is a legal
 * obligation that stands whether or not anyone connected an accounting tool,
 * so that half always runs.
 */
const push = async (label, fn) => {
  if (!client.isConfigured()) return;
  try {
    await fn();
  } catch (error) {
    logger.error(`Zoho push ${label} failed: ${error.message}`);
  }
};

/**
 * Issues whatever GST documents a booking is due and mirrors them to Zoho.
 *
 * Invoices are issued as the money comes in -- the rental when it is paid for,
 * each extension when that is paid for -- and the late fee at the return, once
 * it is known. Every step is idempotent, so this runs on each of those events
 * and on retries alike, and only does what is still missing.
 */
const issueAndPush = async (booking) => {
  const { invoices: documents, errors } = await taxInvoiceService.issueDueForBooking(booking);
  errors.forEach((message) => logger.error(`Tax invoice for ${booking.bookingId} not issued: ${message}`));
  if (!documents.length) return;

  // The deposit goes on an invoice of its own, as the deposit item. It is
  // collected together with the rental, so it goes once the rental is invoiced.
  const rentalInvoiced = documents.some((document) => (document.part || 'BASE') === 'BASE');
  if (rentalInvoiced && Number(booking.securityDeposit) > 0) {
    await push('deposit', () => payments.pushDeposit(booking));
  }

  for (const document of documents) {
    await push(`invoice ${document.invoiceNumber}`, () => invoices.pushDocument(document));
  }

  // Each settled payment is applied to the invoice it paid for.
  // A deferred deposit's own payment is not one of them: it pays the deposit invoice.
  const successful = await Payment.find({ booking: booking._id, status: 'SUCCESS', purpose: { $ne: 'DEPOSIT' } });
  for (const payment of successful) {
    await push(`payment ${payment._id}`, () => payments.pushPayment(payment));
  }
};

/**
 * The booking has been paid for: online or from the wallet when the rider
 * pays, in cash when it is collected at pickup. This is when the rental is
 * invoiced, so the rider holds a tax invoice for what they paid.
 */
export const onBookingPaid = guard('onBookingPaid', issueAndPush);

/** An extension has been paid for, and is invoiced on its own. */
export const onExtensionPaid = guard('onExtensionPaid', issueAndPush);

/**
 * A completed booking is the point at which the late fee is known, and the
 * last point at which a cash extension is certainly collected. Anything the
 * payment hooks missed is picked up here too.
 */
export const onBookingCompleted = guard('onBookingCompleted', issueAndPush);

/**
 * A cancelled booking that was never invoiced needs nothing: there is no
 * document to undo. One that was invoiced -- it was paid for, then cancelled --
 * is credited, never deleted, one credit note per invoice.
 */
export const onBookingCancelled = guard('onBookingCancelled', async (booking, reason) => {
  const issued = await TaxInvoice.find({
    booking: booking._id,
    documentType: 'INVOICE',
    status: 'ISSUED',
  });

  for (const invoice of issued) {
    try {
      const creditNote = await taxInvoiceService.issueCreditNote({
        invoiceId: invoice._id,
        reason: reason || 'Booking cancelled',
      });
      await push('credit note', () => invoices.pushDocument(creditNote));
    } catch (error) {
      logger.error(`Credit note for ${invoice.invoiceNumber} not issued: ${error.message}`);
    }
  }
});

/**
 * A deposit the rider deferred has now been paid. It goes to Zoho on its own
 * deposit invoice; pushDeposit skips a deferred deposit until this point.
 */
export const onDepositPaid = guard('onDepositPaid', async (booking) => {
  await push('deferred deposit', () => payments.pushDeposit(booking));
});

export const onDepositRefunded = guard('onDepositRefunded', async ({ booking, amount, date, reason, mode }) => {
  await push('deposit refund', () => payments.refundDeposit({
    bookingId: booking._id,
    amount,
    date,
    reason,
    mode: mode || booking.paymentMethod,
  }));
});

/**
 * Throws, for an admin about to create an invoice, when Zoho is connected but
 * an item the invoice would be billed as is not mapped. Unlike the hooks this
 * is meant to fail: the push would fail anyway, and the admin is on the
 * screen to fix it.
 */
export const assertManualInvoiceItemsMapped = async ({ rentalPlan, hasRental, hasDeposit }) => {
  if (!client.isConfigured()) return;
  const config = await getConfig();
  if (hasRental) rentalItemIdOf(config, rentalPlan);
  if (hasDeposit) depositItemIdOf(config);
};

/** An admin created an invoice by hand: file it, and settle it when it was marked Paid. */
export const onManualInvoiceCreated = guard('onManualInvoiceCreated', async (invoice) => {
  await push(`manual invoice ${invoice.invoiceId}`, () => manual.pushManualInvoice(invoice));
  await push(`manual invoice payment ${invoice.invoiceId}`, () => manual.pushManualPayment(invoice));
});

export const onExpenseRecorded =guard('onExpenseRecorded', async (expense) => {
  await push('expense', () => expenses.pushExpense(expense));
});

export const onExpenseUpdated = guard('onExpenseUpdated', async (expense) => {
  await push('expense update', () => expenses.pushExpense(expense, { allowUpdate: true }));
});
