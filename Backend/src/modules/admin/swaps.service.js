import mongoose from 'mongoose';
import BatterySwapLog from '../../models/BatterySwapLog.js';
import Booking from '../../models/Booking.js';
import User from '../../models/User.js';
import ChargingStation from '../../models/ChargingStation.js';
import { BadRequestError } from '../../utils/errors.js';

/**
 * Battery swap monitoring for the admin console.
 *
 * Counts come from BatterySwapLog -- one row per swap a rider started through
 * our app -- because Electica's own swap feed carries no user, so it cannot say
 * who swapped. Days, weeks and months are cut in India time: an admin asking
 * for "today" means the Indian day, not the UTC one that ends at 5:30 am.
 */

const TIMEZONE = 'Asia/Kolkata';
const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const PERIODS = {
  daily: { unit: 'day', format: '%Y-%m-%d' },
  weekly: { unit: 'week', format: '%Y-%m-%d' },
  monthly: { unit: 'month', format: '%Y-%m' },
};

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Midnight IST at the start (or the last millisecond at the end) of a YYYY-MM-DD day. */
const istDayStart = (date) => new Date(`${date}T00:00:00.000+05:30`);
const istDayEnd = (date) => new Date(`${date}T23:59:59.999+05:30`);

/** The IST calendar date of an instant, as YYYY-MM-DD. */
const istDate = (instant) => new Date(new Date(instant).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

/**
 * Every bucket key between two IST dates, so a day or week with no swaps shows
 * as zero on the chart instead of disappearing from it. Matches the keys the
 * aggregation produces: the day, the Monday a week starts on, or the month.
 */
const bucketKeys = (from, to, period) => {
  const keys = [];
  const cursor = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T00:00:00.000Z`);

  if (period === 'monthly') {
    cursor.setUTCDate(1);
    while (cursor <= end) {
      keys.push(cursor.toISOString().slice(0, 7));
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
    return keys;
  }

  if (period === 'weekly') {
    // Back to Monday. getUTCDay() is 0 for Sunday.
    cursor.setTime(cursor.getTime() - ((cursor.getUTCDay() + 6) % 7) * DAY_MS);
  }
  const step = period === 'weekly' ? 7 * DAY_MS : DAY_MS;
  while (cursor <= end) {
    keys.push(cursor.toISOString().slice(0, 10));
    cursor.setTime(cursor.getTime() + step);
  }
  return keys;
};

/** The default window for each grouping when no dates are picked. */
const defaultRange = (period) => {
  const today = istDate(Date.now());
  const back = { daily: 13, weekly: 7 * 12 - 1, monthly: 365 - 1 }[period];
  return { from: istDate(istDayStart(today).getTime() - back * DAY_MS), to: today };
};

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const toObjectId = (value, name) => {
  if (!mongoose.Types.ObjectId.isValid(value)) throw new BadRequestError(`Invalid ${name}`);
  return new mongoose.Types.ObjectId(value);
};

/**
 * The rows a free-text search can mean: a rider's name or phone, or a booking
 * id such as EVR-42427. Resolved to ids first, since the log holds only refs.
 */
const searchFilter = async (search) => {
  const pattern = new RegExp(escapeRegex(search.trim()), 'i');
  const [users, bookings] = await Promise.all([
    User.find({ $or: [{ fullName: pattern }, { phone: pattern }] }).select('_id').limit(200).lean(),
    Booking.find({ bookingId: pattern }).select('_id').limit(200).lean(),
  ]);
  return {
    $or: [
      { user: { $in: users.map((u) => u._id) } },
      { booking: { $in: bookings.map((b) => b._id) } },
    ],
  };
};

/** Electica station id -> our station's name, for the ids that appear. */
const stationNames = async (stationIds) => {
  if (!stationIds.length) return new Map();
  const stations = await ChargingStation.find({ electicaStationId: { $in: stationIds } })
    .select('name electicaStationId')
    .lean();
  return new Map(stations.map((s) => [s.electicaStationId, s.name]));
};

/**
 * Swap activity over a date range.
 *
 * `period` groups the chart (daily, weekly or monthly); `from` and `to` are IST
 * dates and default to a window that suits the grouping. `userId`, `bookingId`
 * and `search` narrow everything -- totals, chart, riders and the list -- so
 * picking a rider shows exactly when they swapped.
 */
export const getSwapActivity = async (query = {}) => {
  const period = PERIODS[query.period] ? query.period : 'daily';

  const fallback = defaultRange(period);
  const from = DATE_ONLY.test(query.from || '') ? query.from : fallback.from;
  const to = DATE_ONLY.test(query.to || '') ? query.to : fallback.to;
  if (from > to) throw new BadRequestError('The start date is after the end date');

  const match = { initiatedAt: { $gte: istDayStart(from), $lte: istDayEnd(to) } };
  if (query.userId) match.user = toObjectId(query.userId, 'userId');
  if (query.bookingId) match.booking = toObjectId(query.bookingId, 'bookingId');
  if (query.search && query.search.trim()) Object.assign(match, await searchFilter(query.search));

  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 20, 1), 100);
  const { unit, format } = PERIODS[period];

  const [facet] = await BatterySwapLog.aggregate([
    { $match: match },
    {
      $facet: {
        total: [{ $count: 'n' }],
        series: [
          {
            $group: {
              _id: {
                $dateToString: {
                  format,
                  timezone: TIMEZONE,
                  date: { $dateTrunc: { date: '$initiatedAt', unit, timezone: TIMEZONE, startOfWeek: 'monday' } },
                },
              },
              count: { $sum: 1 },
            },
          },
        ],
        riders: [
          {
            $group: {
              _id: '$user',
              count: { $sum: 1 },
              firstSwapAt: { $min: '$initiatedAt' },
              lastSwapAt: { $max: '$initiatedAt' },
              bookings: { $addToSet: '$booking' },
            },
          },
          { $sort: { count: -1, lastSwapAt: -1 } },
        ],
        swaps: [
          { $sort: { initiatedAt: -1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit },
        ],
      },
    },
  ]);

  const total = facet.total[0]?.n || 0;
  const counts = new Map(facet.series.map((s) => [s._id, s.count]));
  const series = bucketKeys(from, to, period).map((key) => ({ period: key, count: counts.get(key) || 0 }));

  // One lookup for every rider and booking the page refers to.
  const userIds = [...new Set([
    ...facet.riders.map((r) => String(r._id)),
    ...facet.swaps.map((s) => String(s.user)),
  ])];
  const bookingIds = [...new Set([
    ...facet.riders.flatMap((r) => r.bookings.map(String)),
    ...facet.swaps.map((s) => String(s.booking)),
  ])];
  const [users, bookings, stations] = await Promise.all([
    User.find({ _id: { $in: userIds } }).select('fullName phone').lean(),
    Booking.find({ _id: { $in: bookingIds } }).select('bookingId status assignedPlateNumber').lean(),
    stationNames([...new Set(facet.swaps.map((s) => s.stationId))]),
  ]);
  const userById = new Map(users.map((u) => [String(u._id), u]));
  const bookingById = new Map(bookings.map((b) => [String(b._id), b]));

  const riderOf = (id) => {
    const user = userById.get(String(id));
    return { id: String(id), name: user?.fullName || 'Unknown rider', phone: user?.phone || '' };
  };
  const bookingOf = (id) => {
    const booking = bookingById.get(String(id));
    return {
      id: String(id),
      bookingId: booking?.bookingId || null,
      status: booking?.status || null,
      plateNumber: booking?.assignedPlateNumber || null,
    };
  };

  const busiest = series.reduce((best, s) => (s.count > (best?.count || 0) ? s : best), null);

  return {
    period,
    range: { from, to },
    summary: {
      totalSwaps: total,
      riders: facet.riders.length,
      avgPerRider: facet.riders.length ? Math.round((total / facet.riders.length) * 10) / 10 : 0,
      busiestPeriod: busiest,
    },
    series,
    riders: facet.riders.map((r) => ({
      ...riderOf(r._id),
      count: r.count,
      firstSwapAt: r.firstSwapAt,
      lastSwapAt: r.lastSwapAt,
      bookings: r.bookings.map(bookingOf).map((b) => b.bookingId).filter(Boolean),
    })),
    swaps: {
      items: facet.swaps.map((s) => ({
        id: String(s._id),
        at: s.initiatedAt,
        rider: riderOf(s.user),
        booking: bookingOf(s.booking),
        station: { id: s.stationId, name: stations.get(s.stationId) || s.stationId },
        electicaSwapId: s.electicaSwapId,
      })),
      total,
      page,
      limit,
      totalPages: Math.max(Math.ceil(total / limit), 1),
    },
  };
};

/**
 * Every swap on one booking, newest first, for the booking detail view. Not
 * bounded by date: the rental is the window.
 */
export const getBookingSwaps = async (bookingId) => {
  const logs = await BatterySwapLog.find({ booking: toObjectId(bookingId, 'bookingId') })
    .sort({ initiatedAt: -1 })
    .lean();
  const stations = await stationNames([...new Set(logs.map((l) => l.stationId))]);
  return {
    total: logs.length,
    items: logs.map((l) => ({
      id: String(l._id),
      at: l.initiatedAt,
      station: { id: l.stationId, name: stations.get(l.stationId) || l.stationId },
      electicaSwapId: l.electicaSwapId,
    })),
  };
};
