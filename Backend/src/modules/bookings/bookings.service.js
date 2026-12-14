import mongoose from 'mongoose';
import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import Booking from '../../models/Booking.js';
import BatterySwapLog from '../../models/BatterySwapLog.js';
import Vehicle from '../../models/Vehicle.js';
import Payment from '../../models/Payment.js';
import Refund from '../../models/Refund.js';
import ExtensionRequest from '../../models/ExtensionRequest.js';
import { bookingQueue, enqueue, queueOp } from '../../config/bullmq.js';
import { validateStateTransition } from './bookings.state-machine.js';
import {
  BOOKING_STATUS,
  BATTERY_PACKAGES,
  RESERVATION_TTL_MS,
  RENTAL_REMINDER_LEAD_MS,
  OVERDUE_GRACE_MS,
  DEFAULT_LATE_FEE_PER_DAY,
  DEFAULT_LATE_FEE_GRACE_DAYS,
  IN_TRIP_STATUSES,
  ACTIVE_BOOKING_STATUSES,
} from './bookings.constants.js';
import { calculateRentalCost, calculateTotalAmount, deriveHourlyRate } from '../../utils/pricing.js';
import * as settingsService from '../settings/settings.service.js';
import * as cod from '../settings/cod.js';
import * as depositPayLater from '../settings/depositPayLater.js';
import { isDepositOutstanding } from './deposit.utils.js';
import * as couponsService from '../coupons/coupons.service.js';
import { NotFoundError, BadRequestError, ConflictError, ForbiddenError } from '../../utils/errors.js';
import env from '../../config/env.js';
import razorpay from '../../config/razorpay.js';
import { getIO } from '../../config/socket.js';
import { sendAdminBookingNotification, notifyUser, notifyAdmins } from '../../services/notification.service.js';
import { sendNotificationToOwner } from '../../services/firebase.service.js';
import * as ledgerHooks from '../ledger/hooks.js';
import * as zohoHooks from '../../integrations/zoho/zoho.hooks.js';
import logger from '../../utils/logger.js';

const generateBookingId = () => {
  return `EVR-${Math.floor(10000 + Math.random() * 90000)}`;
};

const DAY_IN_MS = 24 * 60 * 60 * 1000;

/**
 * "HH:mm" in the server's timezone (TZ=Asia/Kolkata) - the shape `startTime` and
 * `endTime` are stored and validated in.
 */
const clockLabel = (date) => new Date(date).toTimeString().slice(0, 5);

/**
 * The deposit fields for a booking, paid in full or with the deposit deferred.
 * A booking with no deposit to defer is simply paid in full. The due date runs
 * from the booked start for now and is re-anchored to the real handover at
 * pickup (see handleStatusTransition).
 */
const depositPlanFor = async (payLater, securityDeposit, pickupAt) => {
  if (!payLater || !(Number(securityDeposit) > 0)) {
    return { depositPayLater: false, depositDueDays: null, depositDueAt: null };
  }
  const { days } = await depositPayLater.getDepositPayLater();
  return {
    depositPayLater: true,
    depositDueDays: days,
    depositDueAt: new Date(new Date(pickupAt).getTime() + days * DAY_IN_MS),
  };
};

/** Whole days, rounded up: 6d 23h of rental left still reads as "7 days left". */
const daysFromMs = (ms) => Math.max(0, Math.ceil(ms / DAY_IN_MS));

/**
 * Writes the derived stock fields onto a vehicle doc. `status` is only ever
 * BOOKED when every unit is taken -- MAINTENANCE/INACTIVE are set by admins and
 * are left untouched.
 */
export const applyStockState = (vehicleDoc, availableStock, totalStock) => {
  const total = totalStock ?? vehicleDoc.totalStock ?? 1;
  const available = Math.max(0, Math.min(total, availableStock));

  vehicleDoc.availableStock = available;
  if (available === 0) {
    vehicleDoc.stockStatus = 'OUT_OF_STOCK';
  } else if (available < 3) {
    vehicleDoc.stockStatus = 'LOW_STOCK';
  } else {
    vehicleDoc.stockStatus = 'IN_STOCK';
  }

  if (!['MAINTENANCE', 'INACTIVE'].includes(vehicleDoc.status)) {
    vehicleDoc.status = available === 0 ? 'BOOKED' : 'AVAILABLE';
  }

  return vehicleDoc;
};

/**
 * Recomputes a vehicle's stock from the bookings that currently hold it, so the
 * counter can never drift out of sync with reality.
 */
export const syncVehicleStock = async (vehicleId, session = null) => {
  const query = Vehicle.findById(vehicleId);
  if (session) query.session(session);
  const vehicleDoc = await query;
  if (!vehicleDoc) return null;

  const countQuery = Booking.countDocuments({
    vehicle: vehicleDoc._id,
    status: { $in: ACTIVE_BOOKING_STATUSES },
  });
  if (session) countQuery.session(session);
  const activeBookings = await countQuery;

  const total = vehicleDoc.totalStock ?? 1;
  applyStockState(vehicleDoc, total - activeBookings, total);
  await vehicleDoc.save(session ? { session } : undefined);
  return vehicleDoc;
};

