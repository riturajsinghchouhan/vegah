import mongoose from 'mongoose';

const { Schema } = mongoose;

const bookingSchema = new Schema({
  bookingId: { type: String, required: true, unique: true }, // "EVR-12345"
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  vehicle: { type: Schema.Types.ObjectId, ref: 'Vehicle', required: true, index: true },
  rentalType: { type: String, enum: ['HOURLY', 'DAILY'], required: true },
  startDate: { type: Date, required: true },
  startTime: { type: String, required: true },
  endDate: { type: Date, required: true },
  endTime: { type: String, required: true },
  // Set by the admin at physical handover; the trip timer runs from here, not from startDate.
  actualPickupAt: { type: Date, default: null },
  // actualPickupAt + booked duration. Authoritative deadline once the trip has started.
  tripEndsAt: { type: Date, default: null },
  // Set when the user declares the vehicle dropped; cleared deadline is still tripEndsAt.
  returnRequestedAt: { type: Date, default: null },
  actualReturnAt: { type: Date, default: null },
  pickupConfirmedBy: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
  returnConfirmedBy: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
  reminderSentAt: { type: Date, default: null },
  lateFee: { type: Number, default: 0 },
  pickupLocation: { type: String, required: true },
  assignedPlateNumber: { type: String, default: null },
  batteryPackage: { type: String, enum: ['NONE', 'SINGLE', 'UNLIMITED'], default: 'SINGLE' },

  // Populated on-demand when an admin requests the rider's live location
  // (see POST /bookings/:id/request-location and POST /bookings/:id/location).
  // Never polled continuously - only set when the rider's app responds to a request.
  lastKnownLocation: {
    lat: { type: Number, default: null },
    lng: { type: Number, default: null },
    accuracy: { type: Number, default: null },
    updatedAt: { type: Date, default: null },
  },
  // Set while an admin's location request is waiting on the rider's app, so it
  // can be re-sent when the app reconnects (the socket event is lost while closed).
  locationRequestedAt: { type: Date, default: null },

  rentalBase: { type: Number, required: true },
  batteryPackageFee: { type: Number, default: 0 },
  serviceFee: { type: Number, default: 0 },
  platformFee: { type: Number, default: 0 },
  taxAmount: { type: Number, default: 0 },
  discountAmount: { type: Number, default: 0 },
  securityDeposit: { type: Number, required: true },
  totalAmount: { type: Number, required: true },

  coupon: { type: Schema.Types.ObjectId, ref: 'Coupon', default: null },

  // How the customer chose to pay. CASH is settled at the hub during pickup, so
  // the admin needs to see it on the booking.
  paymentMethod: { type: String, enum: ['ONLINE', 'WALLET', 'CASH'], default: 'ONLINE' },

  kycDocuments: {
    aadharFile: { type: String, default: null },
    licenseFile: { type: String, default: null },
    userPhotoFile: { type: String, default: null },
  },

  status: {
    type: String,
    enum: [
      'RESERVED',
      'PENDING_VERIFICATION',
      'PAYMENT_INITIATED',
      'CONFIRMED',
      'ACTIVE',
      'PENDING_RETURN',
      'COMPLETED',
      'OVERDUE',
      'CANCELLED_BY_USER',
      'CANCELLED_BY_ADMIN',
      'CANCELLED_BY_SYSTEM',
      'PAYMENT_FAILED',
      'RESERVATION_EXPIRED',
    ],
    required: true,
    index: true,
  },

  reservationExpiresAt: { type: Date, default: null },
  cancellationReason: { type: String, default: null },
  cancelledBy: { type: String, enum: ['USER', 'ADMIN', 'SYSTEM'], default: null },
  cancelledAt: { type: Date, default: null },
  notes: { type: String, default: null },
  idempotencyKey: { type: String, unique: true, sparse: true },
  depositStatus: { type: String, enum: ['PENDING', 'COLLECTED', 'REFUNDED'], default: 'PENDING' },
  // The rider chose to pay the rental now and the security deposit later (see
  // settings/depositPayLater.js). `totalAmount` still includes the deposit; only
  // the first payment leaves it out, and the deposit is paid as a payment of
  // its own (purpose DEPOSIT) by the same method as the first one.
  depositPayLater: { type: Boolean, default: false },
  // Days after pickup the deposit is due, copied from the setting at booking
  // time so a later change to the setting does not move this booking's deadline.
  depositDueDays: { type: Number, default: null },
  // Pickup + depositDueDays. Set from the booked start, then re-anchored to the
  // real handover once the admin confirms pickup.
  depositDueAt: { type: Date, default: null },
  depositPaidAt: { type: Date, default: null },
  depositReminderSentAt: { type: Date, default: null },
  // The deadline the rental was originally sold with, captured the first time it
  // is extended. `endDate` moves with every extension, so without this the
  // original booking's own invoice could not say which period it billed for.
  baseEndDate: { type: Date, default: null },
  // Every extension applied to this rental. `totalAmount` already includes these,
  // so each one is billed as an invoice of its own (the original booking's
  // invoice never changes) - see buildBookingInvoices in bookings.service.js.
  extensions: [{
    _id: false,
    at: { type: Date, default: Date.now },
    label: { type: String, default: 'Rental extension' },
    durationDays: { type: Number, default: 0 },
    amount: { type: Number, default: 0 },
    paymentMode: { type: String, enum: ['ONLINE', 'CASH', 'NONE'], default: 'NONE' },
    payment: { type: Schema.Types.ObjectId, ref: 'Payment', default: null },
    // The stretch of rental this extension bought: the deadline before it, and
    // the deadline after. Its invoice bills exactly this window.
    periodFrom: { type: Date, default: null },
    periodTo: { type: Date, default: null },
  }],
  // Timestamped audit trail of every state change, for the admin booking timeline.
  statusHistory: [{
    _id: false,
    status: { type: String, required: true },
    at: { type: Date, default: Date.now },
    by: { type: String, enum: ['USER', 'ADMIN', 'SYSTEM'], default: 'SYSTEM' },
    note: { type: String, default: null },
  }],
}, { timestamps: true });

bookingSchema.index({ user: 1, status: 1, createdAt: -1 });
bookingSchema.index({ vehicle: 1, status: 1 });
bookingSchema.index({ startDate: 1, endDate: 1 });
bookingSchema.index({ depositPayLater: 1, depositPaidAt: 1, depositDueAt: 1 });
// TTL index for informational purposes, actual expiry handled by BullMQ
bookingSchema.index(
  { reservationExpiresAt: 1 }, 
  { expireAfterSeconds: 0, partialFilterExpression: { status: 'RESERVED' } }
);

const Booking = mongoose.model('Booking', bookingSchema);
export default Booking;
