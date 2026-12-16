import React, { useEffect, useRef, useState } from "react";
import { Search, Loader2, BatteryWarning, ChevronDown } from "lucide-react";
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
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(null);
  const pickerRef = useRef(null);

  useEffect(() => {
    adminService
      .getSwapAccess()
      .then((data) => setBlocked(data?.blockedUsers || []))
      .catch((err) => setError(err?.response?.data?.message || "Could not load battery swap access"))
      .finally(() => setLoading(false));
  }, []);

  // Close the dropdown on a click anywhere outside it.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  // While the dropdown is open: the newest customers, or those matching what
  // is typed. Typing settles before it searches.
  useEffect(() => {
    if (!open) return undefined;
    const term = searchInput.trim();
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const { items } = await adminService.getUsers({ search: term || undefined, limit: 50 });
        if (!cancelled) setResults(items);
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, term ? 350 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, searchInput]);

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
          <label className="block text-sm font-medium text-gray-700 mb-1">Select a customer</label>
          <div className="relative" ref={pickerRef}>
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              className={`w-full flex items-center justify-between gap-2 border rounded-lg px-3 py-2.5 text-sm text-left bg-white ${
                open ? "border-blue-500 ring-2 ring-blue-500" : "border-gray-300 hover:border-gray-400"
              }`}
            >
              <span className={`truncate ${selected ? "text-gray-900" : "text-gray-400"}`}>
                {selected
                  ? [selected.fullName || "Unnamed rider", selected.phone].filter(Boolean).join(" · ")
                  : "Choose a customer"}
              </span>
              <ChevronDown className={`w-4 h-4 text-gray-400 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
            </button>

            {open && (
              // In the page flow, not floating: the settings card clips
              // overflow, so an absolute list would be cut off at its edge.
              <div className="mt-1 w-full bg-white border border-gray-200 rounded-lg shadow-sm overflow-hidden">
                <div className="flex items-center border-b border-gray-100 px-3">
                  <Search className="w-4 h-4 text-gray-400 mr-2" />
                  <input
                    type="text"
                    autoFocus
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    onKeyDown={(e) => {
                      // Enter here must not submit the settings form.
                      if (e.key === "Enter") e.preventDefault();
                      if (e.key === "Escape") setOpen(false);
                    }}
                    placeholder="Type name, phone or email to filter"
                    className="w-full bg-transparent outline-none text-sm py-2.5"
                  />
                  {searching && <Loader2 className="w-4 h-4 animate-spin text-gray-400" />}
                </div>
                {/* data-lenis-prevent: the app's smooth scroll (Lenis) otherwise
                    swallows the mouse wheel and the list never scrolls. */}
                <ul
                  className="max-h-72 overflow-y-auto show-scrollbar overscroll-contain py-1"
                  role="listbox"
                  data-lenis-prevent
                >
                  {!searching && results.length === 0 && (
                    <li className="px-3 py-2.5 text-sm text-gray-500">No customer found.</li>
                  )}
                  {results.map((user) => {
                    const id = idOf(user);
                    const off = blockedIds.has(id);
                    return (
                      <li key={id}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={idOf(selected) === id}
                          onClick={() => {
                            setSelected(user);
                            setOpen(false);
                          }}
                          className={`w-full flex items-center justify-between gap-3 px-3 py-2 text-left hover:bg-blue-50 ${
                            idOf(selected) === id ? "bg-blue-50" : ""
                          }`}
                        >
                          <span className="min-w-0">
                            <span className="block text-sm font-medium text-gray-900 truncate">
                              {user.fullName || "Unnamed rider"}
                            </span>
                            <span className="block text-xs text-gray-500 truncate">
                              {[user.phone, user.email].filter(Boolean).join(" · ")}
                            </span>
                          </span>
                          <span
                            className={`text-xs font-semibold shrink-0 ${off ? "text-red-600" : "text-green-700"}`}
                          >
                            {off ? "Swap off" : "Swap on"}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>

          {selected && (
            <div className="mt-3 border border-gray-200 rounded-lg px-4">
              <RiderRow
                rider={selected}
                allowed={!blockedIds.has(idOf(selected))}
                busy={busyId === idOf(selected)}
                onToggle={handleToggle}
              />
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
