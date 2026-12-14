import * as bookingsService from './bookings.service.js';
import * as depositService from './deposit.service.js';
import { sendSuccess } from '../../utils/response.js';
import { ForbiddenError } from '../../utils/errors.js';
import { streamInvoicePdf } from '../../services/invoicePdf.service.js';

export const createBooking = async (req, res, next) => {
  try {
    const booking = await bookingsService.reserveVehicle(req.user.id, req.body);
    
    // NB: NEW_BOOKING is emitted by reserveVehicle(), which has the vehicle and
    // user populated and strips kycDocuments. Emitting again here fired the event
    // twice on every booking, so the admin screen alerted and played its sound
    // twice for one booking -- once with the raw KYC payload attached.

    sendSuccess(res, 201, 'Vehicle reserved successfully. Please complete KYC and payment.', booking);
  } catch (error) {
    next(error);
  }
};

export const updateBookingStatus = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status, notes, cancellationReason } = req.body;
    
    // Ensure regular users can only cancel their own bookings
    if (req.user.role === 'USER') {
      const existing = await bookingsService.getBookingById(id);
      if (existing.user._id.toString() !== req.user.id) {
        throw new ForbiddenError('Not allowed');
      }
      if (status !== 'CANCELLED_BY_USER' && status !== 'PENDING_VERIFICATION') {
        throw new ForbiddenError('Users can only cancel or submit KYC');
      }
    }

    const options = { notes, cancellationReason };
    if (status === 'CANCELLED_BY_USER') options.cancelledBy = 'USER';
    if (status === 'CANCELLED_BY_ADMIN') options.cancelledBy = 'ADMIN';

    const booking = await bookingsService.handleStatusTransition(id, status, options);
    sendSuccess(res, 200, `Booking status updated to ${status}`, booking);
  } catch (error) {
    next(error);
  }
};

export const listBookings = async (req, res, next) => {
  try {
    // If regular user, force their own userId in the query
    if (req.user.role === 'USER') {
      req.query.userId = req.user.id;
    }

    const result = await bookingsService.listBookings(req.query);
    sendSuccess(res, 200, 'Bookings fetched successfully', result.bookings, result.meta);
  } catch (error) {
    next(error);
  }
};

export const getBookingById = async (req, res, next) => {
  try {
    const booking = await bookingsService.getBookingById(req.params.id);
    
    if (req.user.role === 'USER' && booking.user._id.toString() !== req.user.id) {
      throw new ForbiddenError('Not allowed to view this booking');
    }

    sendSuccess(res, 200, 'Booking fetched successfully', booking);
  } catch (error) {
    next(error);
  }
};

export const getLiveStatus = async (req, res, next) => {
  try {
    const userId = req.user.role === 'USER' ? req.user.id : null;
    const data = await bookingsService.getLiveBookingStatus(req.params.id, userId);
    sendSuccess(res, 200, 'Live booking status fetched', data);
  } catch (error) {
    next(error);
  }
};

export const extendBooking = async (req, res, next) => {
  try {
    const { extraHours } = req.body;
    const result = await bookingsService.extendBooking(req.params.id, req.user.id, extraHours);
    sendSuccess(res, 200, `Booking extended by ${extraHours} hours`, result);
  } catch (error) {
    next(error);
  }
};

export const adminUpdateBooking = async (req, res, next) => {
  try {
    const booking = await bookingsService.adminUpdateBooking(req.params.id, req.user.id, req.body);
    sendSuccess(res, 200, 'Booking updated successfully', booking);
  } catch (error) {
    next(error);
  }
};

export const getExtensionPlans = async (req, res, next) => {
  try {
    const plans = await bookingsService.getExtensionPlans(req.params.id, req.user.id);
    sendSuccess(res, 200, 'Extension plans fetched', plans);
  } catch (error) {
    next(error);
  }
};

export const createExtensionOrder = async (req, res, next) => {
  try {
    const result = await bookingsService.createExtensionOrder(req.params.id, req.user.id, req.body.planId);
    sendSuccess(res, 200, 'Extension payment initiated', result);
  } catch (error) {
    next(error);
  }
};

export const verifyExtensionPayment = async (req, res, next) => {
  try {
    const result = await bookingsService.verifyExtensionPayment(req.params.id, req.user.id, req.body);
    sendSuccess(res, 200, 'Payment verified and rental extended', result);
  } catch (error) {
    next(error);
  }
};

export const requestCashExtension = async (req, res, next) => {
  try {
    const result = await bookingsService.requestCashExtension(
      req.params.id,
      req.user.id,
      req.body.planId
    );
    sendSuccess(res, 201, 'Extension requested - waiting for admin approval', result);
  } catch (error) {
    next(error);
  }
};

// The rental's own invoice, plus one for every extension. Each is downloaded
// separately, so the rider's list has to name them.
export const listBookingInvoices = async (req, res, next) => {
  try {
    const invoices = await bookingsService.getBookingInvoices(req.params.id, req.user.id);
    sendSuccess(res, 200, 'Invoices fetched successfully', invoices);
  } catch (error) {
    next(error);
  }
};