export const reserveVehicle = async (userId, data) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const startDateFormatted = new Date(data.startDate).toISOString().split('T')[0];
    const endDateFormatted = new Date(data.endDate).toISOString().split('T')[0];
    const startDateTimeStr = `${startDateFormatted}T${data.startTime}:00`;
    const endDateTimeStr = `${endDateFormatted}T${data.endTime}:00`;

    const idempotencyKey = `${userId}:${data.vehicleId}:${startDateTimeStr}`;

    // 1. Check idempotency first (did they just click twice or retry payment?)
    //
    // The key is `user:vehicle:startDateTime`, so it is reused every time the same
    // customer picks the same slot again. Three cases, and only the first is real
    // idempotency:
    //
    //   FINISHED    the previous rental is over or dead -> free the slot, book again.
    //               COMPLETED used to be missing here, which permanently locked a
    //               customer out of re-booking a vehicle they had already rented:
    //               the old COMPLETED booking came back with 201, and the payment
    //               call on it then failed with "Cannot initiate payment for a
    //               booking with status: COMPLETED".
    //   UNPAID      the same attempt being retried (double tap, payment retry)
    //               -> hand the same booking back, which is the point of the key.
    //   IN PROGRESS they already have a live booking for this exact slot -> say so
    //               plainly instead of returning a booking they cannot pay for.
    const existingBooking = await Booking.findOne({ idempotencyKey })
      .select('-kycDocuments')
      .session(session);

    if (existingBooking) {
      const FINISHED = [
        BOOKING_STATUS.COMPLETED,
        BOOKING_STATUS.CANCELLED_BY_USER,
        BOOKING_STATUS.CANCELLED_BY_ADMIN,
        BOOKING_STATUS.CANCELLED_BY_SYSTEM,
        BOOKING_STATUS.RESERVATION_EXPIRED,
        BOOKING_STATUS.PAYMENT_FAILED,
        'CANCELLED',
        'REJECTED',
      ];
      const AWAITING_PAYMENT = [BOOKING_STATUS.RESERVED, BOOKING_STATUS.PAYMENT_INITIATED];

      // PENDING_VERIFICATION is where a cash booking waits for the admin, and no
      // money has changed hands yet -- the CASH payment row is still PENDING. It
      // is the same unpaid attempt, so re-submitting it has to hand the booking
      // back like the other unpaid states. It used to fall through to the
      // conflict below, so a rider who tapped "Pay with Cash" and then tried the
      // same slot again just got an error instead of their pending booking, and
      // never reached the "waiting for admin approval" screen.
      //
      // A booking that has actually been paid for (online or wallet) still
      // reaches this status, and that one IS a genuine conflict -- hence the
      // settled-payment check rather than a blanket allow.
      let isUnpaidRetry = AWAITING_PAYMENT.includes(existingBooking.status);
      if (!isUnpaidRetry && existingBooking.status === BOOKING_STATUS.PENDING_VERIFICATION) {
        const settledPayment = await Payment.findOne({
          booking: existingBooking._id,
          status: 'SUCCESS',
        }).session(session);
        isUnpaidRetry = !settledPayment;
      }

      if (FINISHED.includes(existingBooking.status)) {
        // Park the old key aside so this slot can be booked again.
        existingBooking.idempotencyKey = `${idempotencyKey}_old_${Date.now()}`;
        await existingBooking.save({ session });
      } else if (isUnpaidRetry) {
        await session.abortTransaction();
        // The rider may have gone back and changed their mind about paying the
        // deposit later. Nothing has been paid yet, so the booking follows the
        // latest choice; otherwise it would charge the amount from the first try.
        const wantsPayLater = Boolean(data.depositPayLater);
        if (wantsPayLater !== Boolean(existingBooking.depositPayLater)) {
          if (wantsPayLater) await depositPayLater.assertDepositPayLaterEnabled();
          await Booking.updateOne(
            { _id: existingBooking._id },
            { $set: await depositPlanFor(wantsPayLater, existingBooking.securityDeposit, existingBooking.startDate) },
          );
        }
        // Shaped like the normal response so the client can treat both the same.
        return Booking.findById(existingBooking._id)
          .select('-kycDocuments')
          .populate({ path: 'vehicle', populate: { path: 'zone' } })
          .populate('user', 'fullName phone email');
      } else {
        throw new ConflictError(
          `You already have a booking for this vehicle at this time (${existingBooking.bookingId}, ${existingBooking.status}). Check My Bookings, or pick a different slot.`
        );
      }
    }

    // A rider cannot open a booking on cash while the COD switch is off. This
    // sits inside the transaction with everything else so a rejected booking
    // leaves no reservation behind.
    if ((data.paymentMethod || 'ONLINE') === 'CASH') {
      await cod.assertCodEnabled();
    }

    // Same for paying the deposit later: refused outright while it is off.
    if (data.depositPayLater) {
      await depositPayLater.assertDepositPayLaterEnabled();
    }

    // 2. Fetch the vehicle and check live availability.
    //
    // The gate used to be `findOne({ status: 'AVAILABLE' })`, but `status` is a
    // single flag on a model that carries `totalStock` units. The first booking
    // flipped it to RESERVED/BOOKED and it was only reset to AVAILABLE when a
    // booking ended -- so a vehicle with 9 of 10 units free still rejected every
    // new booking, while the listing APIs (which compute availability from live
    // booking counts) happily advertised it as available. Only MAINTENANCE and
    // INACTIVE are genuine "cannot be booked" states.
    const vehicleDoc = await Vehicle.findOne({
      _id: data.vehicleId,
      deletedAt: null,
      status: { $nin: ['MAINTENANCE', 'INACTIVE'] },
    }).session(session);

    if (!vehicleDoc) {
      throw new ConflictError('Vehicle is not available for booking');
    }

    // Single source of truth for availability, matching vehicles.service.js.
    const activeBookings = await Booking.countDocuments({
      vehicle: vehicleDoc._id,
      status: { $in: ACTIVE_BOOKING_STATUSES },
    }).session(session);

    const totalStock = vehicleDoc.totalStock ?? 1;
    const newAvailableStock = totalStock - activeBookings - 1; // -1 for the booking being made

    if (newAvailableStock < 0) {
      throw new ConflictError('Vehicle is fully booked for this period');
    }

    applyStockState(vehicleDoc, newAvailableStock, totalStock);
    vehicleDoc.__v_lock = (vehicleDoc.__v_lock || 0) + 1;
    await vehicleDoc.save({ session });

    const vehicle = vehicleDoc;

    // 3. Calculate Pricing Server-Side
    const rentalBase = calculateRentalCost(
      vehicle.pricePerHour, 
      vehicle.pricePerDay, 
      startDateTimeStr, 
      endDateTimeStr, 
      data.rentalType
    );

    const batteryPackage = BATTERY_PACKAGES[data.batteryPackage] || BATTERY_PACKAGES.SINGLE;

    const pricingSettings = await settingsService.getSettings('pricing');
    const gstRate = Number(pricingSettings.gstRate ?? 18);
    const serviceChargeRate = Number(pricingSettings.serviceCharge ?? 5);
    const platformFee = Number(pricingSettings.platformFee ?? 20);
    // Battery package prices are managed from Admin > Tax & Billing
    const batteryPackagePriceKeys = { SINGLE: 'batteryPackageSingle', UNLIMITED: 'batteryPackageUnlimited' };
    const batteryPackagePriceKey = batteryPackagePriceKeys[batteryPackage.id];
    const batteryPackagePrice = batteryPackagePriceKey
      ? Number(pricingSettings[batteryPackagePriceKey] ?? batteryPackage.price)
      : batteryPackage.price;

    // 4. Validate the coupon, now that we know what it applies to.
    //
    // This defers to coupons.service so a booking enforces exactly the same
    // rules as the /coupons/validate endpoint the checkout screen calls: min
    // spend, the max-discount cap, and the per-user and total usage limits.
    // The inline version this replaces only checked the date window and gave
    // every PERCENTAGE coupon a hardcoded Rs 50 off.
    //
    // The discount applies to what is actually being rented -- rental plus
    // battery package -- not to the security deposit, platform fees or tax.
    let discountAmount = 0;
    let couponObj = null;
    if (data.couponCode) {
      const validated = await couponsService.validateCoupon(
        data.couponCode,
        rentalBase + batteryPackagePrice,
        userId,
        { session }
      );
      couponObj = validated.coupon;
      discountAmount = validated.discountAmount;
    }

    const pricing = calculateTotalAmount({
      rentalBase,
      batteryPackagePrice,
      securityDeposit: vehicle.securityDeposit,
      discountAmount,
      gstRate,
      serviceChargeRate,
      platformFee,
    });

    // 5. Create Reservation
    const reservationExpiresAt = new Date(Date.now() + RESERVATION_TTL_MS);

    const bookingArray = await Booking.create([{
      bookingId: generateBookingId(),
      user: userId,
      vehicle: vehicle._id,
      rentalType: data.rentalType,
      startDate: new Date(startDateTimeStr),
      startTime: data.startTime,
      endDate: new Date(endDateTimeStr),
      endTime: data.endTime,
      pickupLocation: data.pickupLocation,
      batteryPackage: data.batteryPackage,
      paymentMethod: data.paymentMethod || 'ONLINE',
      
      ...pricing,

      ...await depositPlanFor(Boolean(data.depositPayLater), pricing.securityDeposit, new Date(startDateTimeStr)),

      kycDocuments: {
        aadharFile: data.aadharFile || null,
        licenseFile: data.licenseFile || null,
        userPhotoFile: data.userPhotoFile || null,
      },

      coupon: couponObj ? couponObj._id : null,
      status: BOOKING_STATUS.RESERVED,
      reservationExpiresAt,
      idempotencyKey,
    }], { session });

    const booking = bookingArray[0];

    // Inside the transaction on purpose: the booking and its coupon usage
    // either both land or neither does. Without this the coupon was recorded
    // against the booking but never counted, so usage limits never bit.
    if (couponObj) {
      await couponsService.recordCouponUsage({
        couponId: couponObj._id,
        userId,
        bookingId: booking._id,
        discountApplied: discountAmount,
        session,
      });
    }

    await session.commitTransaction();
    
    // Populate booking for socket event and push notification
    const populatedBooking = await Booking.findById(booking._id)
      .populate({
        path: 'vehicle',
        populate: [
          { path: 'zone' },
          { path: 'category', select: 'name type' }
        ]
      })
      .populate('user', 'fullName phone email');

    // Emit Socket.IO event to admin_room.
    //
    // kycDocuments is stripped: it holds three base64 data URLs (Aadhaar, licence,
    // photo) running to hundreds of KB, and this is a room broadcast to every
    // connected admin on every booking. The admin console does not read them off
    // this event -- it fetches GET /bookings/:id when an admin opens a booking for
    // review, which still returns them.
    try {
      const io = getIO();
      if (io) {
        const source = populatedBooking || booking;
        const { kycDocuments, ...bookingSummary } = source.toObject ? source.toObject() : source;
        io.to('admin_room').emit('NEW_BOOKING', bookingSummary);
      }
    } catch (err) {
      // Socket emission error should not fail booking transaction
      console.error('Socket emission error:', err.message);
    }

    // Trigger Firebase FCM Push Notification
    try {
      sendAdminBookingNotification(populatedBooking || booking);
    } catch (err) {
      console.error('Push notification error:', err.message);
    }

    // 6. Enqueue Expiry Job (Fire and forget, out of transaction)
    //
    // The reservation is already committed, so a queue problem must not fail or
    // stall the response: if the job cannot be enqueued we fall through to the
    // in-process timer below rather than leaving the caller waiting.
    let expiryQueued = false;
    if (env.BULLMQ_ENABLED && bookingQueue) {
      try {
        await enqueue(
          bookingQueue,
          'reservation-expiry',
          { bookingId: booking._id.toString() },
          { delay: RESERVATION_TTL_MS, jobId: `expiry-${booking._id.toString()}` }
        );
        expiryQueued = true;
      } catch (err) {
        logger.error(`Could not enqueue reservation expiry for ${booking.bookingId}: ${err.message}`);
      }
    }

    if (!expiryQueued) {
      // Fallback if no queue: setTimeout (not ideal for production distributed systems)
      setTimeout(async () => {
        try {
          const b = await Booking.findById(booking._id);
          if (b && b.status === BOOKING_STATUS.RESERVED) {
            await handleStatusTransition(booking._id.toString(), BOOKING_STATUS.RESERVATION_EXPIRED, {
              cancellationReason: 'Payment not completed in time',
              cancelledBy: 'SYSTEM'
            });
          }
        } catch (e) {
          console.error('Fallback expiry failed', e);
        }
      }, RESERVATION_TTL_MS);
    }

    // The customer's app never reads kycDocuments back, and those three base64
    // data URLs are several MB. Echoing them doubled the round trip on the slowest
    // request in the whole booking flow, so they are dropped from the response only
    // -- the socket/FCM payloads above still carry them for the admin console.
    const response = (populatedBooking || booking).toObject();
    delete response.kycDocuments;
    return response;
  } catch (error) {
    // Both of these run work after commitTransaction() (socket fan-out, push
    // notifications, re-fetches). A throw from that tail used to reach here and
    // call abortTransaction() on an already-committed session, which raises
    // "Cannot call abortTransaction after calling commitTransaction" and buries
    // the real error behind it.
    if (session.inTransaction()) {
      await session.abortTransaction();
    }
    throw error;
  } finally {
    session.endSession();
  }
};

/**
 * Fallback timers used only when BullMQ/Redis is disabled, so a single-process
 * dev server still fires reminders. Keyed by `${bookingId}:${kind}`.
 */
const fallbackTimers = new Map();

const clearFallbackTimer = (key) => {
  const handle = fallbackTimers.get(key);
  if (handle) {
    clearTimeout(handle);
    fallbackTimers.delete(key);
  }
};

const setFallbackTimer = (key, delayMs, fn) => {
  clearFallbackTimer(key);
  if (delayMs <= 0) return;
  const handle = setTimeout(async () => {
    fallbackTimers.delete(key);
    try {
      await fn();
    } catch (err) {
      logger.error(`Fallback timer ${key} failed: ${err.message}`);
    }
  }, delayMs);
  if (typeof handle.unref === 'function') handle.unref();
  fallbackTimers.set(key, handle);
};

/**
 * Drop any pending reminder/overdue work for a booking. Called whenever the
 * deadline moves (extension) or the trip ends.
 */
export const cancelTripJobs = async (bookingId) => {
  const id = String(bookingId);
  clearFallbackTimer(`${id}:reminder`);
  clearFallbackTimer(`${id}:overdue`);

  if (!env.BULLMQ_ENABLED || !bookingQueue) return;
  for (const jobId of [`reminder-${id}`, `overdue-${id}`]) {
    try {
      // Bounded: an unreachable queue would otherwise stall the caller here.
      await queueOp(`Removing job ${jobId}`, async () => {
        const job = await bookingQueue.getJob(jobId);
        if (job) await job.remove();
      });
    } catch (err) {
      logger.warn(`Could not remove job ${jobId}: ${err.message}`);
    }
  }
};

/**
 * Queue the "your rental is about to expire" reminder and the follow-up
 * overdue check, both anchored on the booking's live deadline (tripEndsAt).
 */
export const scheduleTripJobs = async (booking) => {
  if (!booking?.tripEndsAt) return;

  const id = String(booking._id);
  await cancelTripJobs(id);

  const deadline = new Date(booking.tripEndsAt).getTime();
  const reminderDelay = deadline - RENTAL_REMINDER_LEAD_MS - Date.now();
  const overdueDelay = deadline + OVERDUE_GRACE_MS - Date.now();

  if (env.BULLMQ_ENABLED && bookingQueue) {
    try {
      if (reminderDelay > 0) {
        await enqueue(bookingQueue, 'rental-reminder', { bookingId: id }, { delay: reminderDelay, jobId: `reminder-${id}` });
      }
      if (overdueDelay > 0) {
        await enqueue(bookingQueue, 'rental-overdue', { bookingId: id }, { delay: overdueDelay, jobId: `overdue-${id}` });
      }
      return;
    } catch (err) {
      // Queue unreachable: drop through to the in-process timers rather than
      // leaving the trip with no reminder or overdue check at all.
      logger.error(`Could not queue trip jobs for ${id}, using in-process timers: ${err.message}`);
    }
  }

  // No queue available - in-process timers keep the flow working in dev.
  const { rentalReminderProcessor, rentalOverdueProcessor } = await import('../../jobs/rentalLifecycle.job.js');
  setFallbackTimer(`${id}:reminder`, reminderDelay, () => rentalReminderProcessor({ data: { bookingId: id } }));
  setFallbackTimer(`${id}:overdue`, overdueDelay, () => rentalOverdueProcessor({ data: { bookingId: id } }));
};

