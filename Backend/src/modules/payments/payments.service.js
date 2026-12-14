import Razorpay from 'razorpay';
import crypto from 'crypto';
import Payment from '../../models/Payment.js';
import Booking from '../../models/Booking.js';
import Wallet from '../../models/Wallet.js';
import WalletTransaction from '../../models/WalletTransaction.js';
import env from '../../config/env.js';
import { NotFoundError, BadRequestError } from '../../utils/errors.js';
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

const getRazorpayInstance = () => {
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    return null;
  }
  return new Razorpay({
    key_id: env.RAZORPAY_KEY_ID,
    key_secret: env.RAZORPAY_KEY_SECRET,
  });
};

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

  const razorpay = getRazorpayInstance();

  let razorpayOrderId = null;
  let razorpayKeyId = null;

  if (razorpay) {
    // Create Razorpay Order
    const order = await razorpay.orders.create({
      amount: Math.round(amount * 100), // Amount in paise
      currency: 'INR',
      receipt: booking.bookingId,
      notes: { bookingId: booking._id.toString(), userId },
    });
    razorpayOrderId = order.id;
    razorpayKeyId = env.RAZORPAY_KEY_ID;
  }

  // Create a Payment record
  const payment = await Payment.create({
    booking: booking._id,
    amount,
    method,
    status: 'INITIATED',
    razorpayOrderId,
    idempotencyKey: `pay-${booking._id}-${Date.now()}`,
  });

  // Update booking status
  await handleStatusTransition(bookingId, BOOKING_STATUS.PAYMENT_INITIATED);

  return {
    payment,
    razorpayOrderId,
    razorpayKeyId,
    amount,
    currency: 'INR',
    bookingId: booking.bookingId,
  };
};

export const verifyPayment = async ({ bookingId, razorpayOrderId, razorpayPaymentId, razorpaySignature, method }) => {
  const booking = await Booking.findById(bookingId).select('-kycDocuments');
  if (!booking) throw new NotFoundError('Booking not found');

  const paymentQuery = razorpayOrderId 
    ? { booking: bookingId, razorpayOrderId }
    : { booking: bookingId };
    
  const payment = await Payment.findOne(paymentQuery).sort({ createdAt: -1 }).select('+razorpaySignature');
  if (!payment) throw new NotFoundError('Payment record not found');

  let signatureVerified = false;

  if (razorpayOrderId && razorpayPaymentId && razorpaySignature && env.RAZORPAY_KEY_SECRET) {
    const expectedSignature = crypto
      .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
      .update(`${razorpayOrderId}|${razorpayPaymentId}`)
      .digest('hex');

    signatureVerified = expectedSignature === razorpaySignature;

    if (!signatureVerified) {
      payment.status = 'FAILED';
      await payment.save();
      await handleStatusTransition(bookingId, BOOKING_STATUS.PAYMENT_FAILED);
      throw new BadRequestError('Payment verification failed: Invalid signature');
    }
  } else {
    signatureVerified = true;
  }

  payment.status = 'SUCCESS';
  payment.razorpayOrderId = razorpayOrderId || payment.razorpayOrderId;
  payment.razorpayPaymentId = razorpayPaymentId;
  payment.razorpaySignature = razorpaySignature;
  payment.signatureVerified = signatureVerified;
  payment.method = method || payment.method;
  payment.paidAt = new Date();
  await payment.save();

  const updatedBooking = await handleStatusTransition(bookingId, BOOKING_STATUS.PENDING_VERIFICATION);

  // Non-blocking: a ledger problem must not fail a verified payment.
  await ledgerHooks.onPaymentSucceeded(payment, booking);

  return { payment, booking: updatedBooking };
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