export const downloadBookingInvoice = async (req, res, next) => {
  try {
    // No `part` means the original rental, which is what an older app build and
    // every non-extended booking asks for.
    const invoice = await bookingsService.getBookingInvoice(
      req.params.id,
      req.user.id,
      req.query.part || req.params.part,
    );
    streamInvoicePdf(invoice, res);
  } catch (error) {
    next(error);
  }
};

export const getPendingExtensionRequest = async (req, res, next) => {
  try {
    const request = await bookingsService.getPendingExtensionRequest(req.params.id, req.user.id);
    sendSuccess(res, 200, 'Pending extension request fetched', request);
  } catch (error) {
    next(error);
  }
};

export const listExtensionRequests = async (req, res, next) => {
  try {
    const requests = await bookingsService.listExtensionRequests({ status: req.query.status });
    sendSuccess(res, 200, 'Extension requests fetched', requests);
  } catch (error) {
    next(error);
  }
};

export const approveCashExtension = async (req, res, next) => {
  try {
    const result = await bookingsService.approveCashExtension(req.params.requestId, req.user.id);
    sendSuccess(res, 200, 'Extension approved and rental extended', result);
  } catch (error) {
    next(error);
  }
};

export const rejectCashExtension = async (req, res, next) => {
  try {
    const request = await bookingsService.rejectCashExtension(
      req.params.requestId,
      req.user.id,
      req.body.reason
    );
    sendSuccess(res, 200, 'Extension request rejected', request);
  } catch (error) {
    next(error);
  }
};

/**
 * ADMIN — step 4: confirm the customer has physically collected the vehicle.
 * This is what starts the trip timer.
 */
export const confirmPickup = async (req, res, next) => {
  try {
    const booking = await bookingsService.confirmPickup(req.params.id, req.user.id, {
      note: req.body?.note,
      assignedPlateNumber: req.body?.assignedPlateNumber,
    });
    sendSuccess(res, 200, 'Pickup confirmed. Trip started.', booking);
  } catch (error) {
    next(error);
  }
};

/**
 * USER — step 7: declare the vehicle has been dropped at the hub. Parks the
 * booking in PENDING_RETURN awaiting admin verification.
 */
export const requestReturn = async (req, res, next) => {
  try {
    const booking = await bookingsService.requestReturn(req.params.id, req.user.id, {
      note: req.body?.note,
    });
    sendSuccess(res, 200, 'Return submitted. Awaiting hub verification.', booking);
  } catch (error) {
    next(error);
  }
};

/**
 * ADMIN — step 9: verify the vehicle is back and close the rental.
 */
export const confirmReturn = async (req, res, next) => {
  try {
    const booking = await bookingsService.confirmReturn(req.params.id, req.user.id, {
      note: req.body?.note,
      depositStatus: req.body?.depositStatus,
    });
    sendSuccess(res, 200, 'Return verified. Rental completed.', booking);
  } catch (error) {
    next(error);
  }
};

/**
 * ADMIN — the claimed return could not be verified; send the trip back to running.
 */
export const rejectReturn = async (req, res, next) => {
  try {
    const booking = await bookingsService.rejectReturn(req.params.id, req.user.id, {
      note: req.body?.note,
    });
    sendSuccess(res, 200, 'Return rejected. Trip resumed.', booking);
  } catch (error) {
    next(error);
  }
};

/**
 * ADMIN — ask the rider's app, right now, to report its GPS position.
 */
export const requestLiveLocation = async (req, res, next) => {
  try {
    const result = await bookingsService.requestLiveLocation(req.params.id);
    sendSuccess(res, 200, 'Location requested from rider.', result);
  } catch (error) {
    next(error);
  }
};

/**
 * USER — the rider's app responding to a LOCATION_REQUESTED event.
 */
export const reportLiveLocation = async (req, res, next) => {
  try {
    const { lat, lng, accuracy } = req.body;
    const result = await bookingsService.reportLiveLocation(req.params.id, req.user.id, { lat, lng, accuracy });
    sendSuccess(res, 200, 'Location updated.', result);
  } catch (error) {
    next(error);
  }
};

// --- Deferred security deposit ---

/** USER — what is owed on a deposit they chose to pay later, and how. */
export const getDepositDue = async (req, res, next) => {
  try {
    const due = await depositService.getDepositDue(req.params.id, req.user.id);
    sendSuccess(res, 200, 'Deposit fetched', due);
  } catch (error) {
    next(error);
  }
};

/** USER — pay it: a Razorpay order for online, or straight from the wallet. */
export const payDeposit = async (req, res, next) => {
  try {
    const result = await depositService.payDeposit(req.params.id, req.user.id);
    sendSuccess(res, 200, result.paid ? 'Security deposit paid' : 'Deposit payment order created', result);
  } catch (error) {
    next(error);
  }
};

export const verifyDepositPayment = async (req, res, next) => {
  try {
    const booking = await depositService.verifyDepositPayment(req.params.id, req.user.id, req.body);
    sendSuccess(res, 200, 'Security deposit paid', booking);
  } catch (error) {
    next(error);
  }
};

/** ADMIN — the deposit was handed over in cash at the hub. */
export const collectDepositInCash = async (req, res, next) => {
  try {
    const booking = await depositService.collectDepositInCash(req.params.id, req.user.id);
    sendSuccess(res, 200, 'Security deposit collected', booking);
  } catch (error) {
    next(error);
  }
};