/**
 * Re-arm reminder/overdue work for trips that are already running. Called at
 * boot: with Redis the delayed jobs survive a restart, but the in-process
 * fallback timers do not, and a dropped reminder is invisible until a customer
 * complains.
 */
export const rearmTripJobs = async () => {
  const running = await Booking.find({
    status: { $in: [BOOKING_STATUS.ACTIVE, BOOKING_STATUS.OVERDUE] },
    tripEndsAt: { $ne: null },
  }).select('_id tripEndsAt');

  let armed = 0;
  for (const booking of running) {
    try {
      await scheduleTripJobs(booking);
      armed += 1;
    } catch (err) {
      logger.error(`Failed to re-arm trip jobs for ${booking._id}: ${err.message}`);
    }
  }

  if (armed) logger.info(`Re-armed reminder/overdue jobs for ${armed} running trip(s).`);
  return armed;
};

/**
 * Overtime charge for a late return, billed per DAY at the rate the admin sets
 * in Settings -> Pricing. Nothing here is derived from the vehicle's price any
 * more: `lateFeePerDay` is the money, `lateFeeGraceDays` is how many late days
 * are forgiven first.
 *
 *   late days      = every started day past the deadline (part of a day = 1 day)
 *   chargeable     = late days - grace days
 *   fee            = chargeable x lateFeePerDay
 *
 * So with a rate of 500 and a grace of 1: returned within a day of the deadline
 * costs nothing, two days late costs 500, three days late costs 1000.
 */
const calculateLateFee = async (booking, returnedAt) => {
  const deadline = booking.tripEndsAt || booking.endDate;
  if (!deadline) return 0;

  const overtimeMs = returnedAt.getTime() - new Date(deadline).getTime();
  if (overtimeMs <= 0) return 0;

  const saved = await settingsService.getSettingValues(['lateFeePerDay', 'lateFeeGraceDays']);
  const perDay = Number(saved.lateFeePerDay ?? DEFAULT_LATE_FEE_PER_DAY) || 0;
  if (perDay <= 0) return 0; // no rate set by the admin -> nothing to charge

  const graceDays = Math.max(0, Number(saved.lateFeeGraceDays ?? DEFAULT_LATE_FEE_GRACE_DAYS) || 0);
  const lateDays = Math.ceil(overtimeMs / DAY_IN_MS);
  const chargeableDays = Math.max(0, lateDays - graceDays);

  return Math.round(chargeableDays * perDay);
};

/**
 * Raises the security-deposit refund when a return is signed off with the deposit
 * going back to the customer.
 *
 * Marking `depositStatus = 'REFUNDED'` on the booking used to be the whole story:
 * nothing anywhere created a Refund record, so the admin Refunds queue could never
 * populate and the deposit was never actually returned to anyone. The refund is
 * raised as PENDING so it lands in that queue, and the existing
 * `PATCH /wallet/admin/refunds/:id/status` -> COMPLETED path credits the wallet.
 *
 * Late fees are netted off first: an overdue return owes money back out of the
 * deposit it is being refunded from.
 */
const raiseDepositRefund = async (booking, session) => {
  const deposit = Number(booking.securityDeposit) || 0;
  const lateFee = Number(booking.lateFee) || 0;
  const refundable = Math.max(0, deposit - lateFee);
  if (refundable <= 0) return null;

  // Refund.payment is required, so a booking that never produced a payment row
  // cannot raise one. Logged rather than thrown: the return itself must still close.
  const payment = await Payment.findOne({ booking: booking._id, purpose: { $ne: 'EXTENSION' } })
    .sort({ createdAt: -1 })
    .session(session);
  if (!payment) {
    logger.warn(`Booking ${booking.bookingId}: deposit marked REFUNDED but no payment record exists, so no refund was raised`);
    return null;
  }

  try {
    const [refund] = await Refund.create([{
      booking: booking._id,
      payment: payment._id,
      amount: refundable,
      reason: lateFee > 0
        ? `Security deposit refund (₹${deposit} deposit less ₹${lateFee} late fee)`
        : 'Security deposit refund',
      status: 'PENDING',
      // Stable per booking so a replayed return cannot raise the refund twice.
      idempotencyKey: `deposit-refund-${booking._id}`,
    }], { session });
    return refund;
  } catch (error) {
    if (error?.code === 11000) return null; // already raised
    throw error;
  }
};

/**
 * Side effects that belong outside the DB transaction: sockets, push
 * notifications and background jobs. Never throws.
 */
const publishStatusChange = async (booking, oldStatus, newStatus) => {
  const userIdStr = booking.user?._id ? booking.user._id.toString() : String(booking.user);

  try {
    const io = getIO();
    if (io) {
      io.to(`user_${userIdStr}`).emit('BOOKING_STATUS_UPDATED', booking);
      io.to('admin_room').emit('BOOKING_STATUS_UPDATED', booking);
    }
  } catch (err) {
    logger.error(`Socket emission error on status update: ${err.message}`);
  }

  try {
    switch (newStatus) {
      case BOOKING_STATUS.CONFIRMED:
        await notifyUser({
          userId: userIdStr,
          title: 'Booking approved',
          body: `Booking ${booking.bookingId} is approved. Head to ${booking.pickupLocation} to collect your EV.`,
          referenceId: booking._id,
          event: 'BOOKING_CONFIRMED',
          data: { bookingId: booking.bookingId, status: newStatus },
        });
        break;

      case BOOKING_STATUS.ACTIVE:
        if (oldStatus === BOOKING_STATUS.PENDING_RETURN) {
          await notifyUser({
            userId: userIdStr,
            title: 'Return not verified',
            body: `The hub team could not verify the return of ${booking.bookingId}. Your trip is still running.`,
            referenceId: booking._id,
            event: 'RETURN_REJECTED',
            data: { bookingId: booking.bookingId, status: newStatus },
          });
        } else if (oldStatus === BOOKING_STATUS.OVERDUE) {
          // An extension pushed the deadline back into the future.
          await notifyUser({
            userId: userIdStr,
            title: 'Rental extended',
            body: `Booking ${booking.bookingId} is no longer overdue. New return time: ${new Date(booking.tripEndsAt).toLocaleString('en-IN')}.`,
            referenceId: booking._id,
            event: 'TRIP_EXTENDED',
            data: { bookingId: booking.bookingId, status: newStatus, tripEndsAt: booking.tripEndsAt },
          });
        } else {
          await notifyUser({
            userId: userIdStr,
            title: 'Trip started',
            body: booking.assignedPlateNumber
              ? `Your EV ${booking.assignedPlateNumber} has been handed over. Your rental ends at ${new Date(booking.tripEndsAt).toLocaleString('en-IN')}.`
              : `Pickup confirmed. Your rental ends at ${new Date(booking.tripEndsAt).toLocaleString('en-IN')}.`,
            referenceId: booking._id,
            event: 'TRIP_STARTED',
            data: {
              bookingId: booking.bookingId,
              status: newStatus,
              tripEndsAt: booking.tripEndsAt,
              assignedPlateNumber: booking.assignedPlateNumber || '',
            },
          });
        }
        break;

      case BOOKING_STATUS.PENDING_RETURN:
        await notifyAdmins({
          event: 'RETURN_REQUESTED',
          title: 'Vehicle returned - verification needed',
          body: `${booking.user?.fullName || 'A customer'} has dropped ${booking.vehicle?.name || 'an EV'} for booking ${booking.bookingId}.`,
          payload: { bookingId: booking.bookingId, id: String(booking._id), status: newStatus },
        });
        await notifyUser({
          userId: userIdStr,
          title: 'Return submitted',
          body: `We have told the hub team about your drop. Booking ${booking.bookingId} closes once they verify the vehicle.`,
          referenceId: booking._id,
          event: 'RETURN_SUBMITTED',
          data: { bookingId: booking.bookingId, status: newStatus },
        });
        break;

      case BOOKING_STATUS.COMPLETED:
        await notifyUser({
          userId: userIdStr,
          title: 'Rental completed',
          body: booking.lateFee > 0
            ? `Booking ${booking.bookingId} is closed. A late fee of Rs ${booking.lateFee} was applied.`
            : `Booking ${booking.bookingId} is closed. Thanks for riding with us!`,
          referenceId: booking._id,
          event: 'TRIP_COMPLETED',
          data: { bookingId: booking.bookingId, status: newStatus, lateFee: booking.lateFee || 0 },
        });
        break;

      case BOOKING_STATUS.OVERDUE:
        await notifyUser({
          userId: userIdStr,
          title: 'Rental overdue',
          body: `Booking ${booking.bookingId} has passed its return time. Please return the EV to avoid further charges.`,
          referenceId: booking._id,
          event: 'TRIP_OVERDUE',
          data: { bookingId: booking.bookingId, status: newStatus },
        });
        break;

      default:
        break;
    }
  } catch (err) {
    logger.error(`Notification error on status update: ${err.message}`);
  }

  // Background work follows the deadline: start it when the trip starts, drop it when the trip ends.
  try {
    if (newStatus === BOOKING_STATUS.ACTIVE && oldStatus === BOOKING_STATUS.CONFIRMED) {
      await scheduleTripJobs(booking);
    } else if (!IN_TRIP_STATUSES.includes(newStatus)) {
      await cancelTripJobs(booking._id);
    }
  } catch (err) {
    logger.error(`Trip job scheduling error: ${err.message}`);
  }
};

/**
 * Marks collected cash as paid.
 *
 * Cash never passes through a gateway, so nothing moves its Payment row off
 * PENDING the way a Razorpay callback does -- the row was still sitting unpaid
 * long after the rider had handed over the money and ridden away. The ledger
 * was never wrong about this (it posts E5 CASH_COLLECTED from the booking),
 * but anything reading Payment was: the Zoho push only applies SUCCESS
 * payments, so every cash booking would have been filed as an invoice that was
 * never paid, inflating receivables by exactly the cash in the till.
 *
 * Idempotent, and deliberately narrow about which rows it touches:
 *
 * - BOOKING: only the newest unsettled row. A rider who abandoned one attempt
 *   and started another leaves two rows for the same money (production has
 *   exactly this), and settling both would pay the invoice twice.
 * - EXTENSION: every unsettled cash row, because each extension is its own
 *   separate collection rather than a retry of the last one.
 */
