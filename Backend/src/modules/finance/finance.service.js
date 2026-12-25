import mongoose from 'mongoose';
import Payment from '../../models/Payment.js';
import Booking from '../../models/Booking.js';
import Refund from '../../models/Refund.js';
import Vehicle from '../../models/Vehicle.js';
import Invoice, { INVOICE_STATUSES, INVOICE_PAYMENT_MODES, RENTAL_PLANS } from '../../models/Invoice.js';
import * as settingsService from '../settings/settings.service.js';
import * as zohoHooks from '../../integrations/zoho/zoho.hooks.js';
import { buildBookingInvoices } from '../bookings/bookings.service.js';
import { BadRequestError, NotFoundError } from '../../utils/errors.js';

export const getFinanceSummary = async (query = {}) => {
  const grossPaymentAgg = await Payment.aggregate([
    { $match: { status: { $in: ['SUCCESS', 'COMPLETED'] } } },
    { $group: { _id: null, totalGross: { $sum: '$amount' } } }
  ]);
  const grossRevenue = grossPaymentAgg[0]?.totalGross || 0;

  const refundAgg = await Refund.aggregate([
    { $match: { status: { $in: ['SUCCESS', 'COMPLETED'] } } },
    { $group: { _id: null, totalRefunded: { $sum: '$amount' } } }
  ]);
  const totalRefunded = refundAgg[0]?.totalRefunded || 0;

  const netRevenue = grossRevenue - totalRefunded;
  
  // Dynamic GST from settings
  const pricingSettings = await settingsService.getSettings('pricing');
  const gstRate = Number(pricingSettings.gstRate ?? 18);
  const estimatedTax = netRevenue * (gstRate / 100);

  const recentTransactions = await Payment.find()
    .populate({
      path: 'booking',
      select: 'bookingId user',
      populate: { path: 'user', select: 'name fullName email' }
    })
    .sort({ createdAt: -1 })
    .limit(10);

  return {
    summary: {
      grossRevenue,
      totalRefunded,
      netRevenue,
      estimatedTax,
    },
    recentTransactions,
  };
};

export const getSettlements = async (query = {}) => {
  const { page = 1, limit = 20, status } = query;
  const filter = { status: { $in: ['SUCCESS', 'COMPLETED'] } };

  const skip = (Number(page) - 1) * Number(limit);
  const [payments, total] = await Promise.all([
    Payment.find(filter)
      .populate('booking')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(Number(limit)),
    Payment.countDocuments(filter),
  ]);

  const totalSettled = payments.reduce((acc, p) => acc + (p.amount || 0), 0);

  return {
    settlements: payments.map(p => ({
      id: p._id,
      paymentId: p.razorpayPaymentId || p.zohoPaymentId || p._id,
      amount: p.amount,
      gatewayFee: (p.amount * 0.02).toFixed(2), // 2% gateway fee standard
      netSettlement: (p.amount * 0.98).toFixed(2),
      status: 'Settled',
      date: p.createdAt,
    })),
    totalSettled,
    meta: {
      total,
      page: Number(page),
      limit: Number(limit),
      pages: Math.ceil(total / Number(limit)) || 1,
    },
  };
};

// A booking is invoiced once it has actually become a rental. Anything still
// waiting to start - or cancelled, expired or failed before it did - has nothing
// to bill for.
const BILLABLE_BOOKING_STATUSES = [
  'CONFIRMED',
  'ACTIVE',
  'PENDING_RETURN',
  'OVERDUE',
  'COMPLETED',
];

const BOOKING_INVOICE_FIELDS = 'bookingId user vehicle rentalBase serviceFee platformFee taxAmount securityDeposit '
  + 'totalAmount paymentMethod status createdAt extensions lateFee startDate endDate baseEndDate '
  + 'actualPickupAt actualReturnAt tripEndsAt assignedPlateNumber';

