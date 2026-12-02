/**
 * Drops the index that allowed only one tax invoice per booking.
 *
 * Invoices are now issued per supply -- the rental when it is paid for, each
 * extension, and a late fee -- so a booking can carry several. The new unique
 * index (booking, documentType, part, payment) is built by the app on start;
 * the old one is not removed automatically, because Mongoose never drops an
 * index on its own. Until it is gone, extension and late-fee invoices are held
 * back (the rental invoice is unaffected).
 *
 * Touches only that index -- no documents are read, written or removed. Run it
 * deliberately, once per database, then restart the server:
 *
 *   node src/scripts/drop-legacy-taxinvoice-index.js          (dry run)
 *   node src/scripts/drop-legacy-taxinvoice-index.js --yes    (drop it)
 */
import mongoose from 'mongoose';
import env from '../config/env.js';
import TaxInvoice, { LEGACY_BOOKING_INDEX } from '../models/TaxInvoice.js';

const confirmed = process.argv.includes('--yes');

const run = async () => {
  await mongoose.connect(env.MONGODB_URI, { autoIndex: false });
  console.log(`Connected to ${mongoose.connection.host}/${mongoose.connection.name}`);

  const exists = await TaxInvoice.collection.indexExists(LEGACY_BOOKING_INDEX).catch(() => false);
  if (!exists) {
    console.log(`Index ${LEGACY_BOOKING_INDEX} is not present. Nothing to do.`);
    return;
  }

  if (!confirmed) {
    console.log(`Index ${LEGACY_BOOKING_INDEX} is present. Re-run with --yes to drop it.`);
    return;
  }

  await TaxInvoice.collection.dropIndex(LEGACY_BOOKING_INDEX);
  console.log(`Dropped ${LEGACY_BOOKING_INDEX}. Restart the server so it builds the new index.`);
};

run()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