const settleCashPayments = async (booking, { purpose, session, at }) => {
  const unsettled = { $in: ['INITIATED', 'PENDING'] };

  const rows = purpose === 'EXTENSION'
    ? await Payment.find({
      booking: booking._id, purpose: 'EXTENSION', method: 'CASH', status: unsettled,
    }).session(session)
    // `$ne` rather than `purpose: 'BOOKING'`: rows written before the field
    // existed have no `purpose` at all, and the schema default only applies to
    // new documents. Matching on the value would have skipped every older cash
    // booking and left it unpaid -- which is the bug this function is here to
    // fix.
    // DEPOSIT is excluded too: a deferred deposit is its own collection.
    : await Payment.find({
      booking: booking._id, purpose: { $nin: ['EXTENSION', 'DEPOSIT'] }, status: unsettled,
    }).sort({ createdAt: -1 }).limit(1).session(session);

  for (const row of rows) {
    row.status = 'SUCCESS';
    row.method = row.method || 'CASH';
    row.paidAt = at;
    await row.save({ session });
  }

  if (rows.length) {
    logger.info(`Booking ${booking.bookingId}: settled ${rows.length} cash ${purpose.toLowerCase()} payment(s)`);
  }
  return rows.length;
};

export const handleStatusTransition = async (bookingId, newStatus, options = {}) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    // Without -kycDocuments this pulls several MB of base64 on every transition.
    // Mongoose only writes modified paths on save(), so the field is untouched.
    const booking = await Booking.findById(bookingId)
      .select('-kycDocuments')
      .populate('vehicle')
      .session(session);

    if (!booking) {
      throw new NotFoundError('Booking not found');
    }

    if (booking.status === newStatus) {
      await session.abortTransaction();
      session.endSession();
      return booking; // Idempotent: already in the desired state
    }

    // Validate state machine
    validateStateTransition(booking.status, newStatus);

    const oldStatus = booking.status;
    const now = new Date();
    booking.status = newStatus;

    if (options.cancellationReason) booking.cancellationReason = options.cancellationReason;
    if (options.cancelledBy) booking.cancelledBy = options.cancelledBy;
    if (options.notes) booking.notes = options.notes;

    // --- Lifecycle timestamps ---
    if (newStatus === BOOKING_STATUS.ACTIVE && oldStatus === BOOKING_STATUS.CONFIRMED) {
      // Physical handover: the trip clock starts now, not at the booked start time.
      const bookedDurationMs = new Date(booking.endDate) - new Date(booking.startDate);
      const durationMs = bookedDurationMs > 0 ? bookedDurationMs : 60 * 60 * 1000;
      booking.actualPickupAt = now;
      booking.tripEndsAt = new Date(now.getTime() + durationMs);
      // The plan is sold from the day the rider actually takes the EV, whenever
      // they happened to pay: a week collected on Friday runs Friday -> Friday.
      // The booked window is re-anchored to the handover too, so the rider's
      // booking list, the admin timeline and the invoice all read the same dates
      // as the trip clock instead of the slot that was originally reserved.
      booking.startDate = now;
      booking.endDate = booking.tripEndsAt;
      booking.startTime = clockLabel(now);
      booking.endTime = clockLabel(booking.tripEndsAt);
      if (isDepositOutstanding(booking)) {
        // The rider deferred the deposit: it is not in hand yet, and its
        // deadline runs from the real handover, not the slot they booked.
        booking.depositDueAt = new Date(now.getTime() + (booking.depositDueDays ?? 0) * DAY_IN_MS);
        booking.depositReminderSentAt = null;
      } else {
        booking.depositStatus = 'COLLECTED';
      }
      if (options.adminId) booking.pickupConfirmedBy = options.adminId;
      if (options.assignedPlateNumber) booking.assignedPlateNumber = options.assignedPlateNumber;
    }

    // Handover is the moment the cash is taken. Both routes into ACTIVE count:
    // a cash booking waits at PENDING_VERIFICATION for the admin and is often
    // taken straight to ACTIVE from there, never passing through CONFIRMED.
    const isPickup = newStatus === BOOKING_STATUS.ACTIVE
      && [BOOKING_STATUS.CONFIRMED, BOOKING_STATUS.PENDING_VERIFICATION].includes(oldStatus);
    if (isPickup && booking.paymentMethod === 'CASH') {
      await settleCashPayments(booking, { purpose: 'BOOKING', session, at: now });
    }

    if (newStatus === BOOKING_STATUS.PENDING_RETURN) {
      booking.returnRequestedAt = now;
    }

    if (newStatus === BOOKING_STATUS.ACTIVE && oldStatus === BOOKING_STATUS.PENDING_RETURN) {
      // Admin rejected the return - the trip resumes, so clear the drop claim.
      booking.returnRequestedAt = null;
    }

    if (newStatus === BOOKING_STATUS.COMPLETED) {
      booking.actualReturnAt = now;
      // Overtime banked by an extension (see applyExtension) survives a return
      // that is on time against the new deadline.
      booking.lateFee = Math.max(booking.lateFee || 0, await calculateLateFee(booking, now));
      booking.depositStatus = options.depositStatus || 'REFUNDED';
      if (isDepositOutstanding(booking)) {
        // A deposit the rider deferred and never paid cannot be refunded or
        // held: there is no money. It stays PENDING so it still shows as owed.
        booking.depositStatus = 'PENDING';
        logger.warn(`Booking ${booking.bookingId}: returned with its deferred deposit still unpaid`);
      }
      if (options.adminId) booking.returnConfirmedBy = options.adminId;

      // A cash extension is collected at the hub like the booking charge, but
      // there is no event at the moment it changes hands -- the rider is
      // already riding. The return is the last point at which it is certainly
      // collected, and it is the same transaction that invoices the booking,
      // so the Zoho push below sees the payment rather than missing it by one
      // status change.
      await settleCashPayments(booking, { purpose: 'EXTENSION', session, at: now });
      if (booking.depositStatus === 'REFUNDED') {
        await raiseDepositRefund(booking, session);
      }
    }

    if (newStatus.includes('CANCELLED') || newStatus === BOOKING_STATUS.RESERVATION_EXPIRED) {
      booking.cancelledAt = now;

      // Hand the coupon use back. A reservation that expired unpaid, or a
      // cancelled booking, otherwise permanently burns one of the coupon's
      // uses -- including the user's own per-user allowance. Idempotent: it
      // is a no-op if the usage row is already gone.
      const heldCouponId = booking.coupon?._id || booking.coupon;
      if (heldCouponId) {
        await couponsService.releaseCouponUsage({
          couponId: heldCouponId,
          bookingId: booking._id,
          session,
        });
      }
    }

    booking.statusHistory.push({
      status: newStatus,
      at: now,
      by: options.actorRole || options.cancelledBy || 'SYSTEM',
      note: options.note || options.notes || null,
    });

    // Save the booking first so the stock recount below sees its new status.
    await booking.save({ session });

    // --- Vehicle state effects ---
    // Recomputed from the bookings that actually hold the vehicle rather than
    // incremented/decremented by hand: the old +1/-1 arithmetic drifted whenever
    // a transition was missed, and it pinned `status` to BOOKED even when other
    // units were still free, which made the vehicle unbookable for everyone.
    const targetVehicleId = booking.vehicle?._id || booking.vehicle;
    await syncVehicleStock(targetVehicleId, session);

    await session.commitTransaction();

    // Ledger postings run first, straight after the commit. Everything below
    // (re-fetch, sockets, push) is presentation, and a failure there must not
    // cost us the accounting entry. Uses the unpopulated `booking` so
    // sub-ledger ids stay ObjectIds. Never throws.
    await ledgerHooks.onBookingStatusChange(booking, oldStatus, newStatus);

    // The GST documents follow the ledger. A booking is invoiced once it is
    // paid for: an online or wallet payment moves it to PENDING_VERIFICATION
    // with the payment already settled, and cash is settled at pickup above.
    // The other paid-for states are covered too, so a payment that reached a
    // booking some other way is not missed. The return adds the late fee; a
    // cancelled booking that was already invoiced is credited. All of these
    // are idempotent and none throws, so this cannot cost us the status change.
    const PAID_FOR = [
      BOOKING_STATUS.PENDING_VERIFICATION,
      BOOKING_STATUS.CONFIRMED,
      BOOKING_STATUS.ACTIVE,
    ];
    if (newStatus === 'COMPLETED') {
      await zohoHooks.onBookingCompleted(booking);
    } else if (newStatus.includes('CANCELLED')) {
      await zohoHooks.onBookingCancelled(booking, booking.cancellationReason);
    } else if (PAID_FOR.includes(newStatus)) {
      await zohoHooks.onBookingPaid(booking);
    }

    // Populate updated booking for notifications
    // The admin console merges socket updates with `{ ...row, ...payload }`, so an
    // absent kycDocuments key leaves the row's existing images in place.
    const updatedBooking = await Booking.findById(booking._id)
      .select('-kycDocuments')
      .populate({
        path: 'vehicle',
        populate: [
          { path: 'zone' },
          { path: 'category', select: 'name type' }
        ]
      })
      .populate('user', 'fullName phone email');

    await publishStatusChange(updatedBooking || booking, oldStatus, newStatus);

    return updatedBooking || booking;
  } catch (error) {
    // Both of these run work after commitTransaction() (socket fan-out, push
    // notifications, re-fetches). A throw from that tail used to reach here and
    // call abortTransaction() on an already-committed session, which raises
    // "Cannot call abortTransaction after calling commitTransaction" and buries
    // the real error behind it.
    if (session.inTransaction()) {
      await session.abortTransaction();
    }
    throw error;
  } finally {
    session.endSession();
  }
};

/**
 * Step 4 of the rental flow: the admin has physically handed the vehicle over.
 * This is the only way a booking becomes ACTIVE - a user cannot start their
 * own trip.
 */
export const confirmPickup = async (bookingId, adminId, options = {}) => {
  const booking = await Booking.findById(bookingId);
  if (!booking) throw new NotFoundError('Booking not found');

  if (booking.status !== BOOKING_STATUS.CONFIRMED) {
    throw new BadRequestError(
      `Pickup can only be confirmed for an approved booking. Current status: ${booking.status}`
    );
  }

  return handleStatusTransition(bookingId, BOOKING_STATUS.ACTIVE, {
    adminId,
    actorRole: 'ADMIN',
    note: options.note || 'Pickup verified at hub',
    assignedPlateNumber: options.assignedPlateNumber,
  });
};

/**
 * Step 7 of the rental flow: the user declares they have dropped the vehicle.
 * This does NOT close the booking - it parks it in PENDING_RETURN until an
 * admin verifies the vehicle is actually back.
 */
export const requestReturn = async (bookingId, userId, options = {}) => {
  const booking = await Booking.findById(bookingId);
  if (!booking) throw new NotFoundError('Booking not found');

  if (booking.user.toString() !== userId) {
    throw new ForbiddenError('Not allowed to return this booking');
  }

  if (![BOOKING_STATUS.ACTIVE, BOOKING_STATUS.OVERDUE].includes(booking.status)) {
    throw new BadRequestError(`Cannot return a booking with status: ${booking.status}`);
  }

  return handleStatusTransition(bookingId, BOOKING_STATUS.PENDING_RETURN, {
    actorRole: 'USER',
    note: options.note || 'User reported drop-off at hub',
  });
};