// A system invoice has no row of its own, so it is identified by what it was
// derived from: the payment or booking id for a rental, and that id plus the
// extension's own suffix for an extension. See models/Invoice.js for how a
// deleted one is tracked under this same key.
const systemInvoiceId = (rootId, part) => (part === 'BASE' ? String(rootId) : `${rootId}:${part}`);

/**
 * Turns one booking into the invoices the billing screen lists: the rental, and
 * one for each extension (see buildBookingInvoices). `rootId` is the payment the
 * rental was settled by, when there is one, so an invoice keeps the id it was
 * binned or downloaded under before extensions were billed separately.
 */
const bookingInvoiceRows = (booking, { gstRateNum, rootId, date, paymentMethod, platformFeeDefault, isPaid, extensionPaid }) =>
  buildBookingInvoices(booking, gstRateNum).map((invoice) => ({
    id: systemInvoiceId(rootId, invoice.part),
    invoiceId: invoice.invoiceId,
    part: invoice.part,
    bookingId: booking?.bookingId || null,
    bookingDbId: booking?._id || null,
    customerName: booking?.user?.fullName || booking?.user?.name || 'Customer',
    customerEmail: booking?.user?.email || '',
    customerPhone: booking?.user?.phone || '',
    vehicleName: booking?.vehicle
      ? `${booking.vehicle.brand || ''} ${booking.vehicle.model || booking.vehicle.name || ''}`.trim()
      : 'EV Rental',
    plateNumber: booking?.assignedPlateNumber || booking?.vehicle?.plateNumber || '',
    // The rental is dated by how it was settled; an extension by when it was bought.
    date: invoice.part === 'BASE' ? (date || invoice.date) : invoice.date,
    rentalFrom: invoice.rentalFrom,
    rentalTo: invoice.rentalTo,
    rentalDays: invoice.rentalDays,
    totalAmount: invoice.totalAmount,
    baseAmount: invoice.baseAmount,
    taxAmount: invoice.taxAmount,
    lineItems: invoice.lineItems,
    serviceFee: invoice.serviceFee,
    platformFee: invoice.part === 'BASE' ? (invoice.platformFee || platformFeeDefault || 0) : 0,
    securityDeposit: invoice.securityDeposit || 0,
    gstRate: `${gstRateNum}%`,
    status: invoice.part === 'BASE'
      ? isPaid(invoice)
      : extensionPaid(booking?.extensions?.[invoice.extensionIndex], invoice),
    paymentMethod: invoice.part === 'BASE' ? (paymentMethod || invoice.paymentMethod) : invoice.paymentMethod,
    source: 'SYSTEM',
  }));

