import Vehicle from '../../models/Vehicle.js';
import Booking from '../../models/Booking.js';

const VIEW_MODES = ['day', 'week', 'month'];

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// How many hours one column covers in the Day view. Twelve columns stay wide
// enough for the booking bars to still show a name.
const DAY_VIEW_SLOT_HOURS = 2;

/**
 * "2026-03-12" is parsed by `new Date()` as UTC midnight, which in IST lands on
 * the same calendar day only by luck of the offset. The timeline is a local
 * calendar, so the date parts are read straight into a local date.
 */
const parseRefDate = (value) => {
  if (!value) return new Date();
  const parts = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (parts) return new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
};

const toIsoDate = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const shortDate = (date) => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

const hourLabel = (hour) => {
  const suffix = hour < 12 ? 'AM' : 'PM';
  const display = hour % 12 === 0 ? 12 : hour % 12;
  return `${display} ${suffix}`;
};

/**
 * Builds the column strip the grid is drawn on, one entry per cell, each with
 * the exact [start, end) window it covers. Everything downstream (bar
 * positions, the range label, the booking query) is derived from this, so the
 * three views differ only here.
 */
const buildColumns = (refDate, view) => {
  const columns = [];

  if (view === 'day') {
    const dayStart = new Date(refDate);
    dayStart.setHours(0, 0, 0, 0);

    for (let hour = 0; hour < 24; hour += DAY_VIEW_SLOT_HOURS) {
      const start = new Date(dayStart);
      start.setHours(hour, 0, 0, 0);
      const end = new Date(start);
      end.setHours(hour + DAY_VIEW_SLOT_HOURS, 0, 0, 0);
      columns.push({ day: hourLabel(hour), date: '', isoDate: toIsoDate(start), start, end });
    }

    const rangeLabel = refDate.toLocaleDateString('en-GB', {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
    });
    return { columns, rangeLabel };
  }

  if (view === 'month') {
    const monthStart = new Date(refDate.getFullYear(), refDate.getMonth(), 1);
    const daysInMonth = new Date(refDate.getFullYear(), refDate.getMonth() + 1, 0).getDate();

    for (let i = 0; i < daysInMonth; i += 1) {
      const start = new Date(monthStart);
      start.setDate(monthStart.getDate() + i);
      start.setHours(0, 0, 0, 0);
      const end = new Date(start);
      end.setDate(start.getDate() + 1);
      columns.push({
        day: String(start.getDate()),
        date: DAY_NAMES[start.getDay()],
        isoDate: toIsoDate(start),
        start,
        end,
      });
    }

    const rangeLabel = refDate.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    return { columns, rangeLabel };
  }

  // Week (default): Monday -> Sunday around the reference date.
  const distanceToMonday = (refDate.getDay() + 6) % 7;
  const monday = new Date(refDate);
  monday.setDate(refDate.getDate() - distanceToMonday);
  monday.setHours(0, 0, 0, 0);

  for (let i = 0; i < 7; i += 1) {
    const start = new Date(monday);
    start.setDate(monday.getDate() + i);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(start.getDate() + 1);
    columns.push({ day: DAY_NAMES[start.getDay()], date: shortDate(start), isoDate: toIsoDate(start), start, end });
  }

  const rangeLabel = `${shortDate(columns[0].start)} — ${shortDate(columns[6].start)} ${columns[6].start.getFullYear()}`;
  return { columns, rangeLabel };
};

/**
 * Maps a [start, end] interval onto the column strip. Returns null when the
 * interval does not overlap the visible range at all.
 */
const spanToColumns = (columns, start, end) => {
  const rangeStart = columns[0].start;
  const rangeEnd = columns[columns.length - 1].end;
  if (end < rangeStart || start >= rangeEnd) return null;

  let startIndex = columns.findIndex((col) => col.end > start);
  if (startIndex === -1) startIndex = columns.length - 1;

  let endIndex = startIndex;
  for (let i = startIndex; i < columns.length; i += 1) {
    if (columns[i].start < end) endIndex = i;
  }

  return { startDay: startIndex, endDay: Math.max(startIndex, endIndex) };
};

