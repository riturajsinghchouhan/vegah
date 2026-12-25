import crypto from 'crypto';
import env from '../../config/env.js';
import razorpay from '../../config/razorpay.js';
import * as zohoPay from '../../integrations/zohoPay/zohoPay.client.js';
import * as paymentGateway from '../settings/paymentGateway.js';
import { BadRequestError } from '../../utils/errors.js';

/**
 * The one place that knows how to open and confirm an online payment.
 *
 * The booking charge, a paid plan extension and a deferred deposit all go
 * through here, so the admin's gateway switch reaches every one of them. Each
 * caller stores `paymentFields` on its Payment row, returns `checkout` to the
 * app, and later hands whatever the checkout reported back to `confirm`.
 */

const { RAZORPAY, ZOHO } = paymentGateway;
const NOT_CONFIGURED = 'Online payments are not configured. Please contact support.';

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;

// Zoho's terminal failure states. Anything else that is not "succeeded" is
// still in flight, and must not be marked failed.
const ZOHO_FAILED = ['failed', 'canceled', 'cancelled', 'blocked', 'expired'];

/**
 * Opens an order on whichever gateway the admin has selected.
 * `orderId` is the gateway's own id, for idempotency keys.
 */
export const createOrder = async ({ amount, receipt, description, notes = {} }) => {
  const gateway = await paymentGateway.getActiveGateway();

  if (gateway === ZOHO) {
    const session = await zohoPay.createPaymentSession({
      amount,
      description: [description, receipt].filter(Boolean).join(' - '),
      metaData: notes,
    });
    const sessionId = session.payments_session_id;
    return {
      gateway,
      orderId: sessionId,
      paymentFields: { gateway, zohoSessionId: sessionId },
      checkout: { gateway, zoho: zohoPay.checkoutConfig(sessionId) },
    };
  }

  if (!razorpay) throw new BadRequestError(NOT_CONFIGURED);
  const order = await razorpay.orders.create({
    amount: Math.round(amount * 100), // paise
    currency: 'INR',
    receipt,
    notes,
  });
  return {
    gateway,
    orderId: order.id,
    paymentFields: { gateway, razorpayOrderId: order.id },
    checkout: { gateway, razorpayOrderId: order.id, razorpayKeyId: env.RAZORPAY_KEY_ID },
  };
};

/** The Payment lookup for whatever order the app is reporting back on. */
export const orderQueryFrom = (body = {}) => {
  if (body.zohoSessionId) return { zohoSessionId: String(body.zohoSessionId) };
  if (body.razorpayOrderId) return { razorpayOrderId: String(body.razorpayOrderId) };
  throw new BadRequestError('Payment reference is missing');
};

const gatewayOf = (payment) => payment.gateway || (payment.zohoSessionId ? ZOHO : RAZORPAY);

/**
 * Checks with the gateway that the payment really went through.
 *
 * Resolves to `{ status: 'SUCCESS', fields }` -- fields to set on the Payment --
 * or `{ status: 'FAILED', message }` when the gateway says it failed, which the
 * caller records. Throws, without anything being marked, when the payment is
 * still in flight or the details do not belong to this order.
 */
export const confirm = async (payment, body = {}) => {
  if (gatewayOf(payment) === ZOHO) {
    if (!body.zohoPaymentId) throw new BadRequestError('Payment reference is missing');

    const remote = await zohoPay.getPayment(body.zohoPaymentId);
    // Someone else's payment id must not settle this order.
    if (remote.payments_session_id !== payment.zohoSessionId || round2(remote.amount) !== round2(payment.amount)) {
      throw new BadRequestError('Payment verification failed: the payment does not match this order');
    }

    const status = String(remote.status || '').toLowerCase();
    if (status === 'succeeded') {
      return {
        status: 'SUCCESS',
        fields: { zohoPaymentId: remote.payment_id, signatureVerified: true },
      };
    }
    if (ZOHO_FAILED.includes(status)) {
      return { status: 'FAILED', message: 'Payment failed. Please try again.' };
    }
    throw new BadRequestError('The payment is still being processed. Please check again in a minute.');
  }

  const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = body;
  if (!env.RAZORPAY_KEY_SECRET) throw new BadRequestError(NOT_CONFIGURED);
  if (!razorpayPaymentId || !razorpaySignature) throw new BadRequestError('Payment reference is missing');

  const expected = crypto
    .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
    .update(`${payment.razorpayOrderId || razorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex');
  if (expected !== razorpaySignature) {
    return { status: 'FAILED', message: 'Payment verification failed: Invalid signature' };
  }
  return {
    status: 'SUCCESS',
    fields: { razorpayPaymentId, razorpaySignature, signatureVerified: true },
  };
};

/** The gateway's id for a settled payment, for receipts, reports and Zoho Books. */
export const gatewayPaymentId = (payment) => payment?.razorpayPaymentId || payment?.zohoPaymentId || null;
