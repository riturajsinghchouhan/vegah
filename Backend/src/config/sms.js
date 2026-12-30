import axios from 'axios';
import env from './env.js';
import logger from '../utils/logger.js';
import { ApiError } from '../utils/errors.js';

const SMS_INDIA_HUB_DEFAULT_URL = 'https://cloud.smsindiahub.in';
const SMS_TIMEOUT_MS = 20000;

/**
 * Sends SMS via SMS Hub India API
 * @param {string} phone - Mobile number
 * @param {string} otp - OTP code
 */
const sendSmsViaSmsHub = async (phone, otp) => {
  // 91 + last 10 digits, so 10-digit numbers that start with 91 stay correct
  const msisdn = `91${String(phone || '').replace(/\D/g, '').slice(-10)}`;

  // SMS_INDIA_HUB_URL points to the Cloudflare Worker relay when the server cannot reach SMS India Hub
  const baseUrl = String(env.SMS_INDIA_HUB_URL || '').trim() || SMS_INDIA_HUB_DEFAULT_URL;
  const url = new URL('/vendorsms/pushsms.aspx', baseUrl);
  url.searchParams.append('APIKey', env.SMSHUB_API_KEY || '');
  url.searchParams.append('sid', env.SMSHUB_SENDER_ID || 'BGADPL');
  url.searchParams.append('msisdn', msisdn);
  url.searchParams.append('fl', '0');
  url.searchParams.append('gwid', '2');

  // Approved DLT template message format for Vegah (exact match from DLT portal)
  const message = `Welcome to Vegah powered by Appzeto. Your OTP for registration ${otp}. This OTP is valid for 10 minutes. Please do not share it with anyone.BGADPL`;
  url.searchParams.append('msg', message);

  if (env.SMSHUB_TEMPLATE_ID) {
    url.searchParams.append('templateid', env.SMSHUB_TEMPLATE_ID);
  }
  if (env.SMSHUB_ENTITY_ID) {
    url.searchParams.append('EntityID', env.SMSHUB_ENTITY_ID);
  }

  // Never log the URL, the raw response or the axios error: they can hold the API key and OTP.
  const maskedPhone = `******${msisdn.slice(-4)}`;
  logger.info(`[SMS] Sending OTP to ${maskedPhone} via SMS Hub India...`);

  let response;
  try {
    // No automatic retry: after a timeout the customer could receive two messages.
    response = await axios.get(url.toString(), {
      timeout: SMS_TIMEOUT_MS,
      validateStatus: () => true,
    });
  } catch (error) {
    throw new Error(`SMS request failed for ${maskedPhone}: ${error.code || 'network error'}`);
  }

  // SMS India Hub answers HTTP 200 even when it refuses the SMS; only ErrorCode 000 is accepted.
  const errorCode = response.data?.ErrorCode;
  if (response.status < 200 || response.status >= 300 || errorCode !== '000') {
    throw new Error(`SMS not accepted for ${maskedPhone}: HTTP ${response.status}, code ${errorCode || 'none'}`);
  }

  logger.info(`[SMS] Accepted for ${maskedPhone} by SMS Hub India`);
  return { success: true };
};

/**
 * Sends SMS via MSG91 API
 * @param {string} phone - Mobile number
 * @param {string} otp - OTP code
 */
const sendSmsViaMsg91 = async (phone, otp) => {
  if (!env.MSG91_AUTH_KEY || !env.MSG91_TEMPLATE_ID) {
    throw new Error('MSG91 credentials not configured');
  }

  const response = await axios.post(
    'https://control.msg91.com/api/v5/otp',
    {
      template_id: env.MSG91_TEMPLATE_ID,
      mobile: phone,
      otp: otp,
    },
    {
      headers: {
        authkey: env.MSG91_AUTH_KEY,
        'Content-Type': 'application/json',
      },
    }
  );

  return { success: true, data: response.data };
};

/**
 * Primary OTP dispatcher based on SMS_PROVIDER setting
 * @param {string} mobile - Mobile number
 * @param {string} otp - OTP code
 */
export const sendOTP = async (mobile, otp) => {
  if (env.USE_DEFAULT_OTP) {
    logger.info(`[DEV] Default OTP active for ${mobile}: ${otp}`);
    return { success: true, message: 'OTP sent (Dev mode)' };
  }

  try {
    const provider = env.SMS_PROVIDER || 'smshub';
    if (provider === 'smshub') {
      return await sendSmsViaSmsHub(mobile, otp);
    } else if (provider === 'msg91') {
      return await sendSmsViaMsg91(mobile, otp);
    } else {
      throw new Error(`Unsupported SMS Provider: ${provider}`);
    }
  } catch (error) {
    logger.error(`SMS Provider Error: ${error.message}`);
    throw new ApiError(502, 'We could not send the OTP. Please try again.');
  }
};

const smsService = {
  sendOTP,
  sendSmsViaSmsHub,
  sendSmsViaMsg91,
};

export default smsService;