/**
 * Lays one vehicle's bookings out in lanes, one lane per physical unit.
 *
 * A vehicle here is a model with `totalStock` units, so several bookings run
 * on it at once. Drawn on a single row they sat on top of each other and only
 * the last one was visible. A picked-up booking carries the plate it was
 * handed, which is its lane; one not yet picked up has no unit, so it takes
 * the first "awaiting pickup" lane that is free for its dates.
 *
 * Two bookings on the same plate at the same time is a real clash -- one
 * scooter cannot be with two riders -- so the second is marked as a conflict
 * and moved to a lane of its own rather than hidden behind the first.
 */
const assignLanes = (events) => {
  const lanes = [];
  const overlaps = (a, b) => a.startMs < b.endMs && b.startMs < a.endMs;
  const fits = (lane, evt) => !lane.events.some((other) => overlaps(other, evt));

  const sorted = [...events].sort((a, b) => a.startMs - b.startMs);
  for (const evt of sorted) {
    if (evt.plate) {
      const own = lanes.find((lane) => lane.plate === evt.plate && !lane.isClash);
      if (!own) {
        lanes.push({ key: `plate-${evt.plate}`, plate: evt.plate, label: evt.plate, isClash: false, events: [evt] });
        continue;
      }
      if (fits(own, evt)) {
        own.events.push(evt);
        continue;
      }
      // Same plate, same time.
      evt.conflict = true;
      own.events.filter((other) => overlaps(other, evt)).forEach((other) => { other.conflict = true; });
      lanes.push({ key: `clash-${evt.plate}-${evt.id}`, plate: evt.plate, label: `${evt.plate} (clash)`, isClash: true, events: [evt] });
      continue;
    }

    const free = lanes.find((lane) => !lane.plate && fits(lane, evt));
    if (free) {
      free.events.push(evt);
    } else {
      const n = lanes.filter((lane) => !lane.plate).length + 1;
      lanes.push({ key: `pending-${n}`, plate: null, label: 'Awaiting pickup', isClash: false, events: [evt] });
    }
  }

  // Units by plate, clashes beside their plate, unassigned ones last.
  lanes.sort((a, b) => {
    if (!a.plate !== !b.plate) return a.plate ? -1 : 1;
    return String(a.plate || a.key).localeCompare(String(b.plate || b.key), undefined, { numeric: true });
  });
  lanes.forEach((lane, index) => { lane.events.forEach((evt) => { evt.lane = index; }); });
  return lanes;
};

/** The most bookings running on a vehicle at any one instant. */
const peakConcurrency = (events) => {
  const points = events.flatMap((evt) => [[evt.startMs, 1], [evt.endMs, -1]]);
  // An end and a start at the same instant do not overlap.
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let current = 0;
  let peak = 0;
  for (const [, delta] of points) {
    current += delta;
    peak = Math.max(peak, current);
  }
  return peak;
};

