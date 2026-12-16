import React, { useEffect, useState } from "react";
import { Search, Loader2, BatteryWarning } from "lucide-react";
import { adminService } from "../services/adminService";

// Admin > Settings > Battery Swap. Each switch saves on its own the moment it
// is flipped -- it does not wait for "Save Changes" -- because the point is to
// stop (or restore) one rider's swaps right now.

const Toggle = ({ checked, disabled, onChange, label }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
      checked ? "bg-blue-600" : "bg-gray-300"
    }`}
  >
    <span
      className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
        checked ? "translate-x-5" : "translate-x-0.5"
      }`}
    />
  </button>
);

const RiderRow = ({ rider, allowed, busy, onToggle }) => (
  <div className="flex items-center justify-between gap-4 py-3">
    <div className="min-w-0">
      <p className="font-medium text-gray-900 truncate">{rider.fullName || "Unnamed rider"}</p>
      <p className="text-sm text-gray-500 truncate">{[rider.phone, rider.email].filter(Boolean).join(" · ")}</p>
    </div>
    <div className="flex items-center gap-3 shrink-0">
      <span className={`text-xs font-semibold ${allowed ? "text-green-700" : "text-red-600"}`}>
        {allowed ? "Swap on" : "Swap off"}
      </span>
      {busy ? (
        <Loader2 className="w-5 h-5 animate-spin text-gray-400" />
      ) : (
        <Toggle
          checked={allowed}
          onChange={(next) => onToggle(rider, next)}
          label={`Battery swap for ${rider.fullName || rider.phone}`}
        />
      )}
    </div>
  </div>
);

const idOf = (user) => String(user?._id || user?.id || "");

export default function SwapAccessSettings() {
  const [blocked, setBlocked] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState(null);

  const [searchInput, setSearchInput] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    adminService
      .getSwapAccess()
      .then((data) => setBlocked(data?.blockedUsers || []))
      .catch((err) => setError(err?.response?.data?.message || "Could not load battery swap access"))
      .finally(() => setLoading(false));
  }, []);

  // Typing settles before it searches.
  useEffect(() => {
    const term = searchInput.trim();
    if (term.length < 2) {
      setResults([]);
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const { items } = await adminService.getUsers({ search: term, limit: 10 });
        if (!cancelled) setResults(items);
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchInput]);

  const blockedIds = new Set(blocked.map((b) => b.id));

  const handleToggle = async (rider, allowed) => {
    const id = idOf(rider);
    setBusyId(id);
    setError("");
    try {
      await adminService.setSwapAccess(id, allowed);
      setBlocked((prev) =>
        allowed
          ? prev.filter((b) => b.id !== id)
          : [...prev.filter((b) => b.id !== id), { id, fullName: rider.fullName, phone: rider.phone, email: rider.email }]
      );
    } catch (err) {
      setError(err?.response?.data?.message || "Could not update battery swap access");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <div className="p-6 border-b border-gray-100">
        <h3 className="text-lg font-semibold text-gray-900">Battery Swap Access</h3>
        <p className="text-sm text-gray-500 mt-1">
          Turn the battery swap button off for a particular customer. While it is off they cannot start a swap at any
          station; turn it back on whenever you want. Changes apply immediately — no need to press Save.
        </p>
      </div>

      <div className="p-6 space-y-8">
        {error && (
          <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</div>
        )}

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Find a customer</label>
          <div className="flex items-center border border-gray-300 rounded-lg px-3 focus-within:ring-2 focus-within:ring-blue-500">
            <Search className="w-4 h-4 text-gray-400 mr-2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              onKeyDown={(e) => {
                // Enter here must not submit the settings form.
                if (e.key === "Enter") e.preventDefault();
              }}
              placeholder="Name, phone or email"
              className="w-full bg-transparent outline-none text-sm py-2.5"
            />
            {searching && <Loader2 className="w-4 h-4 animate-spin text-gray-400" />}
          </div>
          {searchInput.trim().length >= 2 && !searching && results.length === 0 && (
            <p className="text-sm text-gray-500 mt-2">No customer matches that.</p>
          )}
          {results.length > 0 && (
            <div className="mt-2 border border-gray-100 rounded-lg px-4 divide-y divide-gray-100">
              {results.map((user) => (
                <RiderRow
                  key={idOf(user)}
                  rider={user}
                  allowed={!blockedIds.has(idOf(user))}
                  busy={busyId === idOf(user)}
                  onToggle={handleToggle}
                />
              ))}
            </div>
          )}
        </div>

        <div>
          <p className="font-medium text-gray-900 flex items-center gap-2">
            <BatteryWarning className="w-4 h-4 text-red-500" />
            Swap turned off ({blocked.length})
          </p>
          {loading ? (
            <div className="flex items-center text-sm text-gray-500 mt-3">
              <Loader2 className="w-4 h-4 animate-spin mr-2" /> Loading...
            </div>
          ) : blocked.length === 0 ? (
            <p className="text-sm text-gray-500 mt-2">Every customer can swap batteries.</p>
          ) : (
            <div className="mt-2 border border-gray-100 rounded-lg px-4 divide-y divide-gray-100">
              {blocked.map((rider) => (
                <RiderRow
                  key={rider.id}
                  rider={rider}
                  allowed={false}
                  busy={busyId === rider.id}
                  onToggle={handleToggle}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
