import { sendDepositReminders } from '../modules/bookings/deposit.service.js';
import logger from '../utils/logger.js';

/**
 * Daily nudge for security deposits riders chose to pay later: the rider and
 * the admins hear about each one due within a day or already late.
 */
export const depositReminderProcessor = async () => {
  try {
    await sendDepositReminders();
  } catch (error) {
    logger.error(`Deposit reminder job failed: ${error.message}`);
    throw error;
  }
};
