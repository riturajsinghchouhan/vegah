/**
 * Sets the late fee to 0 on every booking that carries one.
 *
 * Only `booking.lateFee` changes. A deposit already refunded net of a late fee
 * is not topped up by this -- that money has to be returned separately -- and
 * future late returns are still charged unless `lateFeePerDay` is set to 0 in
 * Settings -> Pricing.
 *
 *   node src/scripts/clear-late-fees.js          (dry run: lists what would change)
 *   node src/scripts/clear-late-fees.js --yes    (clear them)
 */
import mongoose from 'mongoose';
import env from '../config/env.js';
import Booking from '../models/Booking.js';

const confirmed = process.argv.includes('--yes');

const run = async () => {
  await mongoose.connect(env.MONGODB_URI, { autoIndex: false });
  console.log(`Connected to ${mongoose.connection.host}/${mongoose.connection.name}`);

  const charged = await Booking.find({ lateFee: { $gt: 0 } })
    .select('bookingId status lateFee depositStatus')
    .lean();

  if (!charged.length) {
    console.log('No booking has a late fee. Nothing to do.');
    return;
  }

  charged.forEach((b) => console.log(`${b.bookingId}  ${b.status}  late fee ${b.lateFee}  deposit ${b.depositStatus}`));
  const total = charged.reduce((sum, b) => sum + b.lateFee, 0);
  console.log(`${charged.length} booking(s), Rs ${total} in late fees.`);

  if (!confirmed) {
    console.log('Dry run. Re-run with --yes to set them to 0.');
    return;
  }

  const { modifiedCount } = await Booking.updateMany(
    { _id: { $in: charged.map((b) => b._id) } },
    { $set: { lateFee: 0 } }
  );
  console.log(`Cleared the late fee on ${modifiedCount} booking(s).`);
};

run()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
