/**
 * Marks cash that was collected before cash settlement existed as collected.
 *
 * Cash payment rows are written PENDING and only turned SUCCESS when the money
 * changes hands: the rental at pickup, cash extensions at the return (see
 * settleCashPayments in bookings.service.js). Bookings picked up or returned
 * before that code shipped never had their rows settled, so the Zoho push --
 * which only applies SUCCESS payments -- left their invoices showing as due in
 * Zoho while the app shows them paid.
 *
 * Settles, with the date the money was actually taken:
 * - the rental row of every CASH booking already picked up, if none is settled
 *   yet. Only the newest unsettled CASH row: an abandoned online attempt for
 *   the same money must not be booked to cash, and settling two rows would
 *   pay the invoice twice.
 * - the cash extension rows of every returned booking, but only those the
 *   booking's extensions point to, so a stray retry row is not counted.
 *
 * Touches Payment rows only. Run it deliberately, then press "Push all" under
 * Accounting -> Zoho Books so the payments are applied to their invoices:
 *
 *   node src/scripts/settle-legacy-cash-payments.js          (dry run)
 *   node src/scripts/settle-legacy-cash-payments.js --yes    (settle them)
 */
import mongoose from 'mongoose';
import env from '../config/env.js';
import Booking from '../models/Booking.js';
import Payment from '../models/Payment.js';

const confirmed = process.argv.includes('--yes');
const UNSETTLED = { $in: ['INITIATED', 'PENDING'] };
const PICKED_UP = ['ACTIVE', 'PENDING_RETURN', 'OVERDUE', 'COMPLETED'];

const settle = async (row, at, label) => {
  console.log(`  ${label}: payment ${row._id} ₹${row.amount} ${row.status} -> SUCCESS (${at.toISOString()})`);
  if (!confirmed) return;
  row.status = 'SUCCESS';
  row.method = 'CASH';
  row.paidAt = at;
  await row.save();
};

const run = async () => {
  await mongoose.connect(env.MONGODB_URI, { autoIndex: false });
  console.log(`Connected to ${mongoose.connection.host}/${mongoose.connection.name}`);

  const bookings = await Booking.find({
    paymentMethod: 'CASH',
    status: { $in: PICKED_UP },
    actualPickupAt: { $ne: null },
  }).select('bookingId status actualPickupAt actualReturnAt extensions');

  let count = 0;
  for (const booking of bookings) {
    const pending = [];

    const rentalSettled = await Payment.exists({
      booking: booking._id, purpose: { $ne: 'EXTENSION' }, status: 'SUCCESS',
    });
    if (!rentalSettled) {
      const row = await Payment.findOne({
        booking: booking._id, purpose: { $ne: 'EXTENSION' }, method: 'CASH', status: UNSETTLED,
      }).sort({ createdAt: -1 });
      if (row) pending.push([row, booking.actualPickupAt, 'rental']);
    }

    if (booking.status === 'COMPLETED' && booking.actualReturnAt) {
      const extensionPayments = (booking.extensions || [])
        .filter((ext) => ext.paymentMode === 'CASH' && ext.payment)
        .map((ext) => ext.payment);
      const rows = await Payment.find({
        _id: { $in: extensionPayments }, method: 'CASH', status: UNSETTLED,
      });
      rows.forEach((row) => pending.push([row, booking.actualReturnAt, 'extension']));
    }

    if (!pending.length) continue;
    console.log(`${booking.bookingId} (${booking.status})`);
    for (const [row, at, label] of pending) {
      await settle(row, at, label);
      count += 1;
    }
  }

  if (!count) {
    console.log('Nothing to settle.');
  } else if (confirmed) {
    console.log(`Settled ${count} payment(s). Now press "Push all" under Accounting -> Zoho Books.`);
  } else {
    console.log(`${count} payment(s) would be settled. Re-run with --yes to settle them.`);
  }
};

run()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
