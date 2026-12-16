import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
} from 'recharts';
import { BatteryCharging, Users, TrendingUp, Calendar, Search, X, History, RefreshCw, Download, Loader2 } from 'lucide-react';
import Pagination from '@/shared/components/ui/Pagination';
import { adminService } from '../services/adminService';

// Swaps are counted in India time on the server; everything shown here is
// formatted the same way so "today" on the chart and in the list agree.
const TZ = 'Asia/Kolkata';
const DAY_MS = 24 * 60 * 60 * 1000;

const PERIODS = [
  { key: 'daily', label: 'Daily', unit: 'Day' },
  { key: 'weekly', label: 'Weekly', unit: 'Week' },
  { key: 'monthly', label: 'Monthly', unit: 'Month' },
];

/** Today's date in India as YYYY-MM-DD, the format the date inputs use. */
const istToday = () => new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
const shiftDate = (date, days) => new Date(new Date(`${date}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

const PRESETS = [
  { key: 'today', label: 'Today', range: () => ({ from: istToday(), to: istToday() }) },
  { key: '7d', label: 'Last 7 days', range: () => ({ from: shiftDate(istToday(), -6), to: istToday() }) },
  { key: '30d', label: 'Last 30 days', range: () => ({ from: shiftDate(istToday(), -29), to: istToday() }) },
  { key: 'month', label: 'This month', range: () => ({ from: `${istToday().slice(0, 7)}-01`, to: istToday() }) },
];

export const fmtSwapTime = (value) => {
  if (!value) return '-';
  return new Date(value).toLocaleString('en-IN', {
    timeZone: TZ,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
};

/** A chart bucket key as a short label: "22 Nov", "Wk 16 Nov", "Nov 2026". */
const fmtBucket = (key, period) => {
  if (!key) return '';
  if (period === 'monthly') {
    return new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', month: 'short', year: 'numeric' });
  }
  const label = new Date(`${key}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: '2-digit', month: 'short' });
  return period === 'weekly' ? `Wk ${label}` : label;
};

const StatTile = ({ icon: Icon, label, value, hint, tone }) => (
  <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 flex items-start gap-3">
    <div className={`p-2 rounded-lg ${tone}`}>
      <Icon size={18} />
    </div>
    <div className="min-w-0">
      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">{label}</p>
      <p className="text-2xl font-bold text-gray-900 leading-tight">{value}</p>
      {hint && <p className="text-xs text-gray-500 mt-0.5 truncate">{hint}</p>}
    </div>
  </div>
);

