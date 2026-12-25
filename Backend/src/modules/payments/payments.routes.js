import express from 'express';
import * as paymentsController from './payments.controller.js';
import authenticate from '../../middleware/authenticate.js';
import { handleZohoWebhook } from './zohoPay.webhook.js';

const router = express.Router();

// POST /api/payments/zoho/webhook — Zoho Payments calls this; it carries no
// user token, only Zoho's signature, so it sits above the auth below.
router.post('/zoho/webhook', handleZohoWebhook);

// All other payment routes require user authentication
router.use(authenticate);

// POST /api/payments/pay-with-wallet — Pay for booking using wallet balance
router.post('/pay-with-wallet', paymentsController.payWithWallet);

// POST /api/payments/pay-with-cash — Mark a booking as pay-at-pickup (cash)
router.post('/pay-with-cash', paymentsController.payWithCash);

// POST /api/payments/:bookingId/initiate — Create payment order for a booking
router.post('/:bookingId/initiate', paymentsController.initiatePayment);

// POST /api/payments/verify — Verify payment signature and confirm booking
router.post('/verify', paymentsController.verifyPayment);

export default router;
