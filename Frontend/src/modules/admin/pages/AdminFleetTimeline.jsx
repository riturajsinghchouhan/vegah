import React, { useState, useEffect, useMemo } from 'react';
import { ChevronLeftIcon as ChevronLeft, ChevronRightIcon as ChevronRight, WrenchIcon as Wrench, BadgeAlertIcon as AlertTriangle, RefreshCwIcon as RefreshCw } from 'lucide-animated';
import { ChevronDown, CalendarDays } from 'lucide-react';
import { Button } from '@/shared/components/ui/Button';
import { adminService } from '../services/adminService';

const VIEW_MODES = ['Day', 'Week', 'Month'];

// The narrowest a column may get in each view. Below this the grid scrolls
// sideways instead of squeezing: 31 month days used to be crushed into the
// screen width until the weekday names read "W..." and the last days fell off.
const MIN_COL_WIDTH = { Day: 84, Week: 132, Month: 36 };
// The sticky label column. Narrower on a phone, where 220px of it would leave
// almost no room for the track beside it.
const LABEL_WIDTH_WIDE = 220;
const LABEL_WIDTH_NARROW = 132;
const LANE_HEIGHT = 48;

const WEEKDAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

// The server reads this as a local calendar date. toISOString() would shift it
// to the previous day for any clock time before the UTC offset (05:30 in IST).
const toLocalIsoDate = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

// One step of the arrows moves by whatever the current view shows.
const shiftDate = (date, viewMode, direction) => {
  const next = new Date(date);
  if (viewMode === 'Day') next.setDate(next.getDate() + direction);
  else if (viewMode === 'Month') next.setMonth(next.getMonth() + direction);
  else next.setDate(next.getDate() + direction * 7);
  return next;
};

/** Weekday of a column's YYYY-MM-DD date, read as a local date. */
const weekdayOf = (isoDate) => {
  const [y, m, d] = String(isoDate || '').split('-').map(Number);
  return y ? new Date(y, m - 1, d).getDay() : null;
};

// Each booking state has its own colour so the board reads at a glance:
// who is out, who is late, who is on the way back, who is still to come.
const STATUS_STYLES = {
  ACTIVE: { label: 'On rent', bar: 'bg-indigo-50 border-indigo-200 text-indigo-900', sub: 'text-indigo-600/80', dot: 'bg-indigo-500' },
  OVERDUE: { label: 'Overdue', bar: 'bg-red-50 border-red-300 text-red-900', sub: 'text-red-600/80', dot: 'bg-red-500' },
  PENDING_RETURN: { label: 'Returning', bar: 'bg-purple-50 border-purple-200 text-purple-900', sub: 'text-purple-600/80', dot: 'bg-purple-500' },
  UPCOMING: { label: 'Upcoming', bar: 'bg-sky-50 border-sky-200 border-dashed text-sky-900', sub: 'text-sky-600/80', dot: 'bg-sky-400' },
  COMPLETED: { label: 'Completed', bar: 'bg-gray-50 border-gray-200 text-gray-600', sub: 'text-gray-400', dot: 'bg-gray-400' },
};
const UPCOMING_STATUSES = ['RESERVED', 'PAYMENT_INITIATED', 'PENDING_VERIFICATION', 'CONFIRMED'];
const styleFor = (status) => STATUS_STYLES[UPCOMING_STATUSES.includes(status) ? 'UPCOMING' : status] || STATUS_STYLES.ACTIVE;

const LEGEND = [
  ...['ACTIVE', 'UPCOMING', 'PENDING_RETURN', 'OVERDUE', 'COMPLETED'].map((key) => ({ key, ...STATUS_STYLES[key] })),
  { key: 'MAINTENANCE', label: 'Maintenance', dot: 'bg-rose-500' },
  { key: 'CONFLICT', label: 'Clash / Overbooked', dot: 'bg-amber-500' },
];