/**
 * Step 9 of the rental flow: the admin has the vehicle in hand and closes the
 * trip. Settles the late fee and deposit, and frees the vehicle.
 */
export const confirmReturn = async (bookingId, adminId, options = {}) => {
  const booking = await Booking.findById(bookingId);
  if (!booking) throw new NotFoundError('Booking not found');

  const returnable = [
    BOOKING_STATUS.PENDING_RETURN,
    BOOKING_STATUS.ACTIVE,
    BOOKING_STATUS.OVERDUE,
  ];
  if (!returnable.includes(booking.status)) {
    throw new BadRequestError(`Cannot complete a booking with status: ${booking.status}`);
  }

  return handleStatusTransition(bookingId, BOOKING_STATUS.COMPLETED, {
    adminId,
    actorRole: 'ADMIN',
    depositStatus: options.depositStatus,
    note: options.note || 'Return verified at hub',
  });
};

/**
 * Admin could not find the vehicle at the hub - push the booking back to a
 * running trip so the user (and the overdue clock) stay accountable.
 */
export const rejectReturn = async (bookingId, adminId, options = {}) => {
  const booking = await Booking.findById(bookingId);
  if (!booking) throw new NotFoundError('Booking not found');

  if (booking.status !== BOOKING_STATUS.PENDING_RETURN) {
    throw new BadRequestError(`No pending return to reject. Current status: ${booking.status}`);
  }

  const alreadyPastDeadline = booking.tripEndsAt && new Date(booking.tripEndsAt) < new Date();
  return handleStatusTransition(
    bookingId,
    alreadyPastDeadline ? BOOKING_STATUS.OVERDUE : BOOKING_STATUS.ACTIVE,
    {
      adminId,
      actorRole: 'ADMIN',
      note: options.note || 'Return could not be verified',
    }
  );
};

export const listBookings = async (query) => {
  const { page = 1, limit = 20, status, userId, vehicleId, ops, depositStatus } = query;
  
  const filter = {};
  
  if (status) {
    // Handle frontend mapped statuses or comma-separated raw statuses
    if (status === 'pending_approval') {
      filter.status = { $in: ['PENDING_VERIFICATION', 'RESERVED', 'PAYMENT_INITIATED'] };
    } else {
      const statuses = String(status).split(',').map((part) => part.trim()).filter(Boolean);
      filter.status = statuses.length > 1 ? { $in: statuses } : statuses[0];
    }
  }
  
  if (ops) {
    const now = new Date();
    switch (ops) {
      case 'live':
        filter.status = { $in: ['ACTIVE', 'OVERDUE', 'PENDING_RETURN'] };
        break;
      case 'pickups':
        filter.status = { $in: ['CONFIRMED', 'PENDING', 'RESERVED', 'PENDING_VERIFICATION', 'PAYMENT_INITIATED'] };
        break;
      case 'returns':
        filter.status = { $in: ['ACTIVE', 'PENDING_RETURN'] };
        break;
      case 'late':
        filter.status = 'OVERDUE';
        break;
      case 'extensions':
        filter.status = { $in: ['ACTIVE', 'OVERDUE'] };
        break;
      case 'cancelled':
        filter.status = { $in: ['CANCELLED', 'CANCELLED_BY_USER', 'CANCELLED_BY_ADMIN', 'CANCELLED_BY_SYSTEM', 'REJECTED', 'RESERVATION_EXPIRED'] };
        break;
    }
  }

  if (depositStatus === 'pay_later_due') {
    // Deposits riders deferred at checkout and still owe, on bookings that are
    // not over.
    filter.depositPayLater = true;
    filter.depositPaidAt = null;
    filter.status = {
      $in: ['PENDING_VERIFICATION', 'CONFIRMED', 'ACTIVE', 'OVERDUE', 'PENDING_RETURN'],
    };
  } else if (depositStatus) {
    if (depositStatus === 'pending_collection' || depositStatus === 'PENDING') {
      filter.depositStatus = { $in: ['PENDING', 'pending_collection'] };
    } else {
      filter.depositStatus = depositStatus;
    }
  }
  
  if (userId) filter.user = userId;
  if (vehicleId) filter.vehicle = vehicleId;

  const skip = (page - 1) * limit;

  const [bookings, total] = await Promise.all([
    Booking.find(filter)
      // Each booking carries ~2MB of base64 KYC images, so 8 rows was a 15.7MB
      // response that took 5s and blew past the client's HTTP timeout -- the
      // admin bookings list simply never rendered. The images are fetched
      // on demand from GET /bookings/:id when a booking is opened.
      .select('-kycDocuments')
      .populate({
        path: 'vehicle',
        populate: [
          { path: 'zone' },
          { path: 'category', select: 'name type' }
        ]
      })
      .populate('user', 'fullName phone')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Booking.countDocuments(filter)
  ]);

  // Real swap counts come only from BatterySwapLog (rider-initiated through our
  // own app) - Electica's /swaps feed carries no userId, so it cannot answer
  // "how many times has this rider swapped".
  const userIds = [...new Set(bookings.map((b) => b.user?._id).filter(Boolean).map(String))];
  if (userIds.length) {
    const swapStats = await BatterySwapLog.aggregate([
      { $match: { user: { $in: userIds.map((id) => new mongoose.Types.ObjectId(id)) } } },
      { $group: { _id: '$user', count: { $sum: 1 }, lastSwapAt: { $max: '$initiatedAt' } } },
    ]);
    const statsByUser = new Map(swapStats.map((s) => [String(s._id), s]));
    for (const booking of bookings) {
      const stats = booking.user?._id ? statsByUser.get(String(booking.user._id)) : null;
      booking.batterySwapCount = stats?.count || 0;
      booking.lastBatterySwapAt = stats?.lastSwapAt || null;
    }
  } else {
    for (const booking of bookings) {
      booking.batterySwapCount = 0;
      booking.lastBatterySwapAt = null;
    }
  }

  // How late a running rental is, and what the late fee would come to if it came
  // back right now. Computed here because the fee depends on the admin's
  // `lateFeePerDay` / `lateFeeGraceDays` settings, and the stored `lateFee` stays
  // 0 until the return is actually confirmed - so the list had no way to show
  // what an overdue booking is costing.
  await attachOverdueProjection(bookings);

  return {
    bookings,
    meta: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  };
};

/**
 * Adds `overdueDays` and `projectedLateFee` to every row that is past its
 * deadline. One settings read for the whole page, and the same day-wise rule
 * the return itself will apply (see calculateLateFee).
 */
const attachOverdueProjection = async (bookings) => {
  const now = Date.now();
  const late = bookings.filter((b) => {
    const deadline = b.tripEndsAt || b.endDate;
    return deadline
      && !b.actualReturnAt
      && IN_TRIP_STATUSES.includes(b.status)
      && new Date(deadline).getTime() < now;
  });

  for (const booking of bookings) {
    booking.overdueDays = 0;
    booking.projectedLateFee = 0;
  }
  if (!late.length) return;

  const saved = await settingsService.getSettingValues(['lateFeePerDay', 'lateFeeGraceDays']);
  const perDay = Number(saved.lateFeePerDay ?? DEFAULT_LATE_FEE_PER_DAY) || 0;
  const graceDays = Math.max(0, Number(saved.lateFeeGraceDays ?? DEFAULT_LATE_FEE_GRACE_DAYS) || 0);

  for (const booking of late) {
    const overMs = now - new Date(booking.tripEndsAt || booking.endDate).getTime();
    const lateDays = Math.ceil(overMs / DAY_IN_MS);
    booking.overdueDays = lateDays;
    booking.lateFeeGraceDays = graceDays;
    booking.lateFeePerDay = perDay;
    booking.projectedLateFee = perDay > 0
      ? Math.round(Math.max(0, lateDays - graceDays) * perDay)
      : 0;
  }
};

export const getBookingById = async (id) => {
  const booking = await Booking.findById(id)
    .populate({
      path: 'vehicle',
      populate: [
        { path: 'zone' },
        { path: 'category', select: 'name type' }
      ]
    })
    .populate('user', 'fullName phone email isVerified')
    .populate('coupon');

  if (!booking) {
    throw new NotFoundError('Booking not found');
  }
  return booking;
};

export const getLiveBookingStatus = async (id, userId) => {
  const booking = await Booking.findById(id)
    .populate({
      path: 'vehicle',
      select: 'name plateNumber images batteryLevel status pricePerHour zone category',
      populate: [
        { path: 'zone' },
        { path: 'category', select: 'name type' }
      ],
    })
    .populate('user', 'fullName phone');

  if (!booking) throw new NotFoundError('Booking not found');

  // Users can only see their own booking
  if (userId && booking.user._id.toString() !== userId) {
    throw new ForbiddenError('Not allowed to view this booking');
  }

  const now = new Date();
  const hasStarted = Boolean(booking.actualPickupAt);

  // Before handover the timer is only a preview of the booked window; once the
  // admin confirms pickup it runs on the real trip clock.
  const startsAt = hasStarted ? new Date(booking.actualPickupAt) : new Date(booking.startDate);
  const endsAt = hasStarted && booking.tripEndsAt
    ? new Date(booking.tripEndsAt)
    : new Date(booking.endDate);

  const totalDurationMs = Math.max(0, endsAt - startsAt);
  const elapsedMs = hasStarted ? Math.max(0, now - startsAt) : 0;
  const remainingMs = hasStarted ? Math.max(0, endsAt - now) : totalDurationMs;

  const remainingHours = Math.floor(remainingMs / (1000 * 60 * 60));
  const remainingMins = Math.floor((remainingMs % (1000 * 60 * 60)) / (1000 * 60));
  const remainingSecs = Math.floor((remainingMs % (1000 * 60)) / 1000);

  const pad = (n) => String(n).padStart(2, '0');

  return {
    id: booking._id,
    bookingId: booking.bookingId,
    status: booking.status,
    vehicle: booking.vehicle,
    assignedPlateNumber: booking.assignedPlateNumber,
    startDate: booking.startDate,
    endDate: booking.endDate,
    actualPickupAt: booking.actualPickupAt,
    tripEndsAt: booking.tripEndsAt,
    returnRequestedAt: booking.returnRequestedAt,
    actualReturnAt: booking.actualReturnAt,
    pickupLocation: booking.pickupLocation,
    dropLocation: booking.vehicle?.zone?.dropLocation?.address || booking.pickupLocation,
    statusHistory: booking.statusHistory,
    timer: {
      hasStarted,
      startsAt,
      endsAt,
      totalDurationMs,
      elapsedMs,
      remainingMs,
      remainingFormatted: `${pad(remainingHours)}:${pad(remainingMins)}:${pad(remainingSecs)}`,
      // Only a started trip can run late.
      isExpiringSoon: hasStarted && remainingMs > 0 && remainingMs <= RENTAL_REMINDER_LEAD_MS,
      isOverdue: hasStarted && now > endsAt,
      // Rentals are sold by the week and the month, so the rider is shown whole
      // days left rather than a ticking clock.
      totalDays: daysFromMs(totalDurationMs),
      remainingDays: daysFromMs(remainingMs),
      // Days left round up, days overdue round down - see daysFromMs.
      overdueDays: hasStarted && now > endsAt
        ? Math.max(1, Math.floor((now - endsAt) / DAY_IN_MS))
        : 0,
    },
    pricing: {
      total: booking.totalAmount,
      rentalBase: booking.rentalBase,
      batteryPackageFee: booking.batteryPackageFee,
      securityDeposit: booking.securityDeposit,
      lateFee: booking.lateFee || 0,
      depositStatus: booking.depositStatus,
      depositPayLater: Boolean(booking.depositPayLater),
      depositDueAt: booking.depositDueAt,
      depositPaidAt: booking.depositPaidAt,
    },
  };
};

