import crypto from 'crypto';
import Booking from '../../models/Booking.js';
import Payment from '../../models/Payment.js';
import Wallet from '../../models/Wallet.js';
import WalletTransaction from '../../models/WalletTransaction.js';
import env from '../../config/env.js';
import razorpay from '../../config/razorpay.js';
import { NotFoundError, BadRequestError, ConflictError, ForbiddenError } from '../../utils/errors.js';
import { notifyUser, notifyAdmins } from '../../services/notification.service.js';
import * as ledgerHooks from '../ledger/hooks.js';
import * as zohoHooks from '../../integrations/zoho/zoho.hooks.js';
import logger from '../../utils/logger.js';
import { BOOKING_STATUS } from './bookings.constants.js';
import { isDepositOutstanding } from './deposit.utils.js';

/**
 * Paying a security deposit the rider chose to defer at checkout.
 *
 * The deposit is paid the way the booking was: online through Razorpay, from
 * the wallet, or in cash at the hub. Cash cannot be paid from the app, so a
 * cash deposit is recorded by an admin when it is handed over. However it
 * arrives, it lands as a Payment with purpose DEPOSIT and the booking is
 * stamped `depositPaidAt`.
 */

// The booking has been paid for (or is waiting on cash at the hub) and is not
// over yet. A finished or cancelled booking takes no deposit.
const DEPOSIT_PAYABLE_STATUSES = [
  BOOKING_STATUS.PENDING_VERIFICATION,
  BOOKING_STATUS.CONFIRMED,
  BOOKING_STATUS.ACTIVE,
  BOOKING_STATUS.OVERDUE,
  BOOKING_STATUS.PENDING_RETURN,
];

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;

const toDepositMethod = (method) => {
  const normalised = String(method || '').toUpperCase();
  if (normalised === 'WALLET') return 'WALLET';
  if (normalised === 'CASH') return 'CASH';
  return 'ONLINE';
};

/**
 * How the rider paid for the booking, and so how the deposit is paid. Read off
 * the booking payment rather than `booking.paymentMethod`, which the online and
 * wallet flows never update after the booking is created.
 */
export const depositMethodFor = async (booking) => {
  const payment = await Payment.findOne({
    booking: booking._id,
    purpose: { $nin: ['EXTENSION', 'DEPOSIT'] },
    status: { $in: ['SUCCESS', 'PENDING'] },
  }).sort({ createdAt: -1 });
  return toDepositMethod(payment?.method || booking.paymentMethod);
};

const loadOutstandingDeposit = async (bookingId, userId = null) => {
  const booking = await Booking.findById(bookingId).select('-kycDocuments').populate('user', 'fullName phone');
  if (!booking) throw new NotFoundError('Booking not found');
  if (userId && String(booking.user?._id || booking.user) !== String(userId)) {
    throw new ForbiddenError('Not allowed to pay for this booking');
  }
  if (!booking.depositPayLater) {
    throw new BadRequestError('This booking has no deferred security deposit');
  }
  if (!isDepositOutstanding(booking)) {
    throw new ConflictError('The security deposit for this booking is already paid');
  }
  if (!DEPOSIT_PAYABLE_STATUSES.includes(booking.status)) {
    throw new BadRequestError(`The deposit cannot be paid for a booking that is ${booking.status}`);
  }
  if (!(Number(booking.securityDeposit) > 0)) {
    throw new BadRequestError('This booking has no security deposit to pay');
  }
  return booking;
};

/**
 * Stamps the booking paid and records the money everywhere it is recorded.
 * The update is conditional on `depositPaidAt` still being empty, so two
 * payments racing each other cannot both mark it.
 */
const markDepositPaid = async (booking, payment, { collectedBy = null, walletTransactionId = null } = {}) => {
  const paidAt = payment.paidAt || new Date();
  const updated = await Booking.findOneAndUpdate(
    { _id: booking._id, depositPaidAt: null },
    {
      $set: { depositPaidAt: paidAt, depositStatus: 'COLLECTED' },
      $push: {
        statusHistory: {
          status: booking.status,
          at: paidAt,
          by: collectedBy ? 'ADMIN' : 'USER',
          note: `Security deposit of Rs ${payment.amount} paid (${payment.method})`,
        },
      },
    },
    { new: true },
  ).select('-kycDocuments');

  if (!updated) {
    throw new ConflictError('The security deposit for this booking is already paid');
  }

  // Never throw: the money has already moved.
  if (payment.method === 'WALLET') {
    await ledgerHooks.onBookingPaidFromWallet({
      booking: updated, amount: payment.amount, transactionId: walletTransactionId, date: paidAt,
    });
  } else if (payment.method === 'CASH') {
    await ledgerHooks.onDepositCashCollected({
      booking: updated, amount: payment.amount, date: paidAt, collectedBy,
    });
  } else {
    await ledgerHooks.onPaymentSucceeded(payment, updated);
  }
  await zohoHooks.onDepositPaid(updated);

  const userId = String(booking.user?._id || booking.user);
  try {
    await notifyUser({
      userId,
      title: 'Security deposit received',
      body: `We have received your security deposit of Rs ${payment.amount} for booking ${updated.bookingId}.`,
      type: 'BOOKING',
      referenceId: updated._id,
      event: 'DEPOSIT_PAID',
      data: { bookingId: updated.bookingId, amount: payment.amount },
    });
    await notifyAdmins({
      event: 'DEPOSIT_PAID',
      title: 'Security deposit paid',
      body: `${booking.user?.fullName || 'A customer'} paid the Rs ${payment.amount} security deposit `
        + `for booking ${updated.bookingId} (${payment.method}).`,
      payload: { bookingId: updated.bookingId, id: String(updated._id), amount: payment.amount, method: payment.method },
    });
  } catch (error) {
    logger.error(`Deposit paid notification failed for ${updated.bookingId}: ${error.message}`);
  }

  return updated;
};