/** How a column header reads in each view, short enough never to truncate. */
const ColumnHeader = ({ column, viewMode, isToday }) => {
  if (viewMode === 'Month') {
    const weekday = weekdayOf(column.isoDate);
    return (
      <div className="flex flex-col items-center gap-0.5 py-2">
        <span className="text-[10px] font-semibold text-gray-400">{weekday === null ? '' : WEEKDAY_LETTER[weekday]}</span>
        <span className={`w-7 h-7 flex items-center justify-center rounded-full text-sm font-bold ${isToday ? 'bg-blue-600 text-white' : 'text-gray-900'}`}>
          {column.day}
        </span>
      </div>
    );
  }
  if (viewMode === 'Week') {
    return (
      <div className="flex flex-col items-center py-2.5">
        <span className={`text-xs font-semibold uppercase tracking-wide ${isToday ? 'text-blue-600' : 'text-gray-500'}`}>{column.day}</span>
        <span className={`mt-0.5 px-2 rounded-full text-sm font-bold ${isToday ? 'bg-blue-600 text-white' : 'text-gray-900'}`}>{column.date}</span>
      </div>
    );
  }
  return (
    <div className="flex items-center justify-center h-full py-3.5">
      <span className="text-xs font-bold text-gray-700 whitespace-nowrap">{column.day}</span>
    </div>
  );
};

