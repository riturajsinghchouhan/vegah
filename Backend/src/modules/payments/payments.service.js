import Payment from '../../models/Payment.js';
import Booking from '../../models/Booking.js';
import Wallet from '../../models/Wallet.js';
import WalletTransaction from '../../models/WalletTransaction.js';
import { NotFoundError, BadRequestError } from '../../utils/errors.js';
import * as gateway from './gateway.js';
import { handleStatusTransition } from '../bookings/bookings.service.js';
import { BOOKING_STATUS } from '../bookings/bookings.constants.js';
import * as ledgerHooks from '../ledger/hooks.js';
import * as cod from '../settings/cod.js';
import { bookingChargeAmount } from '../bookings/deposit.utils.js';

// Booking states that still accept a payment attempt.
const PAYABLE_BOOKING_STATUSES = [
  BOOKING_STATUS.RESERVED,
  BOOKING_STATUS.PENDING_VERIFICATION,
  BOOKING_STATUS.PAYMENT_INITIATED,
  BOOKING_STATUS.PAYMENT_FAILED,
];

/**
 * A booking must never be charged twice. handleStatusTransition is idempotent --
 * it returns early when the booking is already in the target status -- so a
 * repeated payment call used to sail through and report success while taking the
 * money again. The payment record is the only reliable "already paid" marker.
 */
const assertNotAlreadyPaid = async (bookingId) => {
  const settled = await Payment.findOne({ booking: bookingId, status: 'SUCCESS' });
  if (settled) {
    throw new BadRequestError('This booking has already been paid for.');
  }
};

const isDuplicateKeyError = (error) => error?.code === 11000;

export const initiatePayment = async (bookingId, userId, method = 'UPI') => {
  const booking = await Booking.findById(bookingId).select('-kycDocuments');
  if (!booking) throw new NotFoundError('Booking not found');

  if (booking.user.toString() !== userId) {
    throw new BadRequestError('Unauthorized access to this booking');
  }

  if (!PAYABLE_BOOKING_STATUSES.includes(booking.status)) {
    throw new BadRequestError(`Cannot initiate payment for a booking with status: ${booking.status}`);
  }

  await assertNotAlreadyPaid(booking._id);

  // The full total, or the total less the deposit when the rider is paying
  // the deposit later.
  const amount = bookingChargeAmount(booking);

  // Opened on whichever gateway the admin has selected (Settings > Payments).
  const order = await gateway.createOrder({
    amount,
    receipt: booking.bookingId,
    description: 'Booking payment',
    notes: { bookingId: booking._id.toString(), userId: String(userId) },
  });

  const payment = await Payment.create({
    booking: booking._id,
    amount,
    method,
    status: 'INITIATED',
    ...order.paymentFields,
    idempotencyKey: `pay-${booking._id}-${Date.now()}`,
  });

  // Update booking status
  await handleStatusTransition(bookingId, BOOKING_STATUS.PAYMENT_INITIATED);

  return {
    payment,
    ...order.checkout,
    amount,
    currency: 'INR',
    bookingId: booking.bookingId,
  };
};

/**
 * Confirms an online booking payment with the gateway it was opened on. Called
 * by the app once checkout closes, and by the Zoho webhook, so a second call
 * for a payment already confirmed just returns it.
 *
 * Without the gateway's proof nothing is marked paid. This used to accept a
 * call with no signature at all as verified.
 */
export const verifyPayment = async ({ bookingId, userId, method, ...checkout }) => {
  const booking = await Booking.findById(bookingId).select('-kycDocuments');
  if (!booking) throw new NotFoundError('Booking not found');

  if (userId && booking.user.toString() !== String(userId)) {
    throw new BadRequestError('Unauthorized access to this booking');
  }

  const payment = await Payment.findOne({
    booking: booking._id,
    purpose: 'BOOKING',
    ...gateway.orderQueryFrom(checkout),
  });
  if (!payment) throw new NotFoundError('Payment record not found');

  if (payment.status === 'SUCCESS') return { payment, booking };

  const verdict = await gateway.confirm(payment, checkout);
  if (verdict.status === 'FAILED') {
    payment.status = 'FAILED';
    await payment.save();
    await handleStatusTransition(bookingId, BOOKING_STATUS.PAYMENT_FAILED);
    throw new BadRequestError(verdict.message);
  }

  // Claimed atomically: the app and the webhook can both get here.
  const claimed = await Payment.findOneAndUpdate(
    { _id: payment._id, status: { $ne: 'SUCCESS' } },
    {
      status: 'SUCCESS',
      ...verdict.fields,
      method: method || payment.method,
      paidAt: new Date(),
    },
    { new: true },
  );
  if (!claimed) {
    return { payment: await Payment.findById(payment._id), booking: await Booking.findById(bookingId).select('-kycDocuments') };
  }

  const updatedBooking = await handleStatusTransition(bookingId, BOOKING_STATUS.PENDING_VERIFICATION);

  // Non-blocking: a ledger problem must not fail a verified payment.
  await ledgerHooks.onPaymentSucceeded(claimed, booking);

  return { payment: claimed, booking: updatedBooking };
};

