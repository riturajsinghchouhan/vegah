import mongoose from 'mongoose';

const { Schema } = mongoose;

const paymentSchema = new Schema({
  booking: { type: Schema.Types.ObjectId, ref: 'Booking', required: true, index: true },
  amount: { type: Number, required: true },
  method: { type: String, enum: ['UPI', 'CARD', 'NET_BANKING', 'WALLET', 'ONLINE', 'CASH', null], default: null },
  status: {
    type: String,
    enum: ['INITIATED', 'PENDING', 'SUCCESS', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED'],
    default: 'INITIATED',
  },
  // Which gateway an online payment was opened on, and so must be confirmed
  // on. Null for wallet and cash, and for online rows from before Zoho
  // Payments, which are all Razorpay.
  gateway: { type: String, enum: ['RAZORPAY', 'ZOHO', null], default: null },
  zohoSessionId: { type: String, unique: true, sparse: true },
  zohoPaymentId: { type: String, unique: true, sparse: true },
  razorpayOrderId: { type: String, unique: true, sparse: true },
  razorpayPaymentId: { type: String, unique: true, sparse: true },
  razorpaySignature: { type: String, default: null, select: false },
  razorpayResponse: { type: Schema.Types.Mixed, default: null, select: false },
  signatureVerified: { type: Boolean, default: false },
  // BOOKING = the original booking charge, EXTENSION = a paid plan extension,
  // DEPOSIT = a security deposit the rider chose to pay after the booking.
  purpose: { type: String, enum: ['BOOKING', 'EXTENSION', 'DEPOSIT'], default: 'BOOKING' },
  extensionPlan: { type: String, enum: ['WEEKLY', 'MONTHLY', null], default: null },
  idempotencyKey: { type: String, unique: true, sparse: true },
  paidAt: { type: Date, default: null },
}, { timestamps: true });

const Payment = mongoose.model('Payment', paymentSchema);
export default Payment;
