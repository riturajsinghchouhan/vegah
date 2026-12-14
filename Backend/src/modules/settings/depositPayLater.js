import { BadRequestError } from '../../utils/errors.js';
import * as settingsService from './settings.service.js';

/**
 * "Pay the security deposit later".
 *
 * Admin > Settings > Booking carries a switch and a number of days. With the
 * switch on, checkout offers the rider a choice: pay everything now, as before,
 * or pay the rental charges now and the deposit within that many days of
 * pickup. With it off, nothing is offered and every booking is paid in full,
 * exactly as it always was.
 *
 * The days are copied onto the booking when it is made, so changing the
 * setting later never moves the deadline of a booking already taken.
 */

export const ENABLED_KEY = 'depositPayLaterEnabled';
export const DAYS_KEY = 'depositPayLaterDays';
export const DEFAULT_DAYS = 3;

export const DISABLED_MESSAGE =
  'Paying the security deposit later is currently unavailable. Please pay the full amount.';

/** Settings store booleans as whatever the admin form sent, so "true" counts. */
const isTrue = (value) => value === true || value === 'true';

export const toDays = (value) => {
  const days = Math.floor(Number(value));
  return Number.isFinite(days) && days >= 0 ? days : DEFAULT_DAYS;
};

export const getDepositPayLater = async () => {
  const values = await settingsService.getSettingValues([ENABLED_KEY, DAYS_KEY]);
  // Absent means off: the option is new, and an install that never opened the
  // settings screen must keep charging the full amount.
  return { enabled: isTrue(values[ENABLED_KEY]), days: toDays(values[DAYS_KEY]) };
};

export const assertDepositPayLaterEnabled = async () => {
  const setting = await getDepositPayLater();
  if (!setting.enabled) throw new BadRequestError(DISABLED_MESSAGE);
  return setting;
};