/** What the rider owes and how they can pay it, for the app to show. */
export const getDepositDue = async (bookingId, userId) => {
  const booking = await Booking.findById(bookingId).select('user depositPayLater depositPaidAt depositDueAt securityDeposit status paymentMethod');
  if (!booking) throw new NotFoundError('Booking not found');
  if (String(booking.user) !== String(userId)) throw new ForbiddenError('Not allowed to view this booking');
  return {
    depositPayLater: Boolean(booking.depositPayLater),
    amount: round2(booking.securityDeposit),
    dueAt: booking.depositDueAt,
    paidAt: booking.depositPaidAt,
    outstanding: isDepositOutstanding(booking),
    method: booking.depositPayLater ? await depositMethodFor(booking) : null,
  };
};

/**
 * The rider pays their deferred deposit. Online returns a Razorpay order for
 * the app to open (finished by verifyDepositPayment); the wallet is debited on
 * the spot; cash is refused, because it is collected by the hub.
 */
export const payDeposit = async (bookingId, userId) => {
  const booking = await loadOutstandingDeposit(bookingId, userId);
  const amount = round2(booking.securityDeposit);
  const method = await depositMethodFor(booking);

  if (method === 'CASH') {
    throw new BadRequestError('This booking is paid in cash. Please pay the security deposit at the hub.');
  }

  if (method === 'WALLET') {
    // The key is stable per booking, so the unique index stops two taps from
    // both debiting, exactly as the booking's own wallet payment does.
    let payment;
    try {
      payment = await Payment.create({
        booking: booking._id,
        amount,
        method: 'WALLET',
        status: 'INITIATED',
        purpose: 'DEPOSIT',
        idempotencyKey: `deposit-wallet-${booking._id}`,
      });
    } catch (error) {
      if (error?.code === 11000) {
        throw new ConflictError('A wallet payment for this deposit is already being processed.');
      }
      throw error;
    }

    // Debited only if the balance covers it, in one step.
    const wallet = await Wallet.findOneAndUpdate(
      { user: userId, balance: { $gte: amount } },
      { $inc: { balance: -amount } },
      { new: true },
    );
    if (!wallet) {
      await Payment.deleteOne({ _id: payment._id });
      const current = await Wallet.findOne({ user: userId });
      throw new BadRequestError(`Insufficient wallet balance (₹${current?.balance || 0}). The deposit is ₹${amount}. Please add funds to your wallet.`);
    }

    const walletTxn = await WalletTransaction.create({
      wallet: wallet._id,
      type: 'DEBIT',
      amount,
      description: `Security deposit for Booking #${booking.bookingId}`,
      referenceType: 'BOOKING_PAYMENT',
      referenceId: booking._id,
    });

    payment.status = 'SUCCESS';
    payment.paidAt = new Date();
    await payment.save();

    const updated = await markDepositPaid(booking, payment, { walletTransactionId: walletTxn._id });
    return { method: 'WALLET', paid: true, booking: updated };
  }

  if (!razorpay) {
    throw new BadRequestError('Online payments are not configured. Please contact support.');
  }

  const order = await razorpay.orders.create({
    amount: Math.round(amount * 100), // paise
    currency: 'INR',
    receipt: `${booking.bookingId}-DEP-${Date.now()}`.slice(0, 40),
    notes: { bookingId: booking._id.toString(), userId: String(userId), purpose: 'DEPOSIT' },
  });

  await Payment.create({
    booking: booking._id,
    amount,
    method: 'ONLINE',
    status: 'INITIATED',
    purpose: 'DEPOSIT',
    razorpayOrderId: order.id,
    idempotencyKey: `deposit-${booking._id}-${order.id}`,
  });

  return {
    method: 'ONLINE',
    paid: false,
    razorpayOrderId: order.id,
    razorpayKeyId: env.RAZORPAY_KEY_ID,
    amount,
    currency: 'INR',
    bookingId: booking.bookingId,
  };
};