// Invoices derived from payments and bookings. They have no row of their own;
// see models/Invoice.js for how deleted ones are tracked.
const buildSystemInvoices = async (pricingSettings) => {
  const gstRateNum = Number(pricingSettings.gstRate ?? 18);
  const platformFeeDefault = Number(pricingSettings.platformFee ?? 20);

  // 1. Fetch successful payments. An EXTENSION payment is not listed in its own
  // right: the extension is already billed as an invoice built off the booking,
  // and listing the payment as well would bill the same money twice.
  const payments = await Payment.find({
    status: { $in: ['SUCCESS', 'COMPLETED'] },
    purpose: { $ne: 'EXTENSION' },
  })
    .populate({
      path: 'booking',
      select: BOOKING_INVOICE_FIELDS,
      populate: [
        { path: 'user', select: 'fullName name email phone' },
        { path: 'vehicle', select: 'name brand model plateNumber' }
      ]
    })
    .sort({ createdAt: -1 });

  const paymentBookingIds = payments.map(p => p.booking?._id?.toString()).filter(Boolean);

  // 2. Every other booking that reached a billable state (e.g. CASH or WALLET
  // rentals that never create a Payment row). A rental still out or past due is
  // billable too - the ride happened, so the invoice has to exist. Bookings that
  // never became a rental (reserved, cancelled, failed payment) are not billed.
  const additionalBookings = await Booking.find({
    _id: { $nin: paymentBookingIds },
    status: { $in: BILLABLE_BOOKING_STATUSES },
    totalAmount: { $gt: 0 }
  })
    .populate('user', 'fullName name email phone')
    .populate('vehicle', 'name brand model plateNumber')
    .sort({ createdAt: -1 });

  // Whether each extension has actually been collected. An online extension is
  // paid the moment it is applied; a cash one is settled at the hub later, so
  // its invoice stays Unpaid until that Payment row succeeds.
  const extensionPaymentIds = [...payments.map(p => p.booking), ...additionalBookings]
    .flatMap((booking) => (booking?.extensions || []).map((ext) => ext?.payment))
    .filter(Boolean);
  const settledExtensionPayments = new Set();
  if (extensionPaymentIds.length) {
    const rows = await Payment.find({
      _id: { $in: extensionPaymentIds },
      status: { $in: ['SUCCESS', 'COMPLETED'] },
    }).select('_id').lean();
    rows.forEach((row) => settledExtensionPayments.add(String(row._id)));
  }

  const extensionPaid = (extension) => {
    if (!extension) return 'Unpaid';
    if (extension.payment) return settledExtensionPayments.has(String(extension.payment)) ? 'Paid' : 'Unpaid';
    // An hourly extension carries no payment of its own; it is collected with
    // the booking, so it is settled once the rental is closed.
    return extension.paymentMode === 'CASH' ? 'Unpaid' : 'Paid';
  };

  const invoicesFromPayments = payments.flatMap((p) => {
    const booking = p.booking;
    if (!booking) {
      // A payment whose booking is gone can still only be reported as itself.
      const totalAmount = p.amount || 0;
      const divisor = 1 + (gstRateNum / 100);
      const taxAmount = +(totalAmount - (totalAmount / divisor)).toFixed(2);
      const baseAmount = +(totalAmount - taxAmount).toFixed(2);
      return [{
        id: String(p._id),
        invoiceId: `INV-${p._id.toString().slice(-6).toUpperCase()}`,
        part: 'BASE',
        bookingId: null,
        bookingDbId: null,
        customerName: 'Customer',
        customerEmail: '',
        customerPhone: '',
        vehicleName: 'EV Rental',
        plateNumber: '',
        date: p.paidAt || p.createdAt,
        rentalFrom: null,
        rentalTo: null,
        rentalDays: 0,
        totalAmount,
        baseAmount,
        taxAmount,
        lineItems: [{ label: 'Rental charges', amount: baseAmount }],
        serviceFee: 0,
        platformFee: platformFeeDefault,
        gstRate: `${gstRateNum}%`,
        status: 'Paid',
        paymentMethod: p.method || 'ONLINE',
        source: 'SYSTEM',
      }];
    }

    return bookingInvoiceRows(booking, {
      gstRateNum,
      rootId: p._id,
      date: p.paidAt || p.createdAt,
      paymentMethod: p.method || booking.paymentMethod || 'ONLINE',
      platformFeeDefault,
      // This payment settled the rental itself, so the rental's own invoice is
      // paid regardless of what is still owed on any extension.
      isPaid: () => 'Paid',
      extensionPaid,
    });
  });

  const invoicesFromBookings = additionalBookings.flatMap((b) => bookingInvoiceRows(b, {
    gstRateNum,
    rootId: b._id,
    date: b.createdAt,
    paymentMethod: b.paymentMethod || 'CASH',
    platformFeeDefault,
    isPaid: () => (b.status === 'COMPLETED' ? 'Paid' : b.status === 'OVERDUE' ? 'Unpaid' : 'Confirmed'),
    extensionPaid,
  }));

  return [...invoicesFromPayments, ...invoicesFromBookings];
};