const EXTENDABLE_STATUSES = [
  BOOKING_STATUS.CONFIRMED,
  BOOKING_STATUS.ACTIVE,
  BOOKING_STATUS.OVERDUE,
];

const loadExtendableBooking = async (bookingId, userId) => {
  const booking = await Booking.findById(bookingId).populate('vehicle');
  if (!booking) throw new NotFoundError('Booking not found');

  if (booking.user.toString() !== userId) {
    throw new ForbiddenError('Not allowed to extend this booking');
  }

  if (!EXTENDABLE_STATUSES.includes(booking.status)) {
    throw new BadRequestError(`Cannot extend a booking with status: ${booking.status}`);
  }
  return booking;
};

/**
 * Pushes the deadline out by `extraMs` and adds `extensionCost` to the booking.
 * Shared by the hourly extension and the paid plan extension.
 */
const applyExtension = async (booking, userId, { extraMs, extensionCost, note, invoiceLine }) => {
  const bookingId = booking._id;
  const nowMs = Date.now();

  // An extension has to buy real time. Adding the plan to a deadline that has
  // already passed - which is the normal case for an OVERDUE rental, and for a
  // cash extension the admin approves hours or days after it was raised - could
  // land the new deadline in the past as well: the rider paid, the approval
  // succeeded and nothing on their screen moved. A deadline that is already
  // behind us therefore restarts from now.
  const extendFrom = (date) => new Date(Math.max(new Date(date).getTime(), nowMs) + extraMs);

  // The deadline as it stands before this extension moves it. The original
  // booking's invoice bills up to the first one of these and then never changes,
  // so it is kept the first time the rental is extended.
  const previousDeadline = booking.tripEndsAt || booking.endDate;
  if (!booking.baseEndDate && previousDeadline) booking.baseEndDate = new Date(previousDeadline);

  // A started trip runs on tripEndsAt, so that is the deadline the extension
  // has to move for the timer and the reminder to follow.
  let newTripEndsAt = null;
  let shiftMs = extraMs;
  if (booking.tripEndsAt) {
    // Overtime already run up is banked before the deadline moves, so restarting
    // the clock does not quietly write off what the rider owes for being late.
    const accruedLateFee = await calculateLateFee(booking, new Date(nowMs));
    if (accruedLateFee > (booking.lateFee || 0)) booking.lateFee = accruedLateFee;

    newTripEndsAt = extendFrom(booking.tripEndsAt);
    shiftMs = newTripEndsAt.getTime() - new Date(booking.tripEndsAt).getTime();
    booking.tripEndsAt = newTripEndsAt;
    // The new deadline is in the future again, so the user deserves a fresh reminder.
    booking.reminderSentAt = null;
  }

  // The booked window moves in step with the live deadline. Before handover
  // there is no trip clock, so endDate IS the deadline the rider sees.
  const newEndDate = newTripEndsAt
    ? new Date(new Date(booking.endDate).getTime() + shiftMs)
    : extendFrom(booking.endDate);
  booking.endDate = newEndDate;
  booking.totalAmount = (booking.totalAmount || 0) + extensionCost;

  // Recorded on the booking so this extension can be billed as an invoice of
  // its own, leaving the original booking's invoice untouched.
  const newDeadline = newTripEndsAt || newEndDate;
  booking.extensions.push({
    at: new Date(nowMs),
    label: invoiceLine?.label || note,
    durationDays: invoiceLine?.durationDays || 0,
    amount: extensionCost,
    paymentMode: invoiceLine?.paymentMode || 'NONE',
    payment: invoiceLine?.payment || null,
    // The time actually bought. A deadline that had already passed restarts the
    // clock from now (see extendFrom), so this is not always the old deadline -
    // the overrun before it is covered by the late fee, not by this extension.
    periodFrom: new Date(newDeadline.getTime() - extraMs),
    periodTo: new Date(newDeadline),
  });

  booking.statusHistory.push({
    status: booking.status,
    at: new Date(),
    by: 'USER',
    note,
  });

  await booking.save();

  // An extension past the deadline should also lift an OVERDUE flag.
  if (booking.status === BOOKING_STATUS.OVERDUE && newTripEndsAt && newTripEndsAt > new Date()) {
    await handleStatusTransition(bookingId, BOOKING_STATUS.ACTIVE, {
      actorRole: 'USER',
      note: 'Rental extended past the overdue deadline',
    });
  }

  // Re-arm the reminder/overdue jobs against the new deadline.
  if (newTripEndsAt) {
    try {
      await scheduleTripJobs(booking);
    } catch (err) {
      logger.error(`Failed to reschedule trip jobs after extension: ${err.message}`);
    }
  }

  const updated = await Booking.findById(bookingId)
    .populate({ path: 'vehicle', populate: { path: 'zone' } })
    .populate('user', 'fullName phone email');

  try {
    const io = getIO();
    if (io) {
      io.to(`user_${userId}`).emit('BOOKING_STATUS_UPDATED', updated);
      io.to('admin_room').emit('BOOKING_STATUS_UPDATED', updated);
    }
  } catch (err) {
    logger.error(`Socket emission error on extension: ${err.message}`);
  }

  return { booking: updated || booking, extensionCost, newEndDate, newTripEndsAt };
};

export const extendBooking = async (bookingId, userId, extraHours) => {
  const booking = await loadExtendableBooking(bookingId, userId);

  if (!extraHours || extraHours < 1 || extraHours > 24) {
    throw new BadRequestError('Extra hours must be between 1 and 24');
  }

  // Pro-rated off the plan price. Multiplying `pricePerHour` (really the MONTHLY
  // price) by extraHours charged a full month for each extra hour.
  const extensionCost = Math.round(deriveHourlyRate(booking.vehicle, booking.rentalType) * extraHours);

  return applyExtension(booking, userId, {
    extraMs: extraHours * 60 * 60 * 1000,
    extensionCost,
    note: `Extended by ${extraHours}h`,
    invoiceLine: { label: `Extension - ${extraHours}h`, paymentMode: 'NONE' },
  });
};

// --- Paid plan extensions ---
// The plans are the Weekly / Monthly prices the admin sets on each EV
// (`pricePerDay` = weekly, `pricePerHour` = monthly; see utils/pricing.js).

// The admin's Weekly / Monthly price is the ex-GST price. `price` is what the
// rider pays - the plan price plus GST - so every charge, payment and invoice
// downstream (which all treat amounts as GST-inclusive) stays correct.
const buildExtensionPlans = (vehicle, gstRate) => {
  const rate = Number(gstRate) || 0;
  return [
    { id: 'WEEKLY', name: 'Weekly plan', durationDays: 7, basePrice: Number(vehicle?.pricePerDay) || 0 },
    { id: 'MONTHLY', name: 'Monthly plan', durationDays: 30, basePrice: Number(vehicle?.pricePerHour) || 0 },
  ]
    .filter((plan) => plan.basePrice > 0)
    .map((plan) => {
      const gstAmount = Math.round(plan.basePrice * rate / 100);
      return { ...plan, gstRate: rate, gstAmount, price: plan.basePrice + gstAmount };
    });
};

const findExtensionPlan = async (vehicle, planId) => {
  const pricingSettings = await settingsService.getSettings('pricing');
  const plan = buildExtensionPlans(vehicle, pricingSettings.gstRate ?? 18)
    .find((p) => p.id === String(planId || '').toUpperCase());
  if (!plan) throw new BadRequestError('This plan is not available for your EV');
  return plan;
};

export const getExtensionPlans = async (bookingId, userId) => {
  const booking = await loadExtendableBooking(bookingId, userId);
  const pricingSettings = await settingsService.getSettings('pricing');
  return buildExtensionPlans(booking.vehicle, pricingSettings.gstRate ?? 18);
};

export const createExtensionOrder = async (bookingId, userId, planId) => {
  const booking = await loadExtendableBooking(bookingId, userId);
  const plan = await findExtensionPlan(booking.vehicle, planId);

  if (!razorpay) {
    throw new BadRequestError('Online payments are not configured. Please contact support.');
  }

  const order = await razorpay.orders.create({
    amount: Math.round(plan.price * 100), // paise
    currency: 'INR',
    receipt: `${booking.bookingId}-EXT-${Date.now()}`.slice(0, 40),
    notes: { bookingId: booking._id.toString(), userId, purpose: 'EXTENSION', planId: plan.id },
  });

  await Payment.create({
    booking: booking._id,
    amount: plan.price,
    method: 'ONLINE',
    status: 'INITIATED',
    purpose: 'EXTENSION',
    extensionPlan: plan.id,
    razorpayOrderId: order.id,
    idempotencyKey: `ext-${booking._id}-${order.id}`,
  });

  return {
    plan,
    razorpayOrderId: order.id,
    razorpayKeyId: env.RAZORPAY_KEY_ID,
    amount: plan.price,
    currency: 'INR',
    bookingId: booking.bookingId,
  };
};

export const verifyExtensionPayment = async (bookingId, userId, { razorpayOrderId, razorpayPaymentId, razorpaySignature }) => {
  const payment = await Payment.findOne({
    booking: bookingId,
    razorpayOrderId,
    purpose: 'EXTENSION',
  });
  if (!payment) throw new NotFoundError('Extension payment not found');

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

  // Claim the payment atomically so a retried verify call cannot extend twice.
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
  if (!claimed) {
    throw new ConflictError('This extension payment has already been applied');
  }

  const booking = await loadExtendableBooking(bookingId, userId);
  const plan = await findExtensionPlan(booking.vehicle, payment.extensionPlan);

  const result = await applyExtension(booking, userId, {
    extraMs: plan.durationDays * DAY_IN_MS,
    extensionCost: payment.amount,
    note: `Extended with ${plan.name} (${plan.durationDays} days) - paid online`,
    invoiceLine: {
      label: `Extension - ${plan.name} (+${plan.durationDays} days)`,
      durationDays: plan.durationDays,
      paymentMode: 'ONLINE',
      payment: payment._id,
    },
  });
  await notifyAdminsOfExtension(result.booking, plan, 'ONLINE');

  // Paid online, so it is invoiced now. Never throws.
  await zohoHooks.onExtensionPaid(result.booking);
  return result;
};

