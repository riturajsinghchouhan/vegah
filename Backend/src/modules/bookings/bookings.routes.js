import express from 'express';
import * as bookingsController from './bookings.controller.js';
import * as bookingsValidation from './bookings.validation.js';
import validate from '../../middleware/validate.js';
import authenticate from '../../middleware/authenticate.js';
import authorize from '../../middleware/authorize.js';

const router = express.Router();

router.use(authenticate); // Both USER and ADMIN can access, logic handled in controller

router.post(
  '/',
  validate(bookingsValidation.createBookingSchema),
  bookingsController.createBooking
);

router.get(
  '/',
  validate(bookingsValidation.listBookingsSchema),
  bookingsController.listBookings
);

router.get(
  '/:id',
  validate(bookingsValidation.idParamSchema),
  bookingsController.getBookingById
);

router.patch(
  '/:id/status',
  validate(bookingsValidation.updateBookingStatusSchema),
  bookingsController.updateBookingStatus
);

// ADMIN edits booking details (schedule, deadline, location, plate, money, notes)
router.patch(
  '/:id',
  authorize('ADMIN', 'SUPER_ADMIN'),
  validate(bookingsValidation.adminUpdateBookingSchema),
  bookingsController.adminUpdateBooking
);

// GET live status of an active booking
router.get(
  '/:id/live',
  validate(bookingsValidation.idParamSchema),
  bookingsController.getLiveStatus
);

// PATCH extend an active booking
router.patch(
  '/:id/extend',
  validate(bookingsValidation.extendBookingSchema),
  bookingsController.extendBooking
);

// Paid plan extension: list the EV's plans, open a Razorpay order, verify it
router.get(
  '/:id/extension-plans',
  validate(bookingsValidation.idParamSchema),
  bookingsController.getExtensionPlans
);

router.post(
  '/:id/extension-order',
  validate(bookingsValidation.extensionOrderSchema),
  bookingsController.createExtensionOrder
);

router.post(
  '/:id/extension-verify',
  validate(bookingsValidation.extensionVerifySchema),
  bookingsController.verifyExtensionPayment
);

// Cash (COD) plan extension: raises a request; an admin has to approve it
// before any time is added to the rental.
router.post(
  '/:id/extension-cash',
  validate(bookingsValidation.extensionOrderSchema),
  bookingsController.requestCashExtension
);

router.get(
  '/:id/extension-request',
  validate(bookingsValidation.idParamSchema),
  bookingsController.getPendingExtensionRequest
);

// Deferred security deposit: the rider pays it by the booking's own method
// (online or wallet); a cash one is recorded by the admin at the hub.
router.get(
  '/:id/deposit',
  validate(bookingsValidation.idParamSchema),
  bookingsController.getDepositDue
);

router.post(
  '/:id/deposit/pay',
  validate(bookingsValidation.idParamSchema),
  bookingsController.payDeposit
);

router.post(
  '/:id/deposit/verify',
  validate(bookingsValidation.depositVerifySchema),
  bookingsController.verifyDepositPayment
);

router.post(
  '/:id/deposit/collect-cash',
  authorize('ADMIN', 'SUPER_ADMIN'),
  validate(bookingsValidation.idParamSchema),
  bookingsController.collectDepositInCash
);

// Every invoice the rider's booking has: the rental, plus one per extension
router.get(
  '/:id/invoices',
  validate(bookingsValidation.idParamSchema),
  bookingsController.listBookingInvoices
);

// Rider downloads one of them. `?part=BASE` (the default) is the rental itself,
// `?part=EXT1` and so on are the extensions.
router.get(
  '/:id/invoice',
  validate(bookingsValidation.invoicePartSchema),
  bookingsController.downloadBookingInvoice
);

// ADMIN decides on cash extension requests
router.get(
  '/extension-requests/all',
  authorize('ADMIN', 'SUPER_ADMIN'),
  bookingsController.listExtensionRequests
);

router.post(
  '/extension-requests/:requestId/approve',
  authorize('ADMIN', 'SUPER_ADMIN'),
  bookingsController.approveCashExtension
);

router.post(
  '/extension-requests/:requestId/reject',
  authorize('ADMIN', 'SUPER_ADMIN'),
  bookingsController.rejectCashExtension
);

// --- Rental handover lifecycle ---

// USER declares the vehicle dropped at the hub -> PENDING_RETURN
router.patch(
  '/:id/request-return',
  validate(bookingsValidation.lifecycleNoteSchema),
  bookingsController.requestReturn
);

// ADMIN confirms physical handover -> ACTIVE (starts the trip timer)
router.patch(
  '/:id/confirm-pickup',
  authorize('ADMIN', 'SUPER_ADMIN'),
  validate(bookingsValidation.confirmPickupSchema),
  bookingsController.confirmPickup
);

// ADMIN verifies the vehicle is back -> COMPLETED
router.patch(
  '/:id/confirm-return',
  authorize('ADMIN', 'SUPER_ADMIN'),
  validate(bookingsValidation.confirmReturnSchema),
  bookingsController.confirmReturn
);

// ADMIN could not verify the return -> back to ACTIVE/OVERDUE
router.patch(
  '/:id/reject-return',
  authorize('ADMIN', 'SUPER_ADMIN'),
  validate(bookingsValidation.lifecycleNoteSchema),
  bookingsController.rejectReturn
);

// --- On-demand live location (admin pulls, rider's app answers) ---

// ADMIN asks the rider's app to report its current GPS position
router.post(
  '/:id/request-location',
  authorize('ADMIN', 'SUPER_ADMIN'),
  validate(bookingsValidation.idParamSchema),
  bookingsController.requestLiveLocation
);

// USER's app responding with its current GPS position
router.post(
  '/:id/location',
  validate(bookingsValidation.reportLocationSchema),
  bookingsController.reportLiveLocation
);

export default router;
