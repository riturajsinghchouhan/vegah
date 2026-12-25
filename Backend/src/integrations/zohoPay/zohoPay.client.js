import axios from 'axios';
import crypto from 'crypto';
import env from '../../config/env.js';
import { ApiError, BadRequestError } from '../../utils/errors.js';

/**
 * The transport layer for Zoho Payments, the checkout gateway. Separate from
 * the Zoho Books client (integrations/zoho) on purpose: Books is accounting
 * sync that may be switched off, this takes the rider's money.
 *
 * It can share the Books self client -- the id and secret fall back to the
 * ZOHO_* ones -- but always uses its own refresh token, since a token only
 * carries the scopes it was minted with and the Books one has no ZohoPay scope.
 *
 * Only the API server calls this, and a token lasts an hour, so the access
 * token is held in memory rather than shared through Redis like the Books one.
 */

// Zoho says 3600s. Refreshing a few minutes early avoids a token expiring mid-flight.
const TOKEN_TTL_MS = 55 * 60 * 1000;

const clientId = () => env.ZOHO_PAY_CLIENT_ID || env.ZOHO_CLIENT_ID;
const clientSecret = () => env.ZOHO_PAY_CLIENT_SECRET || env.ZOHO_CLIENT_SECRET;
const accountsUrl = () => env.ZOHO_PAY_ACCOUNTS_URL || env.ZOHO_ACCOUNTS_URL || 'https://accounts.zoho.in';

let memoryToken = null;
// Zoho throttles refreshes, so callers that arrive mid-refresh share it.
let refreshInFlight = null;

export const isConfigured = () => Boolean(
  env.ZOHO_PAY_ENABLED
  && env.ZOHO_PAY_ACCOUNT_ID
  && env.ZOHO_PAY_API_KEY
  && env.ZOHO_PAY_REFRESH_TOKEN
  && clientId()
  && clientSecret()
);

const assertConfigured = () => {
  if (!isConfigured()) {
    throw new BadRequestError('Zoho Payments is not configured. Please contact support.');
  }
};

const requestNewToken = async () => {
  const { data } = await axios.post(`${accountsUrl()}/oauth/v2/token`, null, {
    params: {
      refresh_token: env.ZOHO_PAY_REFRESH_TOKEN,
      client_id: clientId(),
      client_secret: clientSecret(),
      grant_type: 'refresh_token',
    },
    timeout: 20000,
  });

  // The OAuth endpoint answers 200 even when it refuses, with an `error` key.
  if (!data?.access_token) {
    throw new ApiError(502, `Zoho Payments refused the refresh token: ${data?.error || 'no access_token returned'}`);
  }
  return data.access_token;
};

const getAccessToken = async ({ forceRefresh = false } = {}) => {
  if (!forceRefresh && memoryToken && Date.now() < memoryToken.expiresAt) return memoryToken.value;
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    try {
      const token = await requestNewToken();
      memoryToken = { value: token, expiresAt: Date.now() + TOKEN_TTL_MS };
      return token;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
};

/** Zoho answers HTTP 200 with a non-zero `code` for some refusals. */
const unwrap = (data) => {
  if (data && typeof data.code === 'number' && data.code !== 0) {
    throw new ApiError(422, `Zoho Payments error ${data.code}: ${data.message || 'request rejected'}`);
  }
  return data;
};

const describeAxiosError = (error) => {
  const body = error.response?.data;
  if (body?.message) return `Zoho Payments error ${body.code ?? error.response.status}: ${body.message}`;
  return error.message;
};

/** One API call, with `account_id` attached and an expired token refreshed once. */
const request = async ({ method, path, params = {}, data }) => {
  assertConfigured();

  let token = await getAccessToken();
  let refreshed = false;

  for (;;) {
    try {
      const response = await axios({
        method,
        url: `${env.ZOHO_PAY_API_BASE_URL}${path}`,
        params: { account_id: env.ZOHO_PAY_ACCOUNT_ID, ...params },
        data,
        headers: { Authorization: `Zoho-oauthtoken ${token}` },
        timeout: 30000,
      });
      return unwrap(response.data);
    } catch (error) {
      const status = error.response?.status;
      if (status === 401 && !refreshed) {
        refreshed = true;
        memoryToken = null;
        token = await getAccessToken({ forceRefresh: true });
        continue;
      }
      if (error instanceof ApiError) throw error;
      throw new ApiError(status && status < 500 ? status : 502, describeAxiosError(error));
    }
  }
};

/**
 * A payment session is Zoho's order: it fixes the amount the checkout widget
 * may collect. `metaData` is shown on the Zoho dashboard against the payment,
 * and Zoho takes at most five entries.
 */
export const createPaymentSession = async ({ amount, description, metaData = {} }) => {
  const meta = Object.entries(metaData)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .slice(0, 5)
    .map(([key, value]) => ({ key: String(key).slice(0, 20), value: String(value).slice(0, 500) }));

  const data = await request({
    method: 'post',
    path: '/paymentsessions',
    data: {
      amount: Math.round(Number(amount) * 100) / 100,
      currency: 'INR',
      ...(description ? { description: String(description).slice(0, 500) } : {}),
      ...(meta.length ? { meta_data: meta } : {}),
    },
  });
  if (!data?.payments_session?.payments_session_id) {
    throw new ApiError(502, 'Zoho Payments did not return a payment session');
  }
  return data.payments_session;
};

/** The payment as Zoho holds it -- the only trustworthy word on whether it succeeded. */
export const getPayment = async (paymentId) => {
  const data = await request({ method: 'get', path: `/payments/${encodeURIComponent(paymentId)}` });
  if (!data?.payment) throw new ApiError(502, 'Zoho Payments did not return the payment');
  return data.payment;
};

/** What the browser widget needs. The API key is a publishable one. */
export const checkoutConfig = (sessionId) => ({
  accountId: env.ZOHO_PAY_ACCOUNT_ID,
  apiKey: env.ZOHO_PAY_API_KEY,
  domain: 'IN',
  sessionId,
});

const safeEqualHex = (a, b) => {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

/**
 * Checks a webhook's `X-Zoho-Webhook-Signature`. Zoho signs
 * `<timestamp>.<raw body>` with the webhook's signing key and sends
 * `t=<timestamp>,v=<hex hmac>`; a bare signature over the body alone is
 * accepted too. Nothing is acted on from the body regardless -- the payment is
 * always re-read from the API -- so this only keeps strangers out.
 */
export const verifyWebhookSignature = (rawBody, header) => {
  const key = env.ZOHO_PAY_WEBHOOK_SIGNING_KEY;
  if (!key || !rawBody || !header) return false;

  const parts = Object.fromEntries(
    String(header).split(',').map((part) => {
      const index = part.indexOf('=');
      return index === -1 ? [part.trim(), ''] : [part.slice(0, index).trim(), part.slice(index + 1).trim()];
    }),
  );

  const hmac = (payload) => crypto.createHmac('sha256', key).update(payload).digest('hex');
  const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody);

  if (parts.t && parts.v) return safeEqualHex(hmac(`${parts.t}.${body}`), parts.v);
  return safeEqualHex(hmac(body), String(header).trim());
};