/**
 * Cash (COD) plan extension: nothing is extended yet. The rider's request is
 * recorded and an admin has to approve it before any time is added, so a rider
 * cannot grant themselves a rental they have not paid for.
 */
export const requestCashExtension = async (bookingId, userId, planId) => {
  // An extension is a fresh supply being bought, not part of what the rider
  // already paid for, so the switch applies even on a booking that itself ran
  // on cash.
  await cod.assertCodEnabled();

  const booking = await loadExtendableBooking(bookingId, userId);
  const plan = await findExtensionPlan(booking.vehicle, planId);

  const existing = await ExtensionRequest.findOne({ booking: booking._id, status: 'PENDING' });
  if (existing) {
    throw new ConflictError('An extension request for this booking is already awaiting approval');
  }

  const request = await ExtensionRequest.create({
    booking: booking._id,
    user: userId,
    planId: plan.id,
    planName: plan.name,
    durationDays: plan.durationDays,
    amount: plan.price,
  });

  const populated = await Booking.findById(booking._id).populate('user', 'fullName phone email');
  await notifyAdminsOfExtensionRequest(populated, plan);

  return { request, booking: populated };
};

/**
 * Admin approves a cash extension: only now is the time added and the cash
 * recorded as a PENDING payment for the hub team to collect.
 */
export const approveCashExtension = async (requestId, adminId) => {
  const request = await ExtensionRequest.findById(requestId);
  if (!request) throw new NotFoundError('Extension request not found');
  if (request.status !== 'PENDING') {
    throw new ConflictError(`This request has already been ${request.status.toLowerCase()}`);
  }

  const booking = await loadExtendableBooking(
    request.booking.toString(),
    request.user.toString()
  );
  const plan = await findExtensionPlan(booking.vehicle, request.planId);

  const payment = await Payment.create({
    booking: booking._id,
    amount: plan.price,
    method: 'CASH',
    status: 'PENDING',
    purpose: 'EXTENSION',
    extensionPlan: plan.id,
  });

  const result = await applyExtension(booking, request.user.toString(), {
    extraMs: plan.durationDays * DAY_IN_MS,
    extensionCost: plan.price,
    note: `Extended with ${plan.name} (${plan.durationDays} days) - cash on delivery, approved by admin`,
    invoiceLine: {
      label: `Extension - ${plan.name} (+${plan.durationDays} days, cash at hub)`,
      durationDays: plan.durationDays,
      paymentMode: 'CASH',
      payment: payment._id,
    },
  });

  request.status = 'APPROVED';
  request.decidedBy = adminId;
  request.decidedAt = new Date();
  request.payment = payment._id;
  await request.save();

  // Same announcement an online extension makes, so every admin screen - the
  // bookings board and the billing list - refreshes off one event.
  await notifyAdminsOfExtension(result.booking, plan, 'CASH');

  try {
    await notifyUser({
      userId: request.user.toString(),
      title: 'Rental extension approved',
      body: `Your ${plan.name} extension is active. Pay Rs ${plan.price} in cash at the hub.`,
      referenceId: booking._id,
      event: 'EXTENSION_APPROVED',
      data: { bookingId: booking.bookingId, planId: plan.id },
    });
  } catch (err) {
    logger.error(`Failed to notify rider of extension approval: ${err.message}`);
  }

  return { request, ...result };
};

export const rejectCashExtension = async (requestId, adminId, reason) => {
  const request = await ExtensionRequest.findById(requestId);
  if (!request) throw new NotFoundError('Extension request not found');
  if (request.status !== 'PENDING') {
    throw new ConflictError(`This request has already been ${request.status.toLowerCase()}`);
  }

  request.status = 'REJECTED';
  request.decidedBy = adminId;
  request.decidedAt = new Date();
  request.rejectionReason = reason || null;
  await request.save();

  try {
    await notifyUser({
      userId: request.user.toString(),
      title: 'Rental extension declined',
      body: reason
        ? `Your ${request.planName} extension was declined: ${reason}`
        : `Your ${request.planName} extension request was declined.`,
      referenceId: request.booking,
      event: 'EXTENSION_REJECTED',
      data: { planId: request.planId },
    });
  } catch (err) {
    logger.error(`Failed to notify rider of extension rejection: ${err.message}`);
  }

  return request;
};

export const listExtensionRequests = async ({ status } = {}) => {
  const filter = status ? { status } : {};
  return ExtensionRequest.find(filter)
    .populate('booking', 'bookingId status tripEndsAt endDate totalAmount')
    .populate('user', 'fullName phone email')
    .sort({ createdAt: -1 })
    .limit(200)
    .lean();
};

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Splits a GST-inclusive amount into its ex-tax value and the tax on it. */
const splitInclusiveAmount = (amount, gstRateNum) => {
  const gross = round2(amount);
  const divisor = 1 + (Number(gstRateNum) || 0) / 100;
  const taxAmount = round2(gross - gross / divisor);
  return { baseAmount: round2(gross - taxAmount), taxAmount };
};

const extensionsOf = (booking) =>
  (Array.isArray(booking?.extensions) ? booking.extensions : []).filter((ext) => (ext?.amount || 0) > 0);

const invoiceRefOf = (booking) =>
  booking?.bookingId || booking?._id?.toString().slice(-6).toUpperCase() || 'UNKNOWN';

/**
 * Every invoice a booking has: one for the original rental, and one for each
 * extension. An extension is a fresh supply bought later, at its own price, for
 * its own stretch of time, so it is billed by its own document rather than
 * folded into the invoice already issued for the first rental - extending a
 * rental therefore never changes the invoice the rider already has.
 *
 * `totalAmount` on the booking is the running total of all of them, so the
 * original rental is what is left once every extension is taken off it.
 * Everything stored is GST-inclusive, and each invoice derives its own tax.
 *
 * The periods come from `baseEndDate` and `extensions[].periodFrom|periodTo`,
 * both written since invoices were split. A booking extended before that falls
 * back to the extensions' own timestamps, which brackets each period closely
 * enough to read, so its invoices still split rather than stay merged.
 */
export const buildBookingInvoices = (booking, gstRateNum) => {
  if (!booking) return [];

  const extensions = extensionsOf(booking);
  const liveDeadline = booking.tripEndsAt || booking.endDate || null;
  const rentalFrom = booking.actualPickupAt || booking.startDate || null;
  const periodDays = (from, to) => (from && to ? daysFromMs(new Date(to) - new Date(from)) : 0);

  // --- the original rental ---
  const extensionsTotal = round2(extensions.reduce((sum, ext) => sum + (ext.amount || 0), 0));
  // The security deposit is collected with the rental but is not a supply: it
  // carries no GST and is returned, so it is kept out of the taxable figures
  // and shown on its own line.
  const securityDeposit = round2(Math.max(0, Number(booking.securityDeposit) || 0));
  const serviceFee = booking.serviceFee || 0;
  const platformFee = booking.platformFee || 0;
  const chargesTotal = round2(Math.max(0, (booking.totalAmount || 0) - extensionsTotal - securityDeposit));
  const baseTotal = round2(chargesTotal + securityDeposit);

  // `rentalBase` and `taxAmount` are written once, when the booking is created,
  // so they are the original rental's own figures - preferred over re-deriving
  // them whenever they still add up to what is left after the extensions.
  const storedBase = Number(booking.rentalBase) || 0;
  const storedTax = Number(booking.taxAmount) || 0;
  const storedReconciles = storedBase > 0 && storedTax > 0
    && Math.abs(storedBase + serviceFee + platformFee + storedTax - chargesTotal) < 1;
  const taxAmount = storedReconciles ? storedTax : splitInclusiveAmount(chargesTotal, gstRateNum).taxAmount;
  // What is left of the charges once tax and the fees (shown as their own rows)
  // are taken off is the rent itself.
  const baseSplit = {
    baseAmount: round2(Math.max(0, chargesTotal - taxAmount - serviceFee - platformFee)),
    taxAmount,
  };

  const baseTo = booking.baseEndDate || extensions[0]?.periodFrom || extensions[0]?.at || liveDeadline;

  const ref = invoiceRefOf(booking);
  const invoices = [{
    part: 'BASE',
    extensionIndex: null,
    invoiceId: `INV-${ref}`,
    date: booking.actualReturnAt || booking.createdAt,
    rentalFrom,
    rentalTo: baseTo,
    rentalDays: periodDays(rentalFrom, baseTo),
    totalAmount: baseTotal,
    baseAmount: baseSplit.baseAmount,
    taxAmount: baseSplit.taxAmount,
    lineItems: [{ label: 'Rental charges', amount: baseSplit.baseAmount }],
    serviceFee,
    platformFee,
    securityDeposit,
    // The rider deferred the deposit and has not paid it: it is still owed,
    // so the invoice must not count it as paid.
    depositOutstanding: securityDeposit > 0 && isDepositOutstanding(booking),
    paymentMethod: booking.paymentMethod || 'CASH',
    unpaidCash: false,
  }];

  // --- one invoice per extension ---
  extensions.forEach((ext, idx) => {
    const split = splitInclusiveAmount(ext.amount, gstRateNum);
    // Without a recorded window, an extension is taken to run from when it was
    // bought until the next one was - which is how the rental actually ran, give
    // or take the hours between the old deadline and the rider renewing.
    const from = ext.periodFrom
      || extensions[idx - 1]?.periodTo
      || (idx === 0 ? (booking.baseEndDate || ext.at) : ext.at);
    const to = ext.periodTo || extensions[idx + 1]?.periodFrom || extensions[idx + 1]?.at || liveDeadline;

    invoices.push({
      part: `EXT${idx + 1}`,
      extensionIndex: idx,
      invoiceId: `INV-${ref}-EXT${idx + 1}`,
      date: ext.at,
      rentalFrom: from,
      rentalTo: to,
      rentalDays: ext.durationDays || periodDays(from, to),
      totalAmount: round2(ext.amount),
      baseAmount: split.baseAmount,
      taxAmount: split.taxAmount,
      lineItems: [{ label: ext.label || 'Rental extension', amount: split.baseAmount }],
      // The service and platform fees are charged on the booking, not again on
      // the extra time bought later.
      serviceFee: 0,
      platformFee: 0,
      paymentMethod: ext.paymentMode === 'NONE' ? (booking.paymentMethod || 'CASH') : ext.paymentMode,
      // A cash extension is settled at the hub, so approving it does not pay it.
      unpaidCash: ext.paymentMode === 'CASH',
    });
  });

  return invoices;
};

