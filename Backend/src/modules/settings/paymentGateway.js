import env from '../../config/env.js';
import logger from '../../utils/logger.js';
import * as zohoPay from '../../integrations/zohoPay/zohoPay.client.js';
import * as settingsService from './settings.service.js';

/**
 * Which gateway takes online payments.
 *
 * Admin > Settings > Payments carries a single `paymentGateway` key, RAZORPAY
 * or ZOHO. It only decides where a *new* order is opened: a payment already
 * started is always finished on the gateway it was opened on (Payment.gateway),
 * so flipping the switch mid-checkout strands nobody.
 */

export const KEY = 'paymentGateway';
export const RAZORPAY = 'RAZORPAY';
export const ZOHO = 'ZOHO';
export const GATEWAYS = [RAZORPAY, ZOHO];

/** Whether the credentials for a gateway are present in .env. */
export const availability = () => ({
  [RAZORPAY]: Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET),
  [ZOHO]: zohoPay.isConfigured(),
});

export const normalise = (value) => {
  const upper = String(value || '').toUpperCase();
  return GATEWAYS.includes(upper) ? upper : null;
};

export const getActiveGateway = async () => {
  const values = await settingsService.getSettingValues([KEY]);
  // Absent means Razorpay: it predates this switch, and an install that never
  // opened the settings screen must keep working the way it did.
  const chosen = normalise(values[KEY]) || RAZORPAY;

  if (chosen === ZOHO && !zohoPay.isConfigured()) {
    logger.warn('Zoho Payments is selected but its ZOHO_PAY_* credentials are missing; falling back to Razorpay');
    return RAZORPAY;
  }
  return chosen;
};