const toInvoiceView = (doc) => ({
  id: doc._id,
  invoiceId: doc.invoiceId,
  bookingId: doc.bookingId || null,
  customerName: doc.customerName,
  customerEmail: doc.customerEmail || '',
  customerPhone: doc.customerPhone || '',
  vehicleName: doc.vehicleName || '',
  rentalPlan: doc.rentalPlan || null,
  quantity: doc.quantity || null,
  standardRent: doc.standardRent ?? null,
  rentEditedByAdmin: Boolean(doc.rentEditedByAdmin),
  description: doc.description || '',
  date: doc.date,
  totalAmount: doc.totalAmount,
  baseAmount: doc.baseAmount,
  taxAmount: doc.taxAmount,
  serviceFee: doc.serviceFee,
  platformFee: doc.platformFee,
  securityDeposit: doc.securityDeposit || 0,
  gstRate: doc.gstRate,
  status: doc.status,
  paymentMethod: doc.paymentMethod,
  notes: doc.notes || '',
  source: doc.source,
  deletedAt: doc.deletedAt,
});

export const getTaxBilling = async (query = {}) => {
  const pricingSettings = await settingsService.getSettings('pricing');
  const gstRateNum = Number(pricingSettings.gstRate ?? 18);

  const [systemInvoices, storedInvoices] = await Promise.all([
    buildSystemInvoices(pricingSettings),
    Invoice.find({ $or: [{ source: 'SYSTEM' }, { source: 'MANUAL', deletedAt: null }] }).lean(),
  ]);

  // Every SYSTEM row is a deleted (binned or purged) derived invoice.
  const hiddenKeys = new Set(
    storedInvoices.filter((inv) => inv.source === 'SYSTEM').map((inv) => inv.sourceKey)
  );
  const manualInvoices = storedInvoices
    .filter((inv) => inv.source === 'MANUAL')
    .map(toInvoiceView);

  const allInvoices = [
    ...systemInvoices.filter((inv) => !hiddenKeys.has(String(inv.id))),
    ...manualInvoices,
  ].sort((a, b) => new Date(b.date) - new Date(a.date));

  return {
    taxRate: gstRateNum,
    currency: 'INR',
    settings: {
      gstRate: gstRateNum,
      platformFee: Number(pricingSettings.platformFee ?? 20),
      serviceCharge: Number(pricingSettings.serviceCharge || 5),
      cancellationFee: Number(pricingSettings.cancellationFee || 100),
    },
    invoices: allInvoices,
  };
};

/**
 * Most invoices are derived on the fly rather than stored, so a single invoice
 * is looked up by rebuilding the same list the billing screen shows.
 */
export const getInvoiceById = async (id) => {
  const { invoices } = await getTaxBilling();
  const invoice = invoices.find((inv) => String(inv.id) === String(id));
  if (!invoice) throw new NotFoundError('Invoice not found');
  return invoice;
};

// --- Invoice create / delete / bin ---

const toAmount = (value, field) => {
  if (value === undefined || value === null || value === '') return 0;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) throw new BadRequestError(`${field} must be a positive number`);
  return Math.round(num * 100) / 100;
};

// A manual invoice is addressed by its own _id; a system one by the key it was
// derived under, which for an extension carries a `:EXT1` suffix (see
// systemInvoiceId) and so is not an ObjectId on its own.
const assertValidId = (id) => {
  const root = String(id || '').split(':')[0];
  if (!mongoose.Types.ObjectId.isValid(root)) throw new BadRequestError('Invalid invoice id');
};

const isObjectId = (id) => mongoose.Types.ObjectId.isValid(String(id || ''));

const generateManualInvoiceId = () => {
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).replace(/-/g, '');
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `INV-M-${day}-${suffix}`;
};

