import Payment from '../../models/Payment.js';
import Booking from '../../models/Booking.js';
import logger from '../../utils/logger.js';
import * as zohoPay from '../../integrations/zohoPay/zohoPay.client.js';
import * as paymentsService from './payments.service.js';
import * as bookingsService from '../bookings/bookings.service.js';
import * as depositService from '../bookings/deposit.service.js';

/**
 * Zoho Payments webhook: the safety net for a rider who paid and then closed
 * the app before it could report back. It settles the payment exactly as the
 * app's own verify call would, through the same functions.
 *
 * Nothing in the body is trusted beyond the payment id: the payment itself is
 * re-read from Zoho, and its session decides which local Payment it settles.
 */

const paymentIdFrom = (body = {}) => body.event_object?.payment?.payment_id
  || body.data?.payment?.payment_id
  || body.payment?.payment_id
  || body.payment_id
  || null;

const settle = async (local, remote) => {
  const booking = await Booking.findById(local.booking).select('user');
  if (!booking) return;

  const bookingId = String(local.booking);
  const userId = String(booking.user);
  const checkout = { zohoSessionId: local.zohoSessionId, zohoPaymentId: remote.payment_id };

  if (local.purpose === 'EXTENSION') {
    await bookingsService.verifyExtensionPayment(bookingId, userId, checkout);
  } else if (local.purpose === 'DEPOSIT') {
    await depositService.verifyDepositPayment(bookingId, userId, checkout);
  } else {
    await paymentsService.verifyPayment({ bookingId, userId, method: 'ONLINE', ...checkout });
  }
};

export const handleZohoWebhook = async (req, res) => {
  if (!zohoPay.verifyWebhookSignature(req.rawBody, req.get('x-zoho-webhook-signature'))) {
    logger.warn('Zoho Payments webhook rejected: bad or missing signature');
    return res.status(401).json({ success: false });
  }

  const paymentId = paymentIdFrom(req.body);
  if (!paymentId) return res.status(200).json({ received: true });

  try {
    const remote = await zohoPay.getPayment(paymentId);
    const local = remote.payments_session_id
      ? await Payment.findOne({ zohoSessionId: remote.payments_session_id })
      : null;

    if (local && local.status !== 'SUCCESS') await settle(local, remote);
    return res.status(200).json({ received: true });
  } catch (error) {
    // A refusal (already applied, still pending, booking moved on) will not get
    // better on a retry, so it is acknowledged. Anything else -- Zoho or the
    // database being unreachable -- asks Zoho to send it again.
    const status = error.statusCode || 500;
    logger.warn(`Zoho Payments webhook for ${paymentId} not settled: ${error.message}`);
    return res.status(status >= 500 ? 500 : 200).json({ received: status < 500 });
  }
};