export default function SwapMonitorPanel() {
  const [period, setPeriod] = useState('daily');
  // Empty means "let the server pick a window that suits the grouping".
  const [range, setRange] = useState({ from: '', to: '' });
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [rider, setRider] = useState(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [refreshKey, setRefreshKey] = useState(0);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  // Typing settles before it queries.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 350);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Any change of filter starts the list again from the first page.
  useEffect(() => {
    setPage(1);
  }, [period, range.from, range.to, search, rider?.id, pageSize]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    adminService
      .getSwapActivity({
        period,
        from: range.from || undefined,
        to: range.to || undefined,
        search: search || undefined,
        userId: rider?.id,
        page,
        limit: pageSize,
      })
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.response?.data?.message || err?.message || 'Could not load swap activity');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [period, range.from, range.to, search, rider?.id, page, pageSize, refreshKey]);

  // Exports exactly what is on screen: the range the server resolved (so the
  // default window of a weekly or monthly view too) and the same rider/search.
  const handleExport = async () => {
    try {
      setExporting(true);
      await adminService.downloadSwapExport({
        from: data?.range?.from || range.from || undefined,
        to: data?.range?.to || range.to || undefined,
        search: search || undefined,
        userId: rider?.id,
      });
    } catch (err) {
      alert(err?.message || 'Could not export battery swaps');
    } finally {
      setExporting(false);
    }
  };

  const periodMeta = PERIODS.find((p) => p.key === period);
  const chartData = useMemo(
    () => (data?.series || []).map((s) => ({ ...s, label: fmtBucket(s.period, data.period) })),
    [data]
  );
  const activePreset = PRESETS.find((p) => {
    const r = p.range();
    return r.from === range.from && r.to === range.to;
  })?.key;

  const summary = data?.summary;
  const swaps = data?.swaps;

  return (
    <div className="space-y-4">
      {/* Filters */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-3 justify-between">
          <div className="flex items-center gap-1 bg-gray-100 rounded-lg p-1">
            {PERIODS.map((p) => (
              <button
                key={p.key}
                onClick={() => setPeriod(p.key)}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all ${
                  period === p.key ? 'bg-white text-emerald-700 shadow-sm' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Calendar size={16} className="text-gray-400" />
            <input
              type="date"
              value={range.from}
              max={range.to || istToday()}
              onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))}
              className="border border-gray-200 rounded-lg px-2 py-1.5 text-sm text-gray-700"
              aria-label="From date"
            />
            <span className="text-gray-400 text-sm">to</span>
            <input
              type="date"
              value={range.to}
              min={range.from || undefined}
              max={istToday()}
              onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))}
              className="border border-gray-200 rounded-lg px-2 py-1.5 text-sm text-gray-700"
              aria-label="To date"
            />
            {(range.from || range.to) && (
              <button
                onClick={() => setRange({ from: '', to: '' })}
                className="text-xs font-semibold text-gray-500 hover:text-gray-900 px-2 py-1"
              >
                Reset
              </button>
            )}
            <button
              onClick={() => setRefreshKey((k) => k + 1)}
              className="p-1.5 rounded-lg border border-gray-200 text-gray-500 hover:text-gray-900 hover:bg-gray-50"
              title="Refresh"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            </button>
            <button
              onClick={handleExport}
              disabled={exporting || loading}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-60"
              title="Download these swaps as Excel, with battery pack and BMS IDs"
            >
              {exporting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
              Export Excel
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.key}
              onClick={() => setRange(p.range())}
              className={`px-2.5 py-1 rounded-full text-xs font-semibold border transition-all ${
                activePreset === p.key
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
              }`}
            >
              {p.label}
            </button>
          ))}
          <div className="flex-1 min-w-[220px] flex items-center border border-gray-200 rounded-lg px-3">
            <Search size={16} className="text-gray-400 mr-2" />
            <input
              type="text"
              placeholder="Search rider name, phone or booking ID..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="w-full bg-transparent outline-none text-sm text-gray-700 py-1.5"
            />
          </div>
        </div>

        {data?.range && (
          <p className="text-xs text-gray-500">
            Showing {fmtBucket(data.range.from, 'daily')} {data.range.from.slice(0, 4)} – {fmtBucket(data.range.to, 'daily')} {data.range.to.slice(0, 4)}, grouped {periodMeta.label.toLowerCase()} (India time)
          </p>
        )}
      </div>

      {rider && (
        <div className="flex items-center justify-between bg-emerald-50 border border-emerald-200 text-emerald-900 px-4 py-2.5 rounded-xl text-sm">
          <span className="flex items-center gap-2">
            <History size={16} className="text-emerald-600" />
            Swap history of <strong>{rider.name}</strong> <span className="text-emerald-700">{rider.phone}</span>
          </span>
          <button
            onClick={() => setRider(null)}
            className="flex items-center gap-1 text-xs bg-emerald-200 hover:bg-emerald-300 px-3 py-1 rounded-lg font-bold"
          >
            <X size={12} /> All riders
          </button>
        </div>
      )}

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm">{error}</div>
      )}

      {/* Totals */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile icon={BatteryCharging} label="Total swaps" value={summary?.totalSwaps ?? '-'} hint="In the selected range" tone="bg-emerald-50 text-emerald-600" />
        <StatTile icon={Users} label="Riders who swapped" value={summary?.riders ?? '-'} tone="bg-blue-50 text-blue-600" />
        <StatTile icon={TrendingUp} label="Avg per rider" value={summary?.avgPerRider ?? '-'} tone="bg-purple-50 text-purple-600" />
        <StatTile
          icon={Calendar}
          label={`Busiest ${periodMeta.unit.toLowerCase()}`}
          value={summary?.busiestPeriod ? summary.busiestPeriod.count : '-'}
          hint={summary?.busiestPeriod ? fmtBucket(summary.busiestPeriod.period, data.period) : 'No swaps'}
          tone="bg-amber-50 text-amber-600"
        />
      </div>

      {/* No. of swaps per period */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4">
        <p className="text-sm font-bold text-gray-900 mb-3">No. of swaps — {periodMeta.label}</p>
        <div className="h-64">
          {chartData.length ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 10, right: 0, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f0f0f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} interval="preserveStartEnd" />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} />
                <RechartsTooltip
                  cursor={{ fill: '#f9fafb' }}
                  formatter={(value) => [value, 'Swaps']}
                  contentStyle={{ borderRadius: 8, border: '1px solid #e5e7eb', fontSize: 12 }}
                />
                <Bar dataKey="count" name="Swaps" fill="#059669" radius={[4, 4, 0, 0]} maxBarSize={40} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full flex items-center justify-center text-sm text-gray-400">
              {loading ? 'Loading...' : 'No swaps in this range'}
            </div>
          )}
        </div>
      </div>

      {/* Riders who swapped */}
      {!rider && (
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
          <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between">
            <p className="text-sm font-bold text-gray-900">Riders who swapped ({data?.riders?.length ?? 0})</p>
            <p className="text-xs text-gray-500">Click a rider to see every swap they made</p>
          </div>
          <table className="w-full text-left border-collapse whitespace-nowrap text-sm">
            <thead>
              <tr className="bg-gray-800 text-white text-xs">
                <th className="px-4 py-3">Rider</th>
                <th className="px-4 py-3">Booking</th>
                <th className="px-4 py-3 text-center">Swaps</th>
                <th className="px-4 py-3">First swap</th>
                <th className="px-4 py-3">Last swap</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {(data?.riders || []).map((r) => (
                <tr key={r.id} className="hover:bg-gray-50 cursor-pointer" onClick={() => setRider(r)}>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-gray-900">{r.name}</div>
                    <div className="text-xs text-gray-500">{r.phone}</div>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-gray-700">{r.bookings.join(', ') || '-'}</td>
                  <td className="px-4 py-3 text-center">
                    <span className="inline-block min-w-[2.5rem] rounded-full bg-emerald-50 text-emerald-700 font-bold px-2 py-0.5">{r.count}</span>
                  </td>
                  <td className="px-4 py-3 text-gray-600">{fmtSwapTime(r.firstSwapAt)}</td>
                  <td className="px-4 py-3 text-gray-600">{fmtSwapTime(r.lastSwapAt)}</td>
                  <td className="px-4 py-3 text-right">
                    <span className="text-xs font-bold text-emerald-700">View history →</span>
                  </td>
                </tr>
              ))}
              {!loading && !(data?.riders || []).length && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-gray-400">No rider swapped in this range.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Every swap, newest first */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
        <div className="px-4 py-3 border-b border-gray-100">
          <p className="text-sm font-bold text-gray-900">
            {rider ? `All swaps by ${rider.name}` : 'All swaps'} ({swaps?.total ?? 0})
          </p>
        </div>
        <table className="w-full text-left border-collapse whitespace-nowrap text-sm">
          <thead>
            <tr className="bg-gray-800 text-white text-xs">
              <th className="px-4 py-3">Date & time</th>
              <th className="px-4 py-3">Rider</th>
              <th className="px-4 py-3">Booking</th>
              <th className="px-4 py-3">Vehicle</th>
              <th className="px-4 py-3">Station</th>
              <th className="px-4 py-3">Swap ref</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {(swaps?.items || []).map((s) => (
              <tr key={s.id} className="hover:bg-gray-50">
                <td className="px-4 py-3 font-medium text-gray-900">{fmtSwapTime(s.at)}</td>
                <td className="px-4 py-3">
                  <button
                    onClick={() => setRider({ id: s.rider.id, name: s.rider.name, phone: s.rider.phone })}
                    className="text-left hover:underline"
                    title="Show this rider's swap history"
                  >
                    <div className="font-semibold text-gray-900">{s.rider.name}</div>
                    <div className="text-xs text-gray-500">{s.rider.phone}</div>
                  </button>
                </td>
                <td className="px-4 py-3 font-mono text-xs text-gray-700">{s.booking.bookingId || '-'}</td>
                <td className="px-4 py-3 text-gray-700">{s.booking.plateNumber || '-'}</td>
                <td className="px-4 py-3 text-gray-700">{s.station.name}</td>
                <td className="px-4 py-3 font-mono text-xs text-gray-500">{s.electicaSwapId || '-'}</td>
              </tr>
            ))}
            {!loading && !(swaps?.items || []).length && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-gray-400">No swaps in this range.</td>
              </tr>
            )}
          </tbody>
        </table>
        {swaps && (
          <div className="px-4 py-3 border-t border-gray-100">
            <Pagination
              page={swaps.page}
              totalPages={swaps.totalPages}
              total={swaps.total}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
              loading={loading}
            />
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The swaps made on one booking, for the booking detail modal. Fetched when
 * the modal opens so the count is current, not what the list loaded with.
 */
export function BookingSwapsSection({ bookingId }) {
  const [state, setState] = useState({ loading: true, error: '', total: 0, items: [] });

  useEffect(() => {
    if (!bookingId) return undefined;
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: '' }));
    adminService
      .getBookingSwaps(bookingId)
      .then((result) => {
        if (!cancelled) setState({ loading: false, error: '', total: result.total, items: result.items });
      })
      .catch((err) => {
        if (!cancelled) setState({ loading: false, error: err?.response?.data?.message || 'Could not load swaps', total: 0, items: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [bookingId]);

  return (
    <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
      <div className="flex items-center justify-between mb-3">
        <strong className="text-gray-900 flex items-center gap-2">
          <BatteryCharging size={18} className="text-emerald-600" /> Battery Swaps
        </strong>
        <span className="rounded-full bg-emerald-50 text-emerald-700 text-sm font-bold px-3 py-0.5">
          {state.loading ? '…' : state.total}
        </span>
      </div>
      {state.error ? (
        <p className="text-sm text-red-600">{state.error}</p>
      ) : state.loading ? (
        <p className="text-sm text-gray-400">Loading swaps...</p>
      ) : state.items.length ? (
        <ul className="max-h-48 overflow-y-auto divide-y divide-gray-100 text-sm">
          {state.items.map((s, index) => (
            <li key={s.id} className="py-2 flex items-center justify-between gap-3">
              <span className="text-gray-900">
                <span className="text-xs text-gray-400 mr-2">#{state.items.length - index}</span>
                {fmtSwapTime(s.at)}
              </span>
              <span className="text-xs text-gray-500 truncate">{s.station.name}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-gray-400">No swaps on this booking yet.</p>
      )}
    </div>
  );
}
