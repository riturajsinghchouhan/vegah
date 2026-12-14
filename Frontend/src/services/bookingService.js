import api from "./api";
import { saveBlob } from "../utils/download";

export const bookingService = {
  async listBookings(params = {}) {
    const response = await api.get('/bookings', { params });
    const rawData = response.data.data;
    const bookingsList = Array.isArray(rawData) ? rawData : (rawData?.bookings || []);
    return bookingsList.map((b) => ({
      ...b,
      id: b._id || b.id || b.bookingId,
      amount: b.totalAmount ?? b.amount ?? 0,
      totalAmount: b.totalAmount ?? b.amount ?? 0,
    }));
  },
  
  // Checked against the user's own token so per-user usage limits are
  // evaluated for the right person. Returns the discount the server would
  // actually grant; it re-validates on POST /bookings anyway.
  async validateCoupon(code, amount) {
    const response = await api.post('/coupons/validate', { code, amount });
    return response.data.data;
  },

  async createBooking(payload) {
    // Transform payload to backend expected format if needed
    // payload from useBooking: { vehicle, vehicleId, startDate, startTime, endDate, endTime, pickupLocation, batteryPackage, rentalType }
    
    // In our backend createBooking expects:
    // { vehicleId, rentalType, startDate, startTime, endDate, endTime, pickupLocation, batteryPackage, couponCode }
    const requestData = {
      vehicleId: payload.vehicleId || payload.vehicle?.id,
      rentalType: payload.rentalType ? payload.rentalType.toUpperCase() : 'HOURLY',
      startDate: payload.startDate,
      startTime: payload.startTime,
      endDate: payload.endDate,
      endTime: payload.endTime,
      pickupLocation: payload.pickupLocation || 'Default Hub',
      batteryPackage: payload.batteryPackage ? payload.batteryPackage.toUpperCase() : 'SINGLE',
      paymentMethod: payload.paymentMethod || 'ONLINE',
      depositPayLater: Boolean(payload.depositPayLater),
      couponCode: payload.couponCode || undefined,
      aadharFile: payload.aadharFile?.dataUrl || payload.aadharFile || undefined,
      licenseFile: payload.licenseFile?.dataUrl || payload.licenseFile || undefined,
      userPhotoFile: payload.userPhotoFile?.dataUrl || payload.userPhotoFile || undefined,
    };

    const response = await api.post('/bookings', requestData);
    
    // The backend returns the created booking in response.data.data
    const booking = response.data.data;
    const bookingAmt = booking.totalAmount ?? booking.amount ?? payload.pricing?.total ?? payload.amount ?? 0;
    return {
      ...booking,
      id: booking._id || booking.id,
      status: booking.status,
      amount: bookingAmt,
      totalAmount: bookingAmt,
      vehicle: payload.vehicle || booking.vehicle,
    };
  },
  
  async initiatePayment(bookingId, method = 'UPI') {
    const response = await api.post(`/payments/${bookingId}/initiate`, { method });
    return response.data.data;
  },
  
  async verifyPayment(verificationData) {
    const response = await api.post(`/payments/verify`, verificationData);
    return response.data.data;
  },

  async payWithWallet(bookingId) {
    const response = await api.post('/payments/pay-with-wallet', { bookingId });
    return response.data.data;
  },

  // Cash is collected at the hub, but the booking still has to leave RESERVED or
  // the server's 15-minute reservation TTL expires it.
  async payWithCash(bookingId) {
    const response = await api.post('/payments/pay-with-cash', { bookingId });
    return response.data.data;
  },

  async updateBookingStatus(bookingId, status) {
    const response = await api.patch(`/bookings/${bookingId}/status`, { status });
    return response.data.data;
  },

  async getBooking(id) {
    const response = await api.get(`/bookings/${id}`);
    const b = response.data.data;
    return {
      ...b,
      id: b._id || b.id || b.bookingId,
      amount: b.totalAmount ?? b.amount ?? 0,
      totalAmount: b.totalAmount ?? b.amount ?? 0,
    };
  },

  // Server-authoritative trip timer. Runs from the admin-confirmed pickup time,
  // not from the originally booked start time.
  async getLiveStatus(bookingId) {
    const response = await api.get(`/bookings/${bookingId}/live`);
    return response.data.data;
  },

  // Step 7: the user tells us the EV is back at the hub. The booking moves to
  // PENDING_RETURN and only the admin can close it from there.
  async requestReturn(bookingId, note) {
    const response = await api.patch(`/bookings/${bookingId}/request-return`, note ? { note } : {});
    return response.data.data;
  },

  async extendBooking(bookingId, extraHours) {
    const response = await api.patch(`/bookings/${bookingId}/extend`, { extraHours });
    return response.data.data;
  },

  // A security deposit the rider chose to pay after pickup. Paid by the
  // booking's own method: online returns a Razorpay order, wallet pays at once.
  async getDepositDue(bookingId) {
    const response = await api.get(`/bookings/${bookingId}/deposit`);
    return response.data.data;
  },

  async payDeposit(bookingId) {
    const response = await api.post(`/bookings/${bookingId}/deposit/pay`);
    return response.data.data;
  },

  async verifyDepositPayment(bookingId, payload) {
    const response = await api.post(`/bookings/${bookingId}/deposit/verify`, payload);
    return response.data.data;
  },

  // Paid extension: the EV's Weekly/Monthly plans, then a Razorpay order for one.
  async getExtensionPlans(bookingId) {
    const response = await api.get(`/bookings/${bookingId}/extension-plans`);
    return response.data.data;
  },

  async createExtensionOrder(bookingId, planId) {
    const response = await api.post(`/bookings/${bookingId}/extension-order`, { planId });
    return response.data.data;
  },

  async verifyExtensionPayment(bookingId, payload) {
    const response = await api.post(`/bookings/${bookingId}/extension-verify`, payload);
    return response.data.data;
  },

  async requestCashExtension(bookingId, planId) {
    const response = await api.post(`/bookings/${bookingId}/extension-cash`, { planId });
    return response.data.data;
  },

  async getPendingExtensionRequest(bookingId) {
    const response = await api.get(`/bookings/${bookingId}/extension-request`);
    return response.data.data;
  },

  // A booking has one invoice for the rental and one for each extension, so the
  // list says which ones exist before any of them is downloaded.
  async listInvoices(bookingId) {
    const response = await api.get(`/bookings/${bookingId}/invoices`);
    return response.data.data || [];
  },

  // `part` is 'BASE' (the rental itself) or 'EXT1', 'EXT2', ...
  async downloadInvoice(bookingId, invoiceName, part = 'BASE') {
    const response = await api.get(`/bookings/${bookingId}/invoice`, {
      params: { part },
      responseType: 'blob',
    });
    saveBlob(response.data, `${invoiceName || `invoice-${bookingId}`}.pdf`);
  },

  // Rider's app answering an admin's LOCATION_REQUESTED socket event with a
  // one-off GPS fix - nothing is tracked continuously.
  async reportLocation(bookingId, { lat, lng, accuracy }) {
    const response = await api.post(`/bookings/${bookingId}/location`, { lat, lng, accuracy });
    return response.data.data;
  },

  async cancelBooking(bookingId, cancellationReason) {
    const response = await api.patch(`/bookings/${bookingId}/status`, {
      status: 'CANCELLED_BY_USER',
      cancellationReason,
    });
    return response.data.data;
  },

  async getNotifications(params = {}) {
    const response = await api.get('/users/notifications', { params });
    return response.data.data;
  },

  async markNotificationsRead(ids) {
    const response = await api.patch('/users/notifications/read', ids ? { ids } : {});
    return response.data.data;
  },
};