export const getFleetTimeline = async (query = {}) => {
  const view = VIEW_MODES.includes(String(query.view || '').toLowerCase())
    ? String(query.view).toLowerCase()
    : 'week';

  const refDate = parseRefDate(query.date);
  const { columns, rangeLabel } = buildColumns(refDate, view);

  const rangeStart = columns[0].start;
  const rangeEnd = columns[columns.length - 1].end;

  // Fetch all active (non-deleted) vehicles
  const vehicles = await Vehicle.find({
    status: { $ne: 'INACTIVE' }
  }).populate('category', 'name').populate('zone', 'name');

  // Fetch all relevant bookings intersecting the visible range
  const bookings = await Booking.find({
    status: { $nin: ['CANCELLED_BY_USER', 'CANCELLED_BY_ADMIN', 'CANCELLED_BY_SYSTEM', 'RESERVATION_EXPIRED', 'PAYMENT_FAILED'] },
    startDate: { $lt: rangeEnd },
    endDate: { $gte: rangeStart }
  }).populate('user', 'fullName phone email');

  // In the Day view the bars carry clock times; the wider views carry dates.
  // A booking that runs over more than one day keeps its dates in the Day view
  // too, or "10:00 - 14:40" would read as a few hours on the day shown.
  const clock = (date) => date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const eventTimeLabel = (start, end) => {
    if (view !== 'day') return `${shortDate(start)} - ${shortDate(end)}`;
    if (toIsoDate(start) === toIsoDate(end)) return `${clock(start)} - ${clock(end)}`;
    return `${shortDate(start)} ${clock(start)} - ${shortDate(end)} ${clock(end)}`;
  };

  const maintenanceTime = view === 'day' ? 'All day' : view === 'month' ? 'Full month' : 'Full Week';

  let conflictCount = 0;

  // Map events to vehicles
  const vehicleTimeline = vehicles.map((v, index) => {
    const vBookings = bookings.filter(b => b.vehicle && b.vehicle.toString() === v._id.toString());
    const events = [];

    vBookings.forEach(b => {
      const bStart = new Date(b.startDate);
      // A completed booking ended when it came back, not when it was due.
      const bEnd = new Date(b.status === 'COMPLETED' && b.actualReturnAt ? b.actualReturnAt : b.endDate);

      const span = spanToColumns(columns, bStart, bEnd);
      if (!span) return;

      events.push({
        id: b._id,
        type: 'booked',
        startDay: span.startDay,
        endDay: span.endDay,
        // The bar runs on past the visible range on this side.
        startsBefore: bStart < rangeStart,
        endsAfter: bEnd > rangeEnd,
        bookingId: b.bookingId || null,
        plate: b.assignedPlateNumber || null,
        user: b.user?.fullName || 'Customer',
        phone: b.user?.phone || '',
        time: eventTimeLabel(bStart, bEnd),
        start: bStart.toISOString(),
        end: bEnd.toISOString(),
        status: b.status,
        conflict: false,
        startMs: bStart.getTime(),
        endMs: bEnd.getTime(),
      });
    });

    const lanes = assignLanes(events);
    const totalStock = Math.max(Number(v.totalStock ?? 1), 0);
    // More bookings at once than there are units is a clash too, even if
    // every one of them has its own plate.
    const overbooked = peakConcurrency(events) > totalStock;
    conflictCount += events.filter((evt) => evt.conflict).length + (overbooked ? 1 : 0);

    if (v.status === 'MAINTENANCE' && events.length === 0) {
      events.push({
        id: `maint-${v._id}`,
        type: 'maintenance',
        startDay: 0,
        endDay: columns.length - 1,
        lane: 0,
        text: 'Scheduled Maintenance',
        time: maintenanceTime,
      });
      lanes.push({ key: 'maintenance', plate: null, label: 'All units', isClash: false, events: [] });
    }

    return {
      id: v._id,
      name: v.name,
      reg: v.plateNumber,
      category: v.category?.name || 'Scooter',
      zone: v.zone?.name || 'N/A',
      status: v.status,
      totalStock,
      availableStock: Math.max(Number(v.availableStock ?? 0), 0),
      overbooked,
      image: v.images?.[0]?.url || (index % 2 === 0 ? '/assets/category/dfafa.png' : '/assets/category/image.png'),
      lanes: lanes.map(({ key, plate, label, isClash }) => ({ key, plate, label, isClash })),
      events: events.map(({ startMs, endMs, ...evt }) => evt),
    };
  });

  // Counted in units, not models: one model row stands for every unit of it.
  const sumStock = (list, field) => list.reduce((sum, v) => sum + Math.max(Number(v[field] ?? 0), 0), 0);
  const totalUnits = sumStock(vehicles, 'totalStock');
  const maintenanceUnits = sumStock(vehicles.filter((v) => v.status === 'MAINTENANCE'), 'totalStock');
  const availableUnits = sumStock(vehicles.filter((v) => v.status !== 'MAINTENANCE'), 'availableStock');

  const publicColumns = columns.map(c => ({ day: c.day, date: c.date, isoDate: c.isoDate }));

  return {
    view,
    columns: publicColumns,
    // Kept under the old name so a cached client bundle still renders.
    daysOfWeek: publicColumns,
    rangeLabel,
    rangeStart: rangeStart.toISOString(),
    rangeEnd: rangeEnd.toISOString(),
    scooties: vehicleTimeline,
    metrics: {
      totalFleet: totalUnits,
      totalModels: vehicles.length,
      availableCount: availableUnits,
      bookedCount: Math.max(totalUnits - availableUnits - maintenanceUnits, 0),
      maintenanceCount: maintenanceUnits,
      conflictCount,
    }
  };
};