export const createInvoice = async (body = {}, adminId) => {
  const customerName = String(body.customerName || '').trim();
  if (!customerName) throw new BadRequestError('Customer name is required');

  const rentalPlan = String(body.rentalPlan || '').toUpperCase();
  if (!RENTAL_PLANS.includes(rentalPlan)) throw new BadRequestError('Select the rental plan (Weekly or Monthly)');

  if (!isObjectId(body.vehicleId)) throw new BadRequestError('Select the vehicle');
  const vehicle = await Vehicle.findById(body.vehicleId).select('name pricePerHour pricePerDay securityDeposit');
  if (!vehicle) throw new NotFoundError('Vehicle not found');

  const quantity = Number(body.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 120) {
    throw new BadRequestError(`Number of ${rentalPlan === 'WEEKLY' ? 'weeks' : 'months'} must be a whole number from 1`);
  }

  // The rent the vehicle's plan price gives (pricePerDay is the Weekly price
  // and pricePerHour the Monthly one -- see utils/pricing.js). The admin may
  // bill something else, and the invoice then records that it was edited.
  const unitPrice = rentalPlan === 'WEEKLY' ? vehicle.pricePerDay : vehicle.pricePerHour;
  const standardRent = Math.round((Number(unitPrice) || 0) * quantity * 100) / 100;
  const baseAmount = body.baseAmount === undefined || body.baseAmount === null || body.baseAmount === ''
    ? standardRent
    : toAmount(body.baseAmount, 'Rent amount');
  if (baseAmount <= 0) throw new BadRequestError('Rent amount must be greater than 0');
  const rentEditedByAdmin = baseAmount !== standardRent;

  // Fees the same way a booking is charged them (calculateTotalAmount).
  const pricingSettings = await settingsService.getSettings('pricing');
  const serviceFee = Math.round(baseAmount * Number(pricingSettings.serviceCharge ?? 5) / 100);
  const platformFee = toAmount(pricingSettings.platformFee ?? 20, 'Platform fee');

  const includeDeposit = body.includeDeposit === true || body.includeDeposit === 'true';
  const securityDeposit = includeDeposit ? toAmount(vehicle.securityDeposit, 'Security deposit') : 0;

  let gstRateNum = body.gstRate;
  if (gstRateNum === undefined || gstRateNum === null || gstRateNum === '') {
    gstRateNum = Number(pricingSettings.gstRate ?? 18);
  }
  gstRateNum = toAmount(gstRateNum, 'GST rate');
  if (gstRateNum > 100) throw new BadRequestError('GST rate cannot be more than 100%');

  const taxable = baseAmount + serviceFee + platformFee;
  const taxAmount = Math.round(taxable * gstRateNum) / 100;
  // The deposit is refundable and carries no GST, so it is added after the tax.
  const totalAmount = Math.round((taxable + taxAmount + securityDeposit) * 100) / 100;

  const status = INVOICE_STATUSES.includes(body.status) ? body.status : 'Paid';
  const paymentMethod = INVOICE_PAYMENT_MODES.includes(body.paymentMethod) ? body.paymentMethod : 'CASH';

  let date = new Date();
  if (body.date) {
    const raw = String(body.date).trim();
    date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00+05:30`) : new Date(raw);
    if (Number.isNaN(date.getTime())) throw new BadRequestError('Invalid invoice date');
  }

  // Checked before the invoice exists, so the admin is told to map the Zoho
  // item instead of being left with an invoice that cannot be pushed.
  await zohoHooks.assertManualInvoiceItemsMapped({
    rentalPlan,
    hasRental: true,
    hasDeposit: securityDeposit > 0,
  });

  const invoice = await Invoice.create({
    source: 'MANUAL',
    invoiceId: generateManualInvoiceId(),
    bookingId: String(body.bookingId || '').trim() || null,
    customerName,
    customerEmail: String(body.customerEmail || '').trim(),
    customerPhone: String(body.customerPhone || '').trim(),
    vehicle: vehicle._id,
    vehicleName: vehicle.name,
    rentalPlan,
    quantity,
    standardRent,
    rentEditedByAdmin,
    description: String(body.description || '').trim(),
    date,
    baseAmount,
    serviceFee,
    platformFee,
    securityDeposit,
    taxAmount,
    totalAmount,
    gstRate: `${gstRateNum}%`,
    status,
    paymentMethod,
    notes: String(body.notes || '').trim(),
    createdBy: adminId || null,
  });

  await zohoHooks.onManualInvoiceCreated(invoice);

  return toInvoiceView(invoice);
};

/**
 * Moves an invoice to the bin. `id` is a manual invoice's _id, or the
 * key a system invoice is derived from (the payment or booking id, plus `:EXT1`
 * and so on for an extension - see systemInvoiceId). The payment or booking
 * itself is never modified.
 */
export const deleteInvoice = async (id, adminId) => {
  assertValidId(id);

  const manual = isObjectId(id)
    ? await Invoice.findOne({ _id: id, source: 'MANUAL', deletedAt: null })
    : null;
  if (manual) {
    manual.deletedAt = new Date();
    manual.deletedBy = adminId || null;
    await manual.save();
    return toInvoiceView(manual);
  }

  const pricingSettings = await settingsService.getSettings('pricing');
  const systemInvoices = await buildSystemInvoices(pricingSettings);
  const target = systemInvoices.find((inv) => String(inv.id) === String(id));
  if (!target) throw new NotFoundError('Invoice not found');

  const existing = await Invoice.findOne({ source: 'SYSTEM', sourceKey: String(id) });
  if (existing) throw new BadRequestError('This invoice is already deleted');

  const marker = await Invoice.create({
    source: 'SYSTEM',
    sourceKey: String(id),
    invoiceId: target.invoiceId,
    bookingId: target.bookingId,
    customerName: target.customerName || 'Customer',
    customerEmail: target.customerEmail,
    customerPhone: target.customerPhone,
    vehicleName: target.vehicleName,
    date: target.date || new Date(),
    baseAmount: Math.max(0, Number(target.baseAmount) || 0),
    serviceFee: Math.max(0, Number(target.serviceFee) || 0),
    platformFee: Math.max(0, Number(target.platformFee) || 0),
    taxAmount: Math.max(0, Number(target.taxAmount) || 0),
    totalAmount: Math.max(0, Number(target.totalAmount) || 0),
    gstRate: target.gstRate,
    status: INVOICE_STATUSES.includes(target.status) ? target.status : 'Paid',
    paymentMethod: target.paymentMethod,
    deletedAt: new Date(),
    deletedBy: adminId || null,
  });
  return toInvoiceView(marker);
};

export const listDeletedInvoices = async () => {
  const docs = await Invoice.find({ deletedAt: { $ne: null }, purgedAt: null })
    .sort({ deletedAt: -1 })
    .lean();
  return docs.map(toInvoiceView);
};

// `id` here is the bin row's own _id.
export const restoreInvoice = async (id) => {
  assertValidId(id);
  const doc = await Invoice.findOne({ _id: id, deletedAt: { $ne: null }, purgedAt: null });
  if (!doc) throw new NotFoundError('Invoice not found in bin');

  if (doc.source === 'SYSTEM') {
    // Dropping the marker lets the derived invoice show up again.
    await Invoice.deleteOne({ _id: doc._id });
  } else {
    doc.deletedAt = null;
    doc.deletedBy = null;
    await doc.save();
  }
  return { id: doc._id, invoiceId: doc.invoiceId };
};

export const purgeInvoice = async (id) => {
  assertValidId(id);
  const doc = await Invoice.findOne({ _id: id, deletedAt: { $ne: null }, purgedAt: null });
  if (!doc) throw new NotFoundError('Invoice not found in bin');

  if (doc.source === 'SYSTEM') {
    // Keep the marker so the derived invoice stays hidden for good.
    doc.purgedAt = new Date();
    await doc.save();
  } else {
    await Invoice.deleteOne({ _id: doc._id });
  }
  return { id: doc._id, invoiceId: doc.invoiceId };
};