export const verifyDepositPayment = async (bookingId, userId, { razorpayOrderId, razorpayPaymentId, razorpaySignature }) => {
  const booking = await loadOutstandingDeposit(bookingId, userId);

  const payment = await Payment.findOne({ booking: booking._id, razorpayOrderId, purpose: 'DEPOSIT' });
  if (!payment) throw new NotFoundError('Deposit payment not found');

  const expectedSignature = crypto
    .createHmac('sha256', env.RAZORPAY_KEY_SECRET || '')
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex');
  if (!env.RAZORPAY_KEY_SECRET || expectedSignature !== razorpaySignature) {
    if (payment.status !== 'SUCCESS') {
      payment.status = 'FAILED';
      await payment.save();
    }
    throw new BadRequestError('Payment verification failed: Invalid signature');
  }

  // Claimed atomically so a retried verify call cannot record it twice.
  const claimed = await Payment.findOneAndUpdate(
    { _id: payment._id, status: { $ne: 'SUCCESS' } },
    {
      status: 'SUCCESS',
      razorpayPaymentId,
      razorpaySignature,
      signatureVerified: true,
      paidAt: new Date(),
    },
    { new: true },
  );
  if (!claimed) throw new ConflictError('This deposit payment has already been applied');

  return markDepositPaid(booking, claimed);
};

/**
 * ADMIN: the rider handed the deposit over in cash at the hub. Open to any
 * booking with a deferred deposit, since a rider who paid online may still
 * settle the deposit in cash at the counter.
 */
export const collectDepositInCash = async (bookingId, adminId) => {
  const booking = await loadOutstandingDeposit(bookingId);
  let payment;
  try {
    payment = await Payment.create({
      booking: booking._id,
      amount: round2(booking.securityDeposit),
      method: 'CASH',
      status: 'SUCCESS',
      purpose: 'DEPOSIT',
      paidAt: new Date(),
      idempotencyKey: `deposit-cash-${booking._id}`,
    });
  } catch (error) {
    if (error?.code === 11000) throw new ConflictError('This deposit has already been collected');
    throw error;
  }
  return markDepositPaid(booking, payment, { collectedBy: adminId });
};

/**
 * Daily: reminds riders whose deferred deposit is due within a day or already
 * late, and tells the admins. Once a day per booking until it is paid.
 */
export const sendDepositReminders = async (now = new Date()) => {
  const dueSoon = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const remindedRecently = new Date(now.getTime() - 20 * 60 * 60 * 1000);

  const bookings = await Booking.find({
    depositPayLater: true,
    depositPaidAt: null,
    status: { $in: DEPOSIT_PAYABLE_STATUSES },
    depositDueAt: { $ne: null, $lte: dueSoon },
    $or: [{ depositReminderSentAt: null }, { depositReminderSentAt: { $lte: remindedRecently } }],
  }).select('-kycDocuments').populate('user', 'fullName phone');

  let sent = 0;
  for (const booking of bookings) {
    const amount = round2(booking.securityDeposit);
    const isLate = new Date(booking.depositDueAt) < now;
    const dueLabel = new Date(booking.depositDueAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    const method = await depositMethodFor(booking);
    const how = method === 'CASH' ? 'Please pay it in cash at the hub.' : 'Please pay it from the app.';

    try {
      await notifyUser({
        userId: booking.user?._id || booking.user,
        title: isLate ? 'Security deposit overdue' : 'Security deposit due soon',
        body: `Your security deposit of Rs ${amount} for booking ${booking.bookingId} `
          + `${isLate ? `was due on ${dueLabel}` : `is due by ${dueLabel}`}. ${how}`,
        type: 'BOOKING',
        referenceId: booking._id,
        event: 'DEPOSIT_DUE',
        data: { bookingId: booking.bookingId, amount, dueAt: booking.depositDueAt, isLate },
      });
      await notifyAdmins({
        event: 'DEPOSIT_DUE',
        title: isLate ? 'Security deposit overdue' : 'Security deposit due soon',
        body: `${booking.user?.fullName || 'A customer'} has not paid the Rs ${amount} security deposit for booking `
          + `${booking.bookingId} (${isLate ? `due ${dueLabel}` : `due by ${dueLabel}`}, ${method}).`,
        payload: {
          bookingId: booking.bookingId, id: String(booking._id), amount, dueAt: booking.depositDueAt, isLate, method,
        },
      });
      booking.depositReminderSentAt = now;
      await booking.save();
      sent += 1;
    } catch (error) {
      logger.error(`Deposit reminder failed for ${booking.bookingId}: ${error.message}`);
    }
  }

  logger.info(`Deposit reminders: ${sent} sent of ${bookings.length} due`);
  return { due: bookings.length, sent };
};