/**
 * "Pay with Cash" -- money changes hands at the hub, but the booking still has to
 * leave RESERVED or the 15-minute reservation TTL quietly expires it. This records
 * a PENDING cash payment and moves the booking into the same PENDING_VERIFICATION
 * queue the online and wallet flows use, so an admin can approve it.
 */
export const payWithCash = async (bookingId, userId) => {
  const booking = await Booking.findById(bookingId).select('-kycDocuments');
  if (!booking) throw new NotFoundError('Booking not found');

  if (booking.user.toString() !== userId) {
    throw new BadRequestError('Unauthorized access to this booking');
  }

  if (!PAYABLE_BOOKING_STATUSES.includes(booking.status)) {
    throw new BadRequestError(`Cannot pay for a booking with status: ${booking.status}`);
  }

  await assertNotAlreadyPaid(booking._id);

  // The COD switch. Checked here rather than only at booking creation because
  // this is where the method is actually set, and a booking taken before the
  // switch was thrown is still allowed through.
  await cod.assertBookingPayableInCash(booking);

  const amount = bookingChargeAmount(booking);
  const existing = await Payment.findOne({ booking: booking._id, method: 'CASH', status: 'PENDING' });
  // A retried checkout may have switched between paying in full and deferring
  // the deposit, so a pending row follows the booking's current amount.
  if (existing && existing.amount !== amount) {
    existing.amount = amount;
    await existing.save();
  }
  const payment = existing || await Payment.create({
    booking: booking._id,
    amount,
    method: 'CASH',
    status: 'PENDING', // settled by the admin at handover
    idempotencyKey: `pay-cash-${booking._id}`,
  });

  booking.paymentMethod = 'CASH';
  await booking.save();

  const updatedBooking = booking.status === BOOKING_STATUS.PENDING_VERIFICATION
    ? booking
    : await handleStatusTransition(bookingId, BOOKING_STATUS.PENDING_VERIFICATION);

  return { payment, booking: updatedBooking };
};

export const payWithWallet = async (bookingId, userId) => {
  const booking = await Booking.findById(bookingId).select('-kycDocuments');
  if (!booking) throw new NotFoundError('Booking not found');

  if (booking.user.toString() !== userId) {
    throw new BadRequestError('Unauthorized access to this booking');
  }

  if (!PAYABLE_BOOKING_STATUSES.includes(booking.status)) {
    throw new BadRequestError(`Cannot pay for a booking with status: ${booking.status}`);
  }

  await assertNotAlreadyPaid(booking._id);

  const amount = bookingChargeAmount(booking);

  // Claim the payment BEFORE touching the wallet. The key is stable per booking,
  // so the unique index on idempotencyKey is what actually stops two concurrent
  // taps from both debiting. Debiting first (as this used to) meant a second call
  // took the money again before anything could reject it.
  let payment;
  try {
    payment = await Payment.create({
      booking: booking._id,
      amount,
      method: 'WALLET',
      status: 'INITIATED',
      idempotencyKey: `pay-wallet-${booking._id}`,
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new BadRequestError('A wallet payment for this booking is already being processed.');
    }
    throw error;
  }

  let wallet = await Wallet.findOne({ user: userId });
  if (!wallet) {
    wallet = await Wallet.create({ user: userId, balance: 0 });
  }

  if (wallet.balance < amount) {
    // Release the claim so the customer can retry once they have topped up.
    await Payment.deleteOne({ _id: payment._id });
    throw new BadRequestError(`Insufficient wallet balance (₹${wallet.balance}). Booking total is ₹${amount}. Please add funds to your wallet.`);
  }

  // Deduct amount from wallet
  wallet.balance -= amount;
  await wallet.save();

  // Create Wallet Transaction
  const walletTxn = await WalletTransaction.create({
    wallet: wallet._id,
    type: 'DEBIT',
    amount,
    description: `Paid for Booking #${booking.bookingId}`,
    referenceType: 'BOOKING_PAYMENT',
    referenceId: booking._id,
  });

  payment.status = 'SUCCESS';
  payment.paidAt = new Date();
  await payment.save();

  // Transition Booking to PENDING_VERIFICATION
  const updatedBooking = await handleStatusTransition(bookingId, BOOKING_STATUS.PENDING_VERIFICATION);

  // Non-blocking: wallet credit already moved, the ledger just records it.
  await ledgerHooks.onBookingPaidFromWallet({
    booking,
    amount,
    transactionId: walletTxn?._id,
    date: payment.paidAt,
  });

  return { payment, booking: updatedBooking };
};
