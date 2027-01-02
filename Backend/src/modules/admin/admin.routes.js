import express from 'express';
import adminAuthRoutes from './adminAuth.routes.js';
import authenticate from '../../middleware/authenticate.js';
import authorize from '../../middleware/authorize.js';
import { sendSuccess } from '../../utils/response.js';
import * as adminController from './admin.controller.js';
import * as dashboardService from './dashboard.service.js';
import * as swapsService from './swaps.service.js';
import * as subAdminsService from './subAdmins.service.js';
import subAdminsRoutes from './subAdmins.routes.js';

const router = express.Router();

// Mount Admin Auth Routes
router.use('/auth', adminAuthRoutes);

// Protect all following admin routes
router.use(authenticate, authorize('ADMIN', 'SUPER_ADMIN'));

// Fleet timeline route
router.get('/fleet-timeline', adminController.getFleetTimeline);

// Dashboard Stats — Total counts + Today's revenue
router.get('/dashboard/stats', async (req, res, next) => {
  try {
    const stats = await dashboardService.getDashboardStats();
    sendSuccess(res, 200, 'Dashboard stats fetched successfully', stats);
  } catch (error) {
    next(error);
  }
});

// Dashboard Charts — Revenue & booking time-series
router.get('/dashboard/charts', async (req, res, next) => {
  try {
    const charts = await dashboardService.getChartData(req.query);
    sendSuccess(res, 200, 'Chart data fetched successfully', charts);
  } catch (error) {
    next(error);
  }
});

// Reports Analytics
router.get('/reports/analytics', adminController.getReportsAnalytics);

// Battery swap monitor — totals, a daily/weekly/monthly series, per-rider
// counts and the swap list, over a date range
router.get('/swaps', async (req, res, next) => {
  try {
    const activity = await swapsService.getSwapActivity(req.query);
    sendSuccess(res, 200, 'Swap activity fetched successfully', activity);
  } catch (error) {
    next(error);
  }
});

// The same swaps as an .xlsx -- date, time, rider, booking and the battery
// pack / BMS ids -- for the filters the monitor has on screen
router.get('/swaps/export', async (req, res, next) => {
  try {
    const { filename, buffer } = await swapsService.buildSwapExportExcel(req.query);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.status(200).send(buffer);
  } catch (error) {
    next(error);
  }
});

// Every swap on one booking, for the booking detail view
router.get('/swaps/booking/:bookingId', async (req, res, next) => {
  try {
    const swaps = await swapsService.getBookingSwaps(req.params.bookingId);
    sendSuccess(res, 200, 'Booking swaps fetched successfully', swaps);
  } catch (error) {
    next(error);
  }
});

// Example Admin Profile
router.get('/profile', async (req, res, next) => {
  try {
    sendSuccess(res, 200, 'Admin profile fetched', await subAdminsService.getOwnProfile(req.user));
  } catch (error) {
    next(error);
  }
});

// Sub admins: accounts limited to the sections they are given. A sub admin
// cannot reach these (see access/adminSections.js), or they could widen their
// own access.
router.use('/sub-admins', subAdminsRoutes);

export default router;
