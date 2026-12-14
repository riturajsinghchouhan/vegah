/**
 * Pure helpers for a security deposit the rider chose to pay later.
 *
 * Kept free of imports so the payments, ledger and Zoho modules can all use
 * them without pulling in the booking service (and its import cycle).
 */

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;

/** The rider opted to pay the deposit later and has not paid it yet. */
export const isDepositOutstanding = (booking) =>
  Boolean(booking?.depositPayLater) && !booking?.depositPaidAt;

/**
 * What the first booking payment collects. The full total, unless the rider
 * deferred the deposit, in which case the deposit is left out and paid on its
 * own later. `totalAmount` itself always includes the deposit.
 */
export const bookingChargeAmount = (booking) => {
  const total = round2(booking?.totalAmount);
  if (!booking?.depositPayLater) return total;
  return round2(Math.max(0, total - (Number(booking.securityDeposit) || 0)));
};