/** The customer and vehicle header every invoice for a booking shares. */
const invoiceParty = (booking) => ({
  bookingId: booking.bookingId,
  bookingDbId: booking._id,
  customerName: booking.user?.fullName || booking.user?.name || 'Customer',
  customerPhone: booking.user?.phone || '',
  customerEmail: booking.user?.email || '',
  vehicleName: booking.vehicle
    ? `${booking.vehicle.brand || ''} ${booking.vehicle.model || booking.vehicle.name || ''}`.trim()
    : 'EV Rental',
  plateNumber: booking.assignedPlateNumber || booking.vehicle?.plateNumber || '',
});

const loadOwnBooking = async (bookingId, userId) => {
  const booking = await Booking.findById(bookingId)
    .populate('user', 'fullName phone email')
    .populate('vehicle', 'name brand model plateNumber');
  if (!booking) throw new NotFoundError('Booking not found');
  if (booking.user._id.toString() !== userId) {
    throw new ForbiddenError('Not allowed to view this invoice');
  }
  return booking;
};

/**
 * The rider's invoices for a booking: the rental, plus one per extension. Built
 * from the booking rather than stored rows because invoices are derived, not
 * persisted (see models/Invoice.js).
 */
export const getBookingInvoices = async (bookingId, userId) => {
  const booking = await loadOwnBooking(bookingId, userId);
  const pricingSettings = await settingsService.getSettings('pricing');
  const gstRateNum = Number(pricingSettings.gstRate ?? 18);
  const party = invoiceParty(booking);

  return buildBookingInvoices(booking, gstRateNum).map((invoice) => ({
    ...party,
    ...invoice,
    gstRate: `${gstRateNum}%`,
    status: invoice.unpaidCash
      ? 'Unpaid'
      : booking.status === 'COMPLETED' ? 'Paid' : 'Confirmed',
  }));
};

/**
 * One of those invoices, for the PDF. `part` is 'BASE' - the original rental,
 * and what the rider's Invoice button asks for - or 'EXT1', 'EXT2', ... for an
 * extension.
 */
export const getBookingInvoice = async (bookingId, userId, part = 'BASE') => {
  const invoices = await getBookingInvoices(bookingId, userId);
  const wanted = String(part || 'BASE').toUpperCase();
  const invoice = invoices.find((inv) => inv.part === wanted);
  if (!invoice) throw new NotFoundError('Invoice not found for this booking');
  return invoice;
};

export const getPendingExtensionRequest = async (bookingId, userId) =>
  ExtensionRequest.findOne({ booking: bookingId, user: userId, status: 'PENDING' }).lean();

// Tells the admins a rider is waiting on a cash extension decision.
const notifyAdminsOfExtensionRequest = async (booking, plan) => {
  try {
    await notifyAdmins({
      event: 'EXTENSION_REQUESTED',
      title: 'Extension request - approval needed',
      body: `${booking.user?.fullName || 'A customer'} asked to extend booking ${booking.bookingId} `
        + `with the ${plan.name} (+${plan.durationDays} days, Rs ${plan.price}) paying cash. Approve to add the time.`,
      payload: {
        bookingId: booking.bookingId,
        id: String(booking._id),
        customerName: booking.user?.fullName || '',
        planId: plan.id,
        planName: plan.name,
        durationDays: plan.durationDays,
        amount: plan.price,
        paymentMode: 'CASH',
      },
    });
  } catch (err) {
    logger.error(`Failed to notify admins of extension request: ${err.message}`);
  }
};

// Tells the admins a rider extended, and whether they paid online or chose cash.
const notifyAdminsOfExtension = async (booking, plan, paymentMode) => {
  const isCash = paymentMode === 'CASH';
  try {
    await notifyAdmins({
      event: 'BOOKING_EXTENDED',
      title: isCash ? 'Rental extended - cash to collect' : 'Rental extended - paid online',
      body: `${booking.user?.fullName || 'A customer'} extended booking ${booking.bookingId} with the ${plan.name} `
        + `(+${plan.durationDays} days, Rs ${plan.price}) - ${isCash ? 'cash on delivery, collect at the hub' : 'paid online'}.`,
      payload: {
        bookingId: booking.bookingId,
        id: String(booking._id),
        customerName: booking.user?.fullName || '',
        planId: plan.id,
        planName: plan.name,
        durationDays: plan.durationDays,
        amount: plan.price,
        paymentMode,
      },
    });
  } catch (err) {
    logger.error(`Admin extension notification failed: ${err.message}`);
  }
};

// --- Admin edit ---
// Booking details an admin may correct by hand. Status is deliberately not here:
// it has its own lifecycle actions (approve, pickup, return, cancel) with side
// effects on stock, deposits and payments.
const ADMIN_EDITABLE_FIELDS = [
  'startDate', 'startTime', 'endDate', 'endTime', 'tripEndsAt',
  'pickupLocation', 'assignedPlateNumber', 'paymentMethod', 'depositStatus',
  'securityDeposit', 'lateFee', 'totalAmount', 'notes',
];
const DATE_FIELDS = ['startDate', 'endDate', 'tripEndsAt'];

const sameValue = (a, b) => {
  if (a instanceof Date || b instanceof Date) {
    return a && b && new Date(a).getTime() === new Date(b).getTime();
  }
  return (a ?? null) === (b ?? null);
};

export const adminUpdateBooking = async (bookingId, adminId, data = {}) => {
  const booking = await Booking.findById(bookingId);
  if (!booking) throw new NotFoundError('Booking not found');

  const changed = [];
  for (const field of ADMIN_EDITABLE_FIELDS) {
    if (data[field] === undefined) continue;
    let value = data[field];
    if (DATE_FIELDS.includes(field) && value !== null) value = new Date(value);
    if (typeof value === 'string') value = value.trim();
    if (field === 'assignedPlateNumber' && value) value = value.toUpperCase();
    if (sameValue(booking[field], value)) continue;
    booking[field] = value;
    changed.push(field);
  }

  if (changed.length === 0) {
    throw new BadRequestError('Nothing to update');
  }

  if (new Date(booking.endDate) <= new Date(booking.startDate)) {
    throw new BadRequestError('End date must be after start date');
  }
  if (changed.includes('tripEndsAt') && !booking.actualPickupAt) {
    throw new BadRequestError('Return deadline can only be changed after the trip has started');
  }

  const deadlineMoved = changed.includes('tripEndsAt');
  if (deadlineMoved) {
    // A new deadline deserves a fresh reminder.
    booking.reminderSentAt = null;
  }

  booking.statusHistory.push({
    status: booking.status,
    at: new Date(),
    by: 'ADMIN',
    note: `Edited by admin: ${changed.join(', ')}`,
  });

  await booking.save();

  if (deadlineMoved && [BOOKING_STATUS.ACTIVE, BOOKING_STATUS.OVERDUE].includes(booking.status)) {
    if (booking.status === BOOKING_STATUS.OVERDUE && booking.tripEndsAt > new Date()) {
      await handleStatusTransition(bookingId, BOOKING_STATUS.ACTIVE, {
        actorRole: 'ADMIN',
        note: 'Return deadline moved by admin',
      });
    }
    try {
      await scheduleTripJobs(booking);
    } catch (err) {
      logger.error(`Failed to reschedule trip jobs after admin edit: ${err.message}`);
    }
  }

  const updated = await Booking.findById(bookingId)
    .select('-kycDocuments')
    .populate({ path: 'vehicle', populate: { path: 'zone' } })
    .populate('user', 'fullName phone email');

  try {
    const io = getIO();
    if (io) {
      io.to(`user_${booking.user}`).emit('BOOKING_STATUS_UPDATED', updated);
      io.to('admin_room').emit('BOOKING_STATUS_UPDATED', updated);
    }
  } catch (err) {
    logger.error(`Socket emission error on admin edit: ${err.message}`);
  }

  logger.info(`Booking ${booking.bookingId} edited by admin ${adminId}: ${changed.join(', ')}`);
  return updated;
};

// Admin asks the rider's app, right now, to report its GPS position. Nothing is
// polled or stored continuously - this only ever reflects the one moment the
// rider's device answered.
export const requestLiveLocation = async (bookingId) => {
  const booking = await Booking.findById(bookingId).select('user status lastKnownLocation');
  if (!booking) {
    throw new NotFoundError('Booking not found');
  }
  if (!['ACTIVE', 'OVERDUE', 'PENDING_RETURN'].includes(booking.status)) {
    throw new BadRequestError('Location can only be requested for an active rental');
  }

  await Booking.updateOne({ _id: booking._id }, { $set: { locationRequestedAt: new Date() } });

  const room = `user_${booking.user}`;
  const io = getIO();
  // Only the socket server can see who is connected; the Redis emitter used by a
  // separate API process cannot, in which case presence is unknown (null).
  let riderOnline = null;
  if (io) {
    if (typeof io.in === 'function' && typeof io.in(room).fetchSockets === 'function') {
      try {
        riderOnline = (await io.in(room).fetchSockets()).length > 0;
      } catch {
        riderOnline = null;
      }
    }
    io.to(room).emit('LOCATION_REQUESTED', { bookingId: String(booking._id) });
  }

  // With the app closed nothing is listening on the socket, so nudge the rider
  // to open it; the app answers the request as soon as it reconnects.
  if (riderOnline !== true) {
    sendNotificationToOwner({
      ownerType: 'USER',
      ownerId: String(booking.user),
      payload: {
        title: 'Share your live location',
        body: 'The Vegah hub needs your scooty location. Open the app to share it.',
        data: { type: 'LOCATION_REQUESTED', bookingId: String(booking._id) },
      },
    }).catch((err) => logger.error(`Location request push failed for booking ${booking._id}: ${err.message}`));
  }

  const last = booking.lastKnownLocation;
  return {
    requested: true,
    riderOnline,
    lastKnownLocation: last?.lat != null && last?.lng != null ? last : null,
  };
};

// Rider's app responding to the LOCATION_REQUESTED event above.
export const reportLiveLocation = async (bookingId, userId, { lat, lng, accuracy }) => {
  const booking = await Booking.findById(bookingId).select('user');
  if (!booking) {
    throw new NotFoundError('Booking not found');
  }
  if (String(booking.user) !== String(userId)) {
    throw new ForbiddenError('Not allowed');
  }

  const updatedAt = new Date();
  booking.lastKnownLocation = { lat, lng, accuracy: accuracy ?? null, updatedAt };
  booking.locationRequestedAt = null;
  await booking.save();

  const io = getIO();
  if (io) {
    io.to('admin_room').emit('LOCATION_UPDATED', {
      bookingId: String(booking._id),
      lat,
      lng,
      accuracy: accuracy ?? null,
      updatedAt,
    });
  }

  return { lat, lng, accuracy: accuracy ?? null, updatedAt };
};