/** One booking or maintenance block on a lane. */
const EventBar = ({ evt, columnCount, colWidth }) => {
  const span = evt.endDay - evt.startDay + 1;
  const style = {
    left: `${(evt.startDay / columnCount) * 100}%`,
    width: `${(span / columnCount) * 100}%`,
  };
  // How much room the bar has decides how much it says.
  const roomPx = span * colWidth;
  const detail = roomPx >= 150 ? 'full' : roomPx >= 70 ? 'name' : 'none';
  const edges = `${evt.startsBefore ? 'rounded-l-sm border-l-0' : 'rounded-l-lg'} ${evt.endsAfter ? 'rounded-r-sm border-r-0' : 'rounded-r-lg'}`;

  if (evt.type === 'maintenance') {
    return (
      <div className="absolute top-1.5 bottom-1.5 z-10 px-0.5" style={style} title={`${evt.text} · ${evt.time}`}>
        <div className={`h-full bg-rose-50 border border-rose-200 ${edges} flex items-center gap-2 px-2.5 overflow-hidden`}>
          <Wrench size={14} className="text-rose-600 shrink-0" />
          {detail !== 'none' && <span className="text-xs font-bold text-rose-900 truncate">{evt.text}</span>}
        </div>
      </div>
    );
  }

  const s = styleFor(evt.status);
  const firstName = String(evt.user || '').split(' ')[0];
  const tooltip = [
    `${evt.user}${evt.bookingId ? ` · ${evt.bookingId}` : ''}`,
    evt.phone,
    evt.time,
    `Status: ${s.label}${evt.plate ? ` · Unit ${evt.plate}` : ''}`,
    evt.conflict ? 'Clash: this unit is booked twice at the same time' : '',
  ].filter(Boolean).join('\n');

  return (
    <div className="absolute top-1.5 bottom-1.5 z-10 px-0.5 group/event" style={style} title={tooltip}>
      <div
        className={`h-full border ${s.bar} ${edges} ${evt.conflict ? 'ring-2 ring-amber-400' : ''} shadow-sm group-hover/event:shadow-md transition-shadow flex items-center gap-1.5 px-2 overflow-hidden`}
        style={evt.conflict ? { backgroundImage: 'repeating-linear-gradient(45deg, rgba(251,191,36,0.18) 0, rgba(251,191,36,0.18) 4px, transparent 4px, transparent 10px)' } : undefined}
      >
        {evt.startsBefore && <ChevronLeft size={12} className="shrink-0 opacity-50" />}
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${s.dot}`} />
        {detail === 'full' && (
          <div className="min-w-0 leading-tight">
            <div className="text-[13px] font-bold truncate">{evt.user}</div>
            <div className={`text-[11px] font-medium truncate ${s.sub}`}>
              {evt.bookingId ? `${evt.bookingId} · ` : ''}{evt.time}
            </div>
          </div>
        )}
        {detail === 'name' && <span className="text-xs font-bold truncate">{firstName}</span>}
        {evt.endsAfter && <ChevronRight size={12} className="shrink-0 opacity-50 ml-auto" />}
      </div>
    </div>
  );
};

/** The column backdrop every track shares: weekends, today and the grid lines. */
const TrackBackdrop = ({ columns, todayIso, viewMode }) => (
  <div className="absolute inset-0 flex pointer-events-none">
    {columns.map((column, i) => {
      const weekday = weekdayOf(column.isoDate);
      const isWeekend = viewMode !== 'Day' && (weekday === 0 || weekday === 6);
      const isToday = viewMode !== 'Day' && column.isoDate === todayIso;
      return (
        <div
          key={i}
          className={`flex-1 border-r border-gray-100 last:border-r-0 ${isToday ? 'bg-blue-50/60' : isWeekend ? 'bg-gray-50/70' : ''}`}
        />
      );
    })}
  </div>
);

/** A thin line at the current moment, when it falls inside the range shown. */
const NowLine = ({ nowPct }) => (nowPct === null ? null : (
  <div className="absolute top-0 bottom-0 z-[5] w-px bg-red-500/70 pointer-events-none" style={{ left: `${nowPct}%` }} />
));

export default function AdminFleetTimeline() {
  const [currentDate, setCurrentDate] = useState(new Date());
  const [timelineData, setTimelineData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState('Week'); // 'Day', 'Week', 'Month'
  const [collapsed, setCollapsed] = useState(() => new Set());
  const [isNarrow, setIsNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 640);

  useEffect(() => {
    const onResize = () => setIsNarrow(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // The view is part of the query, not just a highlighted button: switching it
  // has to re-fetch, or the grid keeps showing the previous range.
  useEffect(() => {
    fetchTimeline();
  }, [currentDate, viewMode]);

  const fetchTimeline = async () => {
    try {
      setLoading(true);
      const res = await adminService.getFleetTimeline({
        date: toLocalIsoDate(currentDate),
        view: viewMode.toLowerCase(),
      });
      setTimelineData(res);
    } catch (error) {
      console.error("Failed to fetch fleet timeline", error);
    } finally {
      setLoading(false);
    }
  };

  const handlePrev = () => setCurrentDate((current) => shiftDate(current, viewMode, -1));
  const handleNext = () => setCurrentDate((current) => shiftDate(current, viewMode, 1));
  const handleToday = () => setCurrentDate(new Date());

  const toggleVehicle = (id) => setCollapsed((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  const stepLabel = viewMode === 'Day' ? 'Day' : viewMode === 'Month' ? 'Month' : 'Week';

  // Columns are whatever the server built for this view: 12 two-hour slots for
  // a day, 7 days for a week, the calendar days for a month. Data from another
  // view is not drawn while the new one loads.
  const dataMatchesView = timelineData?.view ? timelineData.view === viewMode.toLowerCase() : true;
  const columns = (dataMatchesView && (timelineData?.columns || timelineData?.daysOfWeek)) || [];
  const columnCount = columns.length || 1;
  const colWidth = MIN_COL_WIDTH[viewMode];

  const scooties = dataMatchesView ? (timelineData?.scooties || []) : [];
  const metrics = timelineData?.metrics || {
    totalFleet: 0,
    availableCount: 0,
    bookedCount: 0,
    maintenanceCount: 0,
    conflictCount: 0,
  };

  const labelWidth = isNarrow ? LABEL_WIDTH_NARROW : LABEL_WIDTH_WIDE;
  const todayIso = toLocalIsoDate(new Date());

  // Where "now" sits across the visible range, as a percentage of the track.
  const nowPct = useMemo(() => {
    const start = Date.parse(timelineData?.rangeStart || '');
    const end = Date.parse(timelineData?.rangeEnd || '');
    const now = Date.now();
    if (!start || !end || now < start || now >= end) return null;
    return ((now - start) / (end - start)) * 100;
  }, [timelineData]);

  const gridMinWidth = labelWidth + columns.length * colWidth;

  return (
    <div className="space-y-6 pb-8 max-w-[1600px] mx-auto bg-white/90 backdrop-blur-3xl p-4 sm:p-8 rounded-2xl border border-gray-100 shadow-2xl shadow-indigo-100/30">

      {/* Header */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 border-b border-gray-100 pb-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Fleet Timeline</h1>
          <p className="text-sm text-gray-500 mt-1">Real-time vehicle availability, bookings, pickups, returns and maintenance status.</p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center bg-gray-50 border border-gray-200 rounded-lg p-1">
            <button
              onClick={handlePrev}
              className="p-1.5 hover:bg-white rounded-md text-gray-600 transition-colors"
              title={`Previous ${stepLabel}`}
            >
              <ChevronLeft size={18} />
            </button>
            <span className="px-3 min-w-[150px] text-center text-sm font-semibold text-gray-800 whitespace-nowrap">
              {timelineData?.rangeLabel || 'Loading...'}
            </span>
            <button
              onClick={handleNext}
              className="p-1.5 hover:bg-white rounded-md text-gray-600 transition-colors"
              title={`Next ${stepLabel}`}
            >
              <ChevronRight size={18} />
            </button>
          </div>

          <button
            onClick={handleToday}
            className="flex items-center gap-1.5 px-3 py-2 text-sm font-semibold text-gray-700 bg-white border border-gray-200 rounded-lg hover:bg-gray-50"
            title="Jump to today"
          >
            <CalendarDays size={15} /> Today
          </button>

          <div className="flex bg-gray-50 border border-gray-200 rounded-lg p-1">
            {VIEW_MODES.map(mode => (
              <button
                key={mode}
                onClick={() => setViewMode(mode)}
                title={`Show one ${mode.toLowerCase()} at a time`}
                className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors ${
                  viewMode === mode
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          <Button
            variant="outline"
            onClick={fetchTimeline}
            className="flex items-center gap-2 bg-white"
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> Refresh
          </Button>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-2">
        {LEGEND.map((item) => (
          <div key={item.key} className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-white border border-gray-200 text-gray-700 text-[11px] font-bold uppercase tracking-wider shadow-sm">
            <span className={`w-2 h-2 rounded-full ${item.dot}`} /> {item.label}
          </div>
        ))}
        {nowPct !== null && (
          <div className="flex items-center gap-2 px-3 py-1.5 text-gray-500 text-[11px] font-bold uppercase tracking-wider">
            <span className="w-px h-3 bg-red-500" /> Now
          </div>
        )}
      </div>

      {/* Timeline Grid */}
      {!timelineData && loading ? (
        <div className="p-16 text-center text-gray-500 font-medium bg-gray-50/50 rounded-2xl border border-gray-200">
          Loading fleet timeline data...
        </div>
      ) : dataMatchesView && scooties.length === 0 && !loading ? (
        <div className="p-16 text-center text-gray-500 font-medium bg-gray-50/50 rounded-2xl border border-gray-200">
          No active vehicles found in fleet.
        </div>
      ) : (
        <div className={`border border-gray-200 rounded-2xl overflow-x-auto shadow-sm transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <div style={{ minWidth: gridMinWidth }}>

            {/* Grid Header */}
            <div className="flex border-b border-gray-200 bg-gray-50/80 sticky top-0 z-30">
              <div
                className="shrink-0 sticky left-0 z-30 bg-gray-50 border-r border-gray-200 px-5 flex items-center font-bold text-gray-800 uppercase tracking-wider text-xs"
                style={{ width: labelWidth }}
              >
                Vehicle / Unit
              </div>
              <div className="flex-1 flex">
                {columns.map((column, i) => {
                  const weekday = weekdayOf(column.isoDate);
                  const isWeekend = viewMode !== 'Day' && (weekday === 0 || weekday === 6);
                  const isToday = viewMode !== 'Day' && column.isoDate === todayIso;
                  return (
                    <div
                      key={i}
                      className={`flex-1 border-r border-gray-200/70 last:border-r-0 ${isToday ? 'bg-blue-50' : isWeekend ? 'bg-gray-100/60' : 'bg-white/60'}`}
                      style={{ minWidth: colWidth }}
                    >
                      <ColumnHeader column={column} viewMode={viewMode} isToday={isToday} />
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Vehicles */}
            {scooties.map((scooty) => {
              const isCollapsed = collapsed.has(scooty.id);
              const lanes = scooty.lanes?.length
                ? scooty.lanes
                : [{ key: 'empty', label: 'No bookings', plate: null, isClash: false }];
              const bookedUnits = Math.max((scooty.totalStock ?? 1) - (scooty.availableStock ?? 0), 0);

              // Units still free in each column: stock less the bookings that
              // touch it. Shown on the vehicle's own row as its availability.
              const freePerColumn = columns.map((_, i) => {
                const busy = scooty.events.filter((evt) => evt.type === 'booked' && evt.startDay <= i && evt.endDay >= i).length;
                return (scooty.totalStock ?? 1) - busy;
              });

              return (
                <div key={scooty.id} className="border-b border-gray-200 last:border-b-0">
                  {/* Vehicle row */}
                  <div className="flex bg-gray-50/40 hover:bg-gray-50 transition-colors">
                    <button
                      onClick={() => toggleVehicle(scooty.id)}
                      className="shrink-0 sticky left-0 z-20 bg-white border-r border-gray-200 px-4 py-3 flex items-center gap-3 text-left"
                      style={{ width: labelWidth }}
                      title={isCollapsed ? 'Show units' : 'Hide units'}
                    >
                      <ChevronDown size={16} className={`text-gray-400 shrink-0 transition-transform ${isCollapsed ? '-rotate-90' : ''}`} />
                      {/* On a phone the label column is barely wider than this,
                          and the name matters more than the picture. */}
                      {!isNarrow && (
                        <div className="w-10 h-10 bg-gray-50 rounded-lg flex items-center justify-center shrink-0 overflow-hidden border border-gray-200 p-1">
                          <img
                            src={scooty.image}
                            alt={scooty.name}
                            className="w-full h-full object-contain"
                            onError={(e) => { e.target.src = '/assets/category/dfafa.png'; }}
                          />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="font-bold text-gray-900 text-sm truncate">{scooty.name}</div>
                        <div className="text-[11px] font-semibold text-gray-500 truncate">
                          {bookedUnits}/{scooty.totalStock ?? 1} out
                          {scooty.overbooked && <span className="ml-1 text-amber-600">· overbooked</span>}
                        </div>
                      </div>
                    </button>

                    <div className="flex-1 flex">
                      {freePerColumn.map((free, i) => (
                        <div
                          key={i}
                          className="flex-1 border-r border-gray-100 last:border-r-0 flex items-center justify-center"
                          style={{ minWidth: colWidth }}
                          title={`${free} of ${scooty.totalStock ?? 1} units free`}
                        >
                          <span className={`text-[11px] font-bold rounded-full px-1.5 ${
                            free < 0 ? 'bg-amber-100 text-amber-700' : free === 0 ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-700'
                          }`}>
                            {viewMode === 'Month' ? free : `${free} free`}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* One lane per unit */}
                  {!isCollapsed && lanes.map((lane, laneIndex) => {
                    const laneEvents = scooty.events.filter((evt) => (evt.lane ?? 0) === laneIndex);
                    return (
                      <div key={lane.key} className="flex border-t border-gray-100 bg-white hover:bg-indigo-50/20 transition-colors">
                        <div
                          className={`shrink-0 sticky left-0 z-20 bg-white border-r border-gray-200 pr-3 flex items-center gap-2 ${isNarrow ? "pl-4" : "pl-12"}`}
                          style={{ width: labelWidth, height: LANE_HEIGHT }}
                        >
                          {lane.plate ? (
                            <span className={`font-mono text-xs font-bold px-2 py-0.5 rounded border ${lane.isClash ? 'bg-amber-50 border-amber-300 text-amber-800' : 'bg-gray-50 border-gray-200 text-gray-700'}`}>
                              {lane.plate}
                            </span>
                          ) : (
                            <span className="text-xs font-semibold text-gray-400">{lane.label}</span>
                          )}
                          {lane.isClash && <AlertTriangle size={14} className="text-amber-500" />}
                        </div>

                        <div className="flex-1 relative" style={{ height: LANE_HEIGHT }}>
                          <TrackBackdrop columns={columns} todayIso={todayIso} viewMode={viewMode} />
                          <NowLine nowPct={nowPct} />
                          {laneEvents.map((evt, idx) => (
                            <EventBar key={evt.id || idx} evt={evt} columnCount={columnCount} colWidth={colWidth} />
                          ))}
                          {!laneEvents.length && (
                            <div className="absolute inset-0 flex items-center pl-3 text-xs text-gray-300">Free for this period</div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Footer Metrics */}
      <div className="flex flex-wrap items-center justify-between gap-6 pt-6 border-t border-gray-100">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 bg-gradient-to-br from-indigo-50 to-blue-50 rounded-xl flex items-center justify-center text-indigo-600 font-black text-xl shadow-inner border border-indigo-100/50">
            {metrics.totalFleet}
          </div>
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Total Fleet</div>
            <div className="font-black text-gray-900 text-xl leading-tight">
              {metrics.totalFleet} {metrics.totalFleet === 1 ? 'Unit' : 'Units'}
            </div>
            {metrics.totalModels !== undefined && (
              <div className="text-xs text-gray-500">{metrics.totalModels} {metrics.totalModels === 1 ? 'model' : 'models'}</div>
            )}
          </div>
        </div>

        <div className="flex gap-6 sm:gap-10 flex-wrap">
          <div className="flex items-center gap-3">
             <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-50 to-green-50 border border-emerald-100 flex items-center justify-center text-emerald-600 font-bold shadow-sm">✓</div>
             <div>
               <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500">Available</div>
               <div className="font-black text-gray-900 text-lg leading-none mt-0.5">{metrics.availableCount}</div>
             </div>
          </div>
          <div className="flex items-center gap-3">
             <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-50 to-indigo-50 border border-blue-100 flex items-center justify-center text-blue-600 font-bold shadow-sm">📅</div>
             <div>
               <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500">Booked</div>
               <div className="font-black text-gray-900 text-lg leading-none mt-0.5">{metrics.bookedCount}</div>
             </div>
          </div>
          <div className="flex items-center gap-3">
             <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-rose-50 to-red-50 border border-rose-100 flex items-center justify-center text-rose-500 shadow-sm"><Wrench size={16}/></div>
             <div>
               <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500">Maintenance</div>
               <div className="font-black text-gray-900 text-lg leading-none mt-0.5">{metrics.maintenanceCount}</div>
             </div>
          </div>
          <div className="flex items-center gap-3">
             <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-orange-50 to-amber-50 border border-orange-100 flex items-center justify-center text-orange-500 shadow-sm"><AlertTriangle size={16}/></div>
             <div>
               <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500">Conflict</div>
               <div className="font-black text-gray-900 text-lg leading-none mt-0.5">{metrics.conflictCount}</div>
             </div>
          </div>
        </div>
      </div>

    </div>
  );
}
