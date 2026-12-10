import { Calendar, MapPin, ArrowRight, Navigation, CheckCircle2, Clock, XCircle, AlertTriangle, PackageCheck, KeyRound, Download, Banknote } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import EmptyState from "../../../../components/common/EmptyState";
import { bookingTabs } from "../../../../constants/options";
import { formatCurrency } from "../../../../utils/formatters";
import { bookingService } from "../../../../services/bookingService";
import { initSocket } from "../../../../services/socketService";

const BookingsPage = () => {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState("Upcoming");
  const [userBookings, setUserBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  // Which invoice is being prepared: "<bookingId>:<part>", because a booking has
  // one invoice for the rental and one for every extension.
  const [downloadingInvoice, setDownloadingInvoice] = useState(null);
  const [invoiceError, setInvoiceError] = useState("");

  const handleDownloadInvoice = async (booking, part = "BASE") => {
    const targetId = booking._id || booking.id;
    if (!targetId || downloadingInvoice) return;
    const ref = booking.bookingId || booking.id || targetId;
    const fileName = part === "BASE" ? `invoice-${ref}` : `invoice-${ref}-${part.toLowerCase()}`;
    try {
      setDownloadingInvoice(`${targetId}:${part}`);
      setInvoiceError("");
      await bookingService.downloadInvoice(targetId, fileName, part);
    } catch (err) {
      setInvoiceError(err?.response?.data?.message || "Could not download the invoice.");
    } finally {
      setDownloadingInvoice(null);
    }
  };

  // Extensions are billed separately, so each one has a download of its own.
  const paidExtensions = (booking) =>
    (booking.extensions || []).filter((ext) => (ext?.amount || 0) > 0);

  const fetchBookings = async () => {
    try {
      setLoading(true);
      const data = await bookingService.listBookings();
      setUserBookings(data || []);
    } catch (err) {
      console.error("Failed to fetch user bookings:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBookings();

    const socket = initSocket();
    const handleStatusUpdated = (updatedBooking) => {
      const targetId = updatedBooking._id || updatedBooking.id;
      setUserBookings((prev) =>
        prev.map((b) => ((b._id || b.id) === targetId ? { ...b, ...updatedBooking } : b))
      );
    };

    // Events sent while the socket was down are lost, so resync after a reconnect.
    const handleReconnect = () => fetchBookings();

    socket.on("BOOKING_STATUS_UPDATED", handleStatusUpdated);
    socket.io.on("reconnect", handleReconnect);
    return () => {
      socket.off("BOOKING_STATUS_UPDATED", handleStatusUpdated);
      socket.io.off("reconnect", handleReconnect);
    };
  }, []);

  const formattedList = useMemo(() => {
    return userBookings.map((b) => {
      const st = (b.status || 'RESERVED').toUpperCase();
      let tabCategory = 'Upcoming';
      if (st === 'ACTIVE' || st === 'OVERDUE' || st === 'PENDING_RETURN') tabCategory = 'Active';
      else if (st === 'COMPLETED') tabCategory = 'Completed';
      else if (st.includes('CANCELLED')) tabCategory = 'Cancelled';

      return {
        raw: b,
        id: b.bookingId || (typeof b._id === 'string' ? b._id.substring(0, 10).toUpperCase() : 'EVR-NEW'),
        vehicleName: b.vehicle?.name || 'EV Scooter',
        status: st,
        tabCategory,
        amount: b.totalAmount ?? b.amount ?? 0,
        // totalAmount bundles the refundable deposit with the rent, so split it
        // out and show each on its own line.
        deposit: Number(b.securityDeposit) || 0,
        rentAmount: Math.max((b.totalAmount ?? b.amount ?? 0) - (Number(b.securityDeposit) || 0), 0),
        depositRefunded: b.depositStatus === 'REFUNDED',
        // The rental runs from the day the EV was actually collected, so once the
        // hub has handed it over that is the date the rider is shown - not the
        // slot they booked, which may be days earlier.
        dateRange: (() => {
          const from = b.actualPickupAt || b.startDate;
          if (!from) return 'Today';
          const d = new Date(from);
          const time = b.actualPickupAt
            ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : (b.startTime || '10:00');
          return `${d.toLocaleDateString()} at ${time}`;
        })(),
        location: b.pickupLocation || 'Main Hub',
        plateNumber: b.assignedPlateNumber || null,
        // Cash on delivery bookings are unpaid until handover, so they sit with
        // the admin for approval and the rider needs to be told that.
        isCod: (b.paymentMethod || '').toUpperCase() === 'CASH',
        awaitingApproval: ['RESERVED', 'PENDING_VERIFICATION', 'PAYMENT_INITIATED'].includes(st),
      };
    });
  }, [userBookings]);

  const filteredBookings = useMemo(
    () => formattedList.filter((b) => b.tabCategory.toLowerCase() === activeTab.toLowerCase()),
    [formattedList, activeTab]
  );

  const getStatusIcon = (status) => {
    switch (status) {
      case "ACTIVE": return <Navigation size={14} className="text-[#D1FF42]" />;
      case "OVERDUE": return <AlertTriangle size={14} className="text-red-500" />;
      case "PENDING_RETURN": return <PackageCheck size={14} className="text-purple-500" />;
      case "CONFIRMED": return <CheckCircle2 size={14} className="text-emerald-500" />;
      case "COMPLETED": return <CheckCircle2 size={14} className="text-green-500" />;
      case "CANCELLED_BY_USER":
      case "CANCELLED_BY_ADMIN":
      case "CANCELLED": return <XCircle size={14} className="text-red-500" />;
      default: return <Clock size={14} className="text-amber-500" />;
    }
  };

  const getStatusBadgeColor = (status) => {
    switch (status) {
      case "ACTIVE": return "bg-blue-500/15 text-[#D1FF42] border-blue-100";
      case "OVERDUE": return "bg-red-500/15 text-red-400 border-red-200 font-bold";
      case "PENDING_RETURN": return "bg-purple-500/15 text-purple-400 border-purple-200 font-bold";
      case "CONFIRMED": return "bg-emerald-500/15 text-emerald-400 border-emerald-200 font-bold";
      case "COMPLETED": return "bg-green-500/15 text-green-400 border-green-100";
      case "CANCELLED_BY_USER":
      case "CANCELLED_BY_ADMIN":
      case "CANCELLED": return "bg-red-500/15 text-red-400 border-red-100";
      default: return "bg-amber-500/15 text-amber-400 border-amber-100";
    }
  };

  const formatStatusLabel = (status) => {
    if (status === 'CONFIRMED') return 'Ready for Pickup';
    if (status === 'PENDING_VERIFICATION' || status === 'RESERVED') return 'Waiting Approval';
    if (status === 'ACTIVE') return 'Trip Running';
    if (status === 'PENDING_RETURN') return 'Verifying Return';
    if (status === 'OVERDUE') return 'Overdue';
    return status.replace(/_/g, ' ');
  };

  const goToNavigation = (booking, type) => {
    const id = booking.raw._id || booking.raw.id || booking.raw.bookingId;
    navigate(`/user/navigation?type=${type}&bookingId=${id}`, { state: { booking: booking.raw } });
  };

  return (
    <div className="bg-app min-h-screen pb-24 font-sans relative">
      {/* Header Section */}
      <div className="bg-app-card px-5 pt-8 pb-4 shadow-[0_4px_20px_rgba(0,0,0,0.02)] relative z-10">
        <h1 className="text-[24px] font-bold text-app-text leading-tight">My Bookings</h1>
        <p className="text-[13px] text-app-subtle mt-1">Track your upcoming and past EV rides</p>

        {/* Tabs */}
        <div className="flex gap-3 overflow-x-auto no-scrollbar mt-6">
          {bookingTabs.map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`px-5 py-2.5 rounded-full text-[13px] font-bold whitespace-nowrap transition-all duration-300 ${
                activeTab === tab 
                  ? "bg-[#D1FF42] text-[#1A2230] shadow-md shadow-[#D1FF42]/20" 
                  : "bg-app-muted text-app-subtle hover:bg-gray-200"
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      {/* Bookings List */}
      <div className="p-4">
        {invoiceError && (
          <p className="mb-3 px-4 py-2 text-xs font-semibold text-red-400 bg-red-500/15 border border-red-200 rounded-xl">
            {invoiceError}
          </p>
        )}
        {loading ? (
          <div className="py-12 text-center text-app-subtle font-semibold">Loading your bookings...</div>
        ) : filteredBookings.length ? (
          <div className="space-y-4 mt-2">
            {filteredBookings.map((booking) => (
              <div 
                key={booking.id} 
                className="bg-app-card rounded-[20px] p-4 shadow-sm border border-app-border overflow-hidden relative"
              >
                {/* Header Row */}
                <div className="flex items-start justify-between mb-4">
                  <div>
                    <p className="text-[10px] font-bold text-app-subtle tracking-wider mb-1">
                      ID: {booking.id}
                    </p>
                    <h2 className="text-[16px] font-bold text-app-text">{booking.vehicleName}</h2>
                  </div>
                  <div className={`flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-bold ${getStatusBadgeColor(booking.status)}`}>
                    {getStatusIcon(booking.status)}
                    {formatStatusLabel(booking.status)}
                  </div>
                </div>

                {/* Details Grid */}
                <div className="grid grid-cols-1 gap-3 bg-app-muted rounded-xl p-3 mb-4">
                  <div className="flex items-start gap-2.5">
                    <Calendar size={14} className="text-app-subtle mt-0.5 shrink-0" />
                    <div>
                      <p className="text-[10px] font-bold text-app-subtle">Date & Time</p>
                      <p className="text-[12px] font-semibold text-app-text leading-snug">
                        {booking.dateRange}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <MapPin size={14} className="text-[#D1FF42] mt-0.5 shrink-0" />
                    <div>
                      <p className="text-[10px] font-bold text-app-subtle">Pickup & Drop-off</p>
                      <p className="text-[12px] font-semibold text-app-text leading-snug">
                        {booking.location}
                      </p>
                    </div>
                  </div>
                  {booking.plateNumber && (
                    <div className="flex items-start gap-2.5">
                      <KeyRound size={14} className="text-emerald-400 mt-0.5 shrink-0" />
                      <div>
                        <p className="text-[10px] font-bold text-app-subtle">Your EV (Plate No.)</p>
                        <p className="text-[13px] font-mono font-bold text-emerald-400 leading-snug">
                          {booking.plateNumber}
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {booking.isCod && booking.awaitingApproval && (
                  <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-400/40 bg-amber-500/10 p-3">
                    <Clock size={14} className="mt-0.5 shrink-0 animate-spin text-amber-400" style={{ animationDuration: '3s' }} />
                    <div>
                      <p className="text-[11px] font-bold text-amber-300">Booking in process — waiting for admin approval</p>
                      <p className="text-[11px] text-amber-200/80 leading-snug mt-0.5">
                        Cash on delivery — {formatCurrency(booking.amount).replace('.00', '')} is due at the hub.
                        You can collect the EV once the admin approves this booking.
                      </p>
                    </div>
                  </div>
                )}
                {booking.isCod && booking.status === 'CONFIRMED' && (
                  <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-emerald-400/40 bg-emerald-500/10 p-3">
                    <Banknote size={14} className="mt-0.5 shrink-0 text-emerald-400" />
                    <p className="text-[11px] text-emerald-300 leading-snug">
                      Approved — carry {formatCurrency(booking.amount).replace('.00', '')} in cash to the hub.
                    </p>
                  </div>
                )}

                {/* Footer / Actions */}
                {booking.deposit > 0 && (
                  <div className="mt-2 space-y-1.5 pt-3 border-t border-app-border text-[12px]">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-app-subtle">Rental amount</span>
                      <span className="font-bold text-app-text">{formatCurrency(booking.rentAmount).replace('.00', '')}</span>
                    </div>
                    <div className="flex items-start justify-between">
                      <div>
                        <span className="font-semibold text-app-subtle">Security deposit</span>
                        <p className="text-[10px] font-semibold text-emerald-400">
                          {booking.depositRefunded ? 'Refunded' : 'Refundable after completion'}
                        </p>
                      </div>
                      <span className="font-bold text-app-text">{formatCurrency(booking.deposit).replace('.00', '')}</span>
                    </div>
                  </div>
                )}

                <div className={`flex items-center justify-between ${booking.deposit > 0 ? 'mt-3' : 'mt-2 pt-4 border-t border-app-border'}`}>
                  <div>
                    <p className="text-[10px] font-bold text-app-subtle">Total Amount</p>
                    <p className="text-[16px] font-bold text-app-text">
                      {formatCurrency(booking.amount).replace('.00', '')}
                    </p>
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    {booking.status === "CONFIRMED" && (
                      <button
                        onClick={() => goToNavigation(booking, "pickup")}
                        className="px-4 py-2 flex items-center gap-1.5 text-[12px] font-bold text-white bg-emerald-600 rounded-xl hover:bg-emerald-700 transition-colors shadow-md"
                      >
                        <Navigation size={14} /> Navigate to Pickup
                      </button>
                    )}
                    {(booking.status === "ACTIVE" || booking.status === "OVERDUE") && (
                      <>
                        <button
                          onClick={() => goToNavigation(booking, "drop")}
                          className="px-4 py-2 flex items-center gap-1.5 text-[12px] font-bold text-white bg-purple-600 rounded-xl hover:bg-purple-700 transition-colors shadow-md"
                        >
                          <Navigation size={14} /> Navigate to Drop
                        </button>
                        <Link
                          to="/user/rental/active"
                          className="px-4 py-2 flex items-center gap-1.5 text-[12px] font-bold text-[#1A2230] bg-[#D1FF42] rounded-xl hover:bg-[#A9CF2A] transition-colors shadow-sm"
                        >
                          Track Ride <ArrowRight size={14} />
                        </Link>
                      </>
                    )}
                    {booking.status === "PENDING_RETURN" && (
                      <span className="px-4 py-2 flex items-center gap-1.5 text-[12px] font-bold text-purple-400 bg-purple-500/15 border border-purple-200 rounded-xl">
                        <Clock size={14} className="animate-spin" style={{ animationDuration: '3s' }} />
                        Awaiting hub verification
                      </span>
                    )}
                    {booking.status === "COMPLETED" && (
                      <>
                        <button
                          onClick={() => handleDownloadInvoice(booking, "BASE")}
                          disabled={downloadingInvoice === `${booking._id || booking.id}:BASE`}
                          className="px-4 py-2 flex items-center gap-1.5 text-[12px] font-bold text-app-text bg-app-card border border-app-border rounded-xl hover:bg-app-hover transition-colors disabled:opacity-50"
                        >
                          <Download size={14} />
                          {downloadingInvoice === `${booking._id || booking.id}:BASE` ? "Preparing..." : "Invoice"}
                        </button>
                        {/* An extension is billed by its own invoice, never added
                            to the one already issued for the rental. */}
                        {paidExtensions(booking).map((ext, idx) => {
                          const part = `EXT${idx + 1}`;
                          const key = `${booking._id || booking.id}:${part}`;
                          return (
                            <button
                              key={part}
                              onClick={() => handleDownloadInvoice(booking, part)}
                              disabled={downloadingInvoice === key}
                              title={ext.label || "Rental extension"}
                              className="px-4 py-2 flex items-center gap-1.5 text-[12px] font-bold text-app-text bg-app-card border border-app-border rounded-xl hover:bg-app-hover transition-colors disabled:opacity-50"
                            >
                              <Download size={14} />
                              {downloadingInvoice === key ? "Preparing..." : `Extension ${idx + 1} invoice`}
                            </button>
                          );
                        })}
                      </>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-8">
            <EmptyState
              actionLabel="Explore vehicles"
              description="You don't have any bookings in this tab yet. Reserve an EV to get started."
              onAction={() => window.location.href = "/user/vehicles"}
              title="No bookings found"
            />
          </div>
        )}
      </div>
    </div>
  );
};

export default BookingsPage;
