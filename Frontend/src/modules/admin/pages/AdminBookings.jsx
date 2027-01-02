import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import PageHeader from '@/shared/components/admin/PageHeader';
import StatusBadge from '@/shared/components/admin/StatusBadge';
import { Eye, Phone, Search, Filter, CheckCircle, Zap, X, Calendar, Layers, KeyRound, PackageCheck, Undo2, AlertTriangle, MapPin, BatteryCharging, Pencil, CalendarPlus, Banknote } from 'lucide-react';
import { Button } from '@/shared/components/ui/Button';
import Modal from '@/shared/components/ui/Modal';
import Pagination from '@/shared/components/ui/Pagination';
import { adminService } from '../services/adminService';
import RiderLocationMapModal from '../components/RiderLocationMapModal';
import EditBookingModal from '../components/EditBookingModal';
import ExtensionRequestsPanel from '../components/ExtensionRequestsPanel';
import SwapMonitorPanel, { BookingSwapsSection } from '../components/SwapMonitorPanel';
import { initSocket } from '@/services/socketService';
import { requestNotificationPermission, onForegroundMessage } from '@/config/firebase';
import { WriteOnly } from '../context/AdminAccessContext';

const BOOKINGS_POLL_INTERVAL_MS = 15000;
const NEEDS_APPROVAL_STATUSES = ['RESERVED', 'PENDING_VERIFICATION', 'PAYMENT_INITIATED'];

// A cash-on-delivery booking: the rider picked "Pay with Cash", so nothing has
// been collected yet and the booking cannot move until an admin approves it.
const isCodBooking = (booking) => (booking?.paymentMethod || '').toUpperCase() === 'CASH';
const isCodAwaitingApproval = (booking) =>
  isCodBooking(booking) && NEEDS_APPROVAL_STATUSES.includes(booking?.status);

// A deposit the rider chose to pay after pickup and still owes.
const isDepositOwed = (b) => Boolean(b?.depositPayLater) && !b?.depositPaidAt;
const fmtShortDate = (value) => (value
  ? new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
  : null);
const depositLabel = (b) => {
  const amount = `₹${b.securityDeposit || b.pricing?.securityDeposit || 0}`;
  if (!isDepositOwed(b)) return amount;
  const due = fmtShortDate(b.depositDueAt);
  return `${amount} · pay later${due ? ` (due ${due})` : ''}`;
};

// The list response no longer carries the multi-MB base64 KYC images (it was
// 15MB for 8 rows and timed out). Open the modal straight away from the row we
// already have, then pull the full record in for the document previews.
// Defined at module scope so all tables (AllBookingsTable, UpcomingPickupsTable, LiveRentalsTable) can use it.
const openDetail = async (row, setter) => {
  if (!row) return;
  setter(row);
  const targetId = row?.raw?._id || row?.raw?.id;
  if (!targetId) return;
  try {
    const full = await adminService.getBookingById(targetId);
    if (!full) return;
    setter((current) => {
      if (!current) return null;
      const currentRawId = current.raw?._id || current.raw?.id;
      if (currentRawId === targetId || current.id === row.id) {
        return {
          ...current,
          raw: {
            ...current.raw,
            ...full,
            kycDocuments: full.kycDocuments || current.raw?.kycDocuments,
          },
        };
      }
      return current;
    });
  } catch (err) {
    console.error("Failed to load booking details", err);
  }
};

export default function AdminBookings() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const ops = searchParams.get('ops');
  const depositStatus = searchParams.get('depositStatus');
  const statusParam = searchParams.get('status');
  
  // `late` stays a sub-view of Live Rentals; `overdue` is the tab of its own.
  const activeTab = ['live', 'late', 'returns', 'extensions', 'swaps'].includes(ops) ? 'live' : ops === 'pickups' ? 'pickups' : ops === 'cancelled' ? 'cancelled' : ops === 'cod' ? 'cod' : ops === 'overdue' ? 'overdue' : 'all';

  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [newBookingAlert, setNewBookingAlert] = useState(null);
  const [returnAlert, setReturnAlert] = useState(null);
  const [extensionAlert, setExtensionAlert] = useState(null);
  const [actionLoading, setActionLoading] = useState(null);
  const [pickupPromptBookingId, setPickupPromptBookingId] = useState(null);
  const [pickupPlateNumber, setPickupPlateNumber] = useState('');
  const [editingBooking, setEditingBooking] = useState(null);
  // IDs from the last fetch, so the poll can tell which bookings are new.
  const knownBookingIdsRef = useRef(null);

  const playNotificationSound = () => {
    try {
      const audio = new Audio('/sound/alert.mp3');
      audio.play().catch(e => console.warn("Audio playback prevented:", e));
    } catch (e) {
      console.warn("Audio playback warning:", e);
    }
  };

  // A silent fetch is a background poll: no loading spinner, and any booking we
  // have not seen before that is waiting on approval raises the new-order alert.
  const fetchAllBookings = async ({ silent = false } = {}) => {
    try {
      if (!silent) setLoading(true);
      const params = Object.fromEntries(searchParams.entries());
      delete params.ops;
      const data = await adminService.getBookings(params);
      const bookingList = Array.isArray(data) ? data : (data?.items || data?.bookings || data?.data || []);

      if (silent && knownBookingIdsRef.current) {
        const fresh = bookingList.filter(
          (b) => !knownBookingIdsRef.current.has(b._id || b.id) && NEEDS_APPROVAL_STATUSES.includes(b.status)
        );
        if (fresh.length > 0) {
          setNewBookingAlert(fresh[0]);
        }
      }
      knownBookingIdsRef.current = new Set(bookingList.map((b) => b._id || b.id));

      setBookings(bookingList);
    } catch (error) {
      console.error("Failed to fetch bookings", error);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  // Polling fallback for new orders in case the socket event is missed.
  useEffect(() => {
    const pollInterval = setInterval(() => {
      fetchAllBookings({ silent: true });
    }, BOOKINGS_POLL_INTERVAL_MS);
    return () => clearInterval(pollInterval);
  }, [searchParams]);

  useEffect(() => {
    fetchAllBookings();

    // ⚡ Socket.IO Real-time Listener
    const socket = initSocket();

    const handleNewBooking = (newBooking) => {
      console.log("⚡ [Socket] NEW_BOOKING received on Admin:", newBooking);
      playNotificationSound();
      setNewBookingAlert(newBooking);

      const idToMatch = newBooking._id || newBooking.id;
      knownBookingIdsRef.current?.add(idToMatch);
      setBookings((prev) => {
        const exists = prev.some((b) => (b._id || b.id) === idToMatch);
        if (exists) return prev;
        return [newBooking, ...prev];
      });
    };

    socket.on('NEW_BOOKING', handleNewBooking);

    const handleStatusUpdated = (updatedBooking) => {
      const targetId = updatedBooking._id || updatedBooking.id;
      setBookings((prev) =>
        prev.map((b) => ((b._id || b.id) === targetId ? { ...b, ...updatedBooking } : b))
      );
    };
    socket.on('BOOKING_STATUS_UPDATED', handleStatusUpdated);

    // A customer has dropped a vehicle and is waiting for verification.
    const handleReturnRequested = (payload) => {
      playNotificationSound();
      setReturnAlert(payload);
      fetchAllBookings();
    };
    socket.on('RETURN_REQUESTED', handleReturnRequested);

    // A rider extended their rental - online payment or cash (COD) to collect.
    const handleBookingExtended = (payload) => {
      playNotificationSound();
      setExtensionAlert(payload);
      fetchAllBookings({ silent: true });
    };
    socket.on('BOOKING_EXTENDED', handleBookingExtended);

    requestNotificationPermission();
    const unsubscribeFcm = onForegroundMessage((payload) => {
      console.log("🔥 [FCM] Foreground notification:", payload);
      playNotificationSound();
    });

    return () => {
      socket.off('NEW_BOOKING', handleNewBooking);
      socket.off('BOOKING_STATUS_UPDATED', handleStatusUpdated);
      socket.off('RETURN_REQUESTED', handleReturnRequested);
      socket.off('BOOKING_EXTENDED', handleBookingExtended);
      unsubscribeFcm();
    };
  }, [searchParams]);

  useEffect(() => {
    let soundInterval;
    if (newBookingAlert) {
      playNotificationSound(); // Play immediately
      // Keep ringing every 3 seconds until action is taken
      soundInterval = setInterval(() => {
        playNotificationSound();
      }, 3000);
    }
    return () => {
      if (soundInterval) clearInterval(soundInterval);
    };
  }, [newBookingAlert]);

  const handleApproveBooking = async (bookingId) => {
    try {
      setActionLoading(bookingId);
      const updated = await adminService.updateBookingStatus(bookingId, 'CONFIRMED');
      
      setBookings((prev) =>
        prev.map((b) => {
          const bId = b._id || b.id;
          if (bId === bookingId) {
            return { ...b, status: 'CONFIRMED', ...(updated || {}) };
          }
          return b;
        })
      );
      if (newBookingAlert && (newBookingAlert._id === bookingId || newBookingAlert.id === bookingId)) {
        setNewBookingAlert(null);
      }
      alert(`✅ Booking ${updated?.bookingId || bookingId} Approved Successfully! User can now start ride.`);
    } catch (error) {
      console.error("Failed to approve booking", error);
      alert(error.response?.data?.message || "Failed to approve booking.");
    } finally {
      setActionLoading(null);
    }
  };

  const handleRejectBooking = async (bookingId) => {
    try {
      setActionLoading(bookingId);
      const updated = await adminService.updateBookingStatus(bookingId, 'CANCELLED_BY_ADMIN');
      
      setBookings((prev) =>
        prev.map((b) => {
          const bId = b._id || b.id;
          if (bId === bookingId) {
            return { ...b, status: 'CANCELLED_BY_ADMIN', ...(updated || {}) };
          }
          return b;
        })
      );
      if (newBookingAlert && (newBookingAlert._id === bookingId || newBookingAlert.id === bookingId)) {
        setNewBookingAlert(null);
      }
      alert(`Booking Rejected successfully.`);
    } catch (error) {
      console.error("Failed to reject booking", error);
      alert(error.response?.data?.message || "Failed to reject booking.");
    } finally {
      setActionLoading(null);
    }
  };

  // Applies a lifecycle action and folds the returned booking back into the list.
  const runBookingAction = async (bookingId, action, successMessage) => {
    try {
      setActionLoading(bookingId);
      const updated = await action();

      setBookings((prev) =>
        prev.map((b) => ((b._id || b.id) === bookingId ? { ...b, ...(updated || {}) } : b))
      );
      if (returnAlert && (returnAlert._id === bookingId || returnAlert.id === bookingId)) {
        setReturnAlert(null);
      }
      alert(successMessage(updated));
      return updated;
    } catch (error) {
      console.error('Booking action failed', error);
      alert(error.response?.data?.message || 'Action failed. Please try again.');
      return null;
    } finally {
      setActionLoading(null);
    }
  };

  // Step 4: customer is at the hub with the EV in hand -> starts the trip timer.
  const handleConfirmPickup = (bookingId) => {
    setPickupPromptBookingId(bookingId);
    setPickupPlateNumber('');
  };

  const submitPickup = () => {
    if (!pickupPlateNumber.trim()) {
      alert("Plate / Registration number is required to start the trip.");
      return;
    }

    const bookingId = pickupPromptBookingId;
    const plateNo = pickupPlateNumber.trim().toUpperCase();
    
    setPickupPromptBookingId(null);
    setPickupPlateNumber('');

    runBookingAction(
      bookingId,
      () => adminService.confirmPickup(bookingId, { assignedPlateNumber: plateNo }),
      (updated) => `Pickup confirmed. Trip timer started for vehicle ${plateNo}.`
    );
  };

  // Step 9: EV is physically back -> closes the rental and frees the vehicle.
  const handleConfirmReturn = (bookingId) =>
    runBookingAction(
      bookingId,
      () => adminService.confirmReturn(bookingId),
      (updated) => {
        const lateFee = updated?.lateFee || 0;
        return lateFee > 0
          ? `Return verified for ${updated?.bookingId || bookingId}. Rental completed with a late fee of Rs ${lateFee}.`
          : `Return verified for ${updated?.bookingId || bookingId}. Rental completed.`;
      }
    );

  // The claimed drop-off could not be verified -> trip keeps running.
  const handleRejectReturn = (bookingId) =>
    runBookingAction(
      bookingId,
      () => adminService.rejectReturn(bookingId),
      (updated) => `Return rejected for ${updated?.bookingId || bookingId}. The trip is running again.`
    );

  const handleTabChange = (tabKey) => {
    if (tabKey === 'all') {
      setSearchParams({});
    } else {
      setSearchParams({ ops: tabKey });
    }
  };

  const allCount = bookings.length;
  const liveCount = bookings.filter(b => ['ACTIVE', 'OVERDUE', 'PENDING_RETURN'].includes(b.status)).length;
  const pickupsCount = bookings.filter(b => !b.status || ['PENDING', 'CONFIRMED', 'RESERVED', 'PENDING_VERIFICATION'].includes(b.status)).length;
  const awaitingReturnCount = bookings.filter(b => b.status === 'PENDING_RETURN').length;
  const awaitingHandoverCount = bookings.filter(b => b.status === 'CONFIRMED').length;
  const cancelledCount = bookings.filter(b => ['CANCELLED', 'CANCELLED_BY_USER', 'CANCELLED_BY_ADMIN', 'CANCELLED_BY_SYSTEM', 'REJECTED', 'RESERVATION_EXPIRED'].includes(b.status)).length;
  // EVs that are past their deadline and still out. The late fee is projected
  // server-side off the admin's settings; it is only charged on the return.
  const overdueBookings = bookings.filter(b => b.status === 'OVERDUE');
  const overdueCount = overdueBookings.length;
  const projectedLateFeeTotal = overdueBookings.reduce((sum, b) => sum + (b.projectedLateFee || 0), 0);
  const codRequests = bookings.filter(isCodAwaitingApproval);
  const codCount = codRequests.length;

  return (
    <div className="space-y-6 pb-8 max-w-[1600px] mx-auto">
      <PageHeader 
        title="Bookings & Reservations"
        description="Review incoming customer bookings and click Approve to allow customers to start their EV ride."
        actions={
          <div className="flex gap-3">
            <Button variant="outline" onClick={fetchAllBookings} className="flex items-center gap-2 bg-white text-gray-700">
              Refresh List
            </Button>
          </div>
        }
      />
      
      {/* Live Booking Alert Banner */}
      {newBookingAlert && (
        <div className="bg-emerald-600 text-white p-4 rounded-xl shadow-lg flex flex-col md:flex-row md:items-center justify-between border border-emerald-500 gap-4 animate-bounce">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-emerald-700 rounded-lg">
              <Zap className="h-6 w-6 text-yellow-300 fill-yellow-300 animate-pulse" />
            </div>
            <div>
              <p className="font-bold text-sm tracking-wide text-yellow-300">
                {isCodBooking(newBookingAlert)
                  ? '💵 NEW COD BOOKING — WAITING FOR YOUR APPROVAL!'
                  : '⚡ NEW BOOKING WAITING FOR APPROVAL!'}
              </p>
              <p className="text-xs text-emerald-100 mt-1">
                Booking ID: <span className="font-mono font-bold bg-emerald-700 px-1.5 py-0.5 rounded">{newBookingAlert.bookingId || newBookingAlert._id}</span> | Vehicle: <span className="font-semibold">{newBookingAlert.vehicle?.name || 'EV Scooter'}</span> | User: <span className="font-semibold">{newBookingAlert.user?.fullName || 'Customer'}</span>
                {isCodBooking(newBookingAlert) && (
                  <span className="ml-2 inline-flex items-center gap-1 rounded bg-amber-400 px-1.5 py-0.5 font-bold text-amber-950">
                    CASH ₹{newBookingAlert.totalAmount || newBookingAlert.amount || 0} TO COLLECT AT HUB
                  </span>
                )}
              </p>
            </div>
          </div>
          
          <div className="flex items-center gap-3 self-end md:self-auto">
            <WriteOnly>
              <button
                onClick={() => handleApproveBooking(newBookingAlert._id || newBookingAlert.id)}
                disabled={actionLoading === (newBookingAlert._id || newBookingAlert.id)}
                className="bg-white text-emerald-700 font-bold px-4 py-2 rounded-lg text-sm shadow-md hover:bg-emerald-50 transition-colors disabled:opacity-50"
              >
                {actionLoading === (newBookingAlert._id || newBookingAlert.id) ? 'Processing...' : 'Approve'}
              </button>
            </WriteOnly>
            <WriteOnly>
              <button
                onClick={() => handleRejectBooking(newBookingAlert._id || newBookingAlert.id)}
                disabled={actionLoading === (newBookingAlert._id || newBookingAlert.id)}
                className="bg-red-500 text-white font-bold px-4 py-2 rounded-lg text-sm shadow-md hover:bg-red-600 transition-colors disabled:opacity-50"
              >
                Reject
              </button>
            </WriteOnly>
            <button 
              onClick={() => setNewBookingAlert(null)}
              className="p-2 hover:bg-emerald-700 rounded-lg text-emerald-100 hover:text-white transition-colors border border-emerald-500"
              title="Dismiss Alert"
            >
              <X size={18} />
            </button>
          </div>
        </div>
      )}

      {/* Return Verification Alert Banner */}
      {returnAlert && (
        <div className="bg-purple-700 text-white p-4 rounded-xl shadow-lg flex flex-col md:flex-row md:items-center justify-between border border-purple-500 gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-purple-800 rounded-lg">
              <PackageCheck className="h-6 w-6 text-yellow-300 animate-pulse" />
            </div>
            <div>
              <p className="font-bold text-sm tracking-wide text-yellow-300">📦 VEHICLE RETURNED — VERIFICATION NEEDED!</p>
              <p className="text-xs text-purple-100 mt-1">
                Booking ID: <span className="font-mono font-bold bg-purple-800 px-1.5 py-0.5 rounded">{returnAlert.bookingId || returnAlert.id}</span> — check the EV and confirm the return to close the rental.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 self-end md:self-auto">
            <button
              onClick={() => handleTabChange('live')}
              className="bg-white text-purple-700 font-bold px-4 py-2 rounded-lg text-sm shadow-md hover:bg-purple-50 transition-colors"
            >
              Open Live Rentals
            </button>
            <button
              onClick={() => setReturnAlert(null)}
              className="p-2 hover:bg-purple-800 rounded-lg text-purple-100 hover:text-white transition-colors border border-purple-500"
              title="Dismiss Alert"
            >
              <X size={18} />
            </button>
          </div>
        </div>
      )}

      {extensionAlert && (
        <div className={`${extensionAlert.paymentMode === 'CASH' ? 'bg-amber-600 border-amber-500' : 'bg-green-700 border-green-500'} text-white p-4 rounded-xl shadow-lg flex flex-col md:flex-row md:items-center justify-between border gap-4`}>
          <div className="flex items-center gap-3">
            <div className="p-2 bg-black/15 rounded-lg">
              <CalendarPlus className="h-6 w-6 text-yellow-200 animate-pulse" />
            </div>
            <div>
              <p className="font-bold text-sm tracking-wide text-yellow-200">
                {extensionAlert.paymentMode === 'CASH'
                  ? '💵 RENTAL EXTENDED — CASH (COD) TO COLLECT'
                  : '💳 RENTAL EXTENDED — PAID ONLINE'}
              </p>
              <p className="text-xs text-white/90 mt-1">
                {extensionAlert.customerName || 'A customer'} extended booking{' '}
                <span className="font-mono font-bold bg-black/20 px-1.5 py-0.5 rounded">{extensionAlert.bookingId || extensionAlert.id}</span>{' '}
                with the {extensionAlert.planName} (+{extensionAlert.durationDays} days, ₹{extensionAlert.amount})
                {extensionAlert.paymentMode === 'CASH' ? ' — collect the cash at the hub.' : ' — payment received online.'}
              </p>
            </div>
          </div>

          <button
            onClick={() => setExtensionAlert(null)}
            className="self-end md:self-auto p-2 hover:bg-black/15 rounded-lg text-white/80 hover:text-white transition-colors border border-white/30"
            title="Dismiss Alert"
          >
            <X size={18} />
          </button>
        </div>
      )}

      {/* Active Filter Banner */}
      {(depositStatus || statusParam) && (
        <div className="flex items-center justify-between bg-blue-50 border border-blue-200 text-blue-900 px-4 py-3 rounded-xl text-sm font-medium">
          <div className="flex items-center gap-2">
            <Filter size={16} className="text-blue-600" />
            <span>
              Active Filter: <strong>{depositStatus === 'pending_collection' ? 'Deposit Collection Pending' : depositStatus === 'pay_later_due' ? 'Deposit Pay Later - Unpaid' : statusParam === 'pending_approval' ? 'Pending Approval' : (depositStatus || statusParam)}</strong> ({bookings.length} found)
            </span>
          </div>
          <button 
            onClick={() => setSearchParams({})}
            className="text-xs bg-blue-200 hover:bg-gray-200 text-blue-900 px-3 py-1 rounded-lg font-bold transition"
          >
            Clear Filter
          </button>
        </div>
      )}

      {/* Tabs Bar */}
      <div className="flex gap-3 border-b border-gray-200 pb-3">
        <button
          onClick={() => handleTabChange('all')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
            activeTab === 'all'
              ? 'bg-gray-900 text-white shadow-md'
              : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
          }`}
        >
          <Layers size={16} />
          All Bookings ({allCount})
        </button>

        <button
          onClick={() => handleTabChange('pickups')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
            activeTab === 'pickups'
              ? 'bg-orange-600 text-white shadow-md'
              : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
          }`}
        >
          <Calendar size={16} />
          Upcoming Pickups ({pickupsCount})
          {awaitingHandoverCount > 0 && (
            <span className="ml-1 rounded-full bg-white px-2 py-0.5 text-[11px] font-black text-orange-600">
              {awaitingHandoverCount} to hand over
            </span>
          )}
        </button>

        <button
          onClick={() => handleTabChange('live')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
            activeTab === 'live'
              ? 'bg-emerald-600 text-white shadow-md'
              : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
          }`}
        >
          <Zap size={16} />
          Live Active Rentals ({liveCount})
          {awaitingReturnCount > 0 && (
            <span className="ml-1 rounded-full bg-white px-2 py-0.5 text-[11px] font-black text-purple-700">
              {awaitingReturnCount} to verify
            </span>
          )}
        </button>

        <button
          onClick={() => handleTabChange('overdue')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
            activeTab === 'overdue'
              ? 'bg-red-600 text-white shadow-md'
              : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
          }`}
        >
          <AlertTriangle size={16} />
          Overdue ({overdueCount})
          {overdueCount > 0 && activeTab !== 'overdue' && (
            <span className="ml-1 rounded-full bg-red-500 px-2 py-0.5 text-[11px] font-black text-white animate-pulse">
              EV not back
            </span>
          )}
        </button>

        <button
          onClick={() => handleTabChange('cod')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
            activeTab === 'cod'
              ? 'bg-amber-600 text-white shadow-md'
              : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
          }`}
        >
          <Banknote size={16} />
          COD Requests ({codCount})
          {codCount > 0 && activeTab !== 'cod' && (
            <span className="ml-1 rounded-full bg-amber-500 px-2 py-0.5 text-[11px] font-black text-white animate-pulse">
              needs approval
            </span>
          )}
        </button>

        <button
          onClick={() => handleTabChange('cancelled')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
            activeTab === 'cancelled'
              ? 'bg-red-600 text-white shadow-md'
              : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
          }`}
        >
          <X size={16} />
          Cancelled Bookings ({cancelledCount})
        </button>
      </div>

      {/* Render tables */}
      {loading ? (
        <div className="p-12 text-center text-gray-500 font-medium">Loading bookings...</div>
      ) : activeTab === 'all' ? (
        <AllBookingsTable
          allBookings={bookings}
          onApprove={handleApproveBooking}
          onReject={handleRejectBooking}
          onConfirmPickup={handleConfirmPickup}
          actionLoading={actionLoading}
          onEdit={setEditingBooking}
        />
      ) : activeTab === 'live' ? (
        <LiveRentalsTable
          allBookings={bookings}
          ops={ops}
          onSelectOps={(newOps) => setSearchParams({ ops: newOps })}
          onConfirmReturn={handleConfirmReturn}
          onRejectReturn={handleRejectReturn}
          actionLoading={actionLoading}
          onEdit={setEditingBooking}
          onDataChanged={() => fetchAllBookings({ silent: true })}
        />
      ) : activeTab === 'overdue' ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
            <p className="font-bold flex items-center gap-2">
              <AlertTriangle size={16} className="text-red-700" />
              Overdue rentals — the deadline has passed and the EV is still out
            </p>
            <p className="mt-1 text-xs text-red-800">
              {overdueCount === 0
                ? 'Nothing is overdue right now.'
                : `${overdueCount} ${overdueCount === 1 ? 'rental is' : 'rentals are'} past the return time`
                  + (projectedLateFeeTotal > 0 ? `, with Rs ${projectedLateFeeTotal} in late fees running so far` : '')
                  + '. Call the rider, or ask for their live location. The late fee is charged when the return is confirmed, and a rider who extends clears the overdue by buying more time.'}
            </p>
          </div>
          {/* The same table the live rentals use, held to the overdue ones: the
              trip clock, the running late fee and the return actions are what
              an overdue rental is worked on with. */}
          <LiveRentalsTable
            allBookings={overdueBookings}
            ops="late"
            showSubTabs={false}
            onConfirmReturn={handleConfirmReturn}
            onRejectReturn={handleRejectReturn}
            actionLoading={actionLoading}
            onEdit={setEditingBooking}
            onDataChanged={() => fetchAllBookings({ silent: true })}
          />
        </div>
      ) : activeTab === 'cod' ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <p className="font-bold flex items-center gap-2">
              <Banknote size={16} className="text-amber-700" />
              Cash on Delivery (COD) approval requests
            </p>
            <p className="mt-1 text-xs text-amber-800">
              These riders chose to pay cash at the hub. Nothing has been collected yet and the
              customer is seeing "Waiting for admin approval" until you decide. Approving the
              booking lets them come and collect the EV — the cash is collected at handover.
            </p>
          </div>
          {codCount === 0 ? (
            <div className="rounded-xl border border-gray-200 bg-white p-12 text-center text-gray-500 font-medium">
              No COD bookings are waiting for approval right now.
            </div>
          ) : (
            <AllBookingsTable
              allBookings={codRequests}
              onApprove={handleApproveBooking}
              onReject={handleRejectBooking}
              onConfirmPickup={handleConfirmPickup}
              actionLoading={actionLoading}
              onEdit={setEditingBooking}
            />
          )}
        </div>
      ) : activeTab === 'cancelled' ? (
        <AllBookingsTable
          allBookings={bookings.filter(b => ['CANCELLED', 'CANCELLED_BY_USER', 'CANCELLED_BY_ADMIN', 'CANCELLED_BY_SYSTEM', 'REJECTED', 'RESERVATION_EXPIRED'].includes(b.status))}
          onApprove={handleApproveBooking}
          onReject={handleRejectBooking}
          onConfirmPickup={handleConfirmPickup}
          actionLoading={actionLoading}
          onEdit={setEditingBooking}
        />
      ) : (
        <UpcomingPickupsTable
          allBookings={bookings}
          onApprove={handleApproveBooking}
          onReject={handleRejectBooking}
          onConfirmPickup={handleConfirmPickup}
          actionLoading={actionLoading}
          onEdit={setEditingBooking}
        />
      )}

      <EditBookingModal
        booking={editingBooking}
        onClose={() => setEditingBooking(null)}
        onSaved={() => fetchAllBookings({ silent: true })}
      />

      {/* Custom Modal for Pickup Plate Number */}
      <Modal 
        isOpen={!!pickupPromptBookingId} 
        onClose={() => {
          setPickupPromptBookingId(null);
          setPickupPlateNumber('');
        }} 
        title="Confirm Pickup"
        size="sm"
      >
        <div className="space-y-4 pt-2">
          <p className="text-sm text-gray-600 font-medium">
            Please enter the Plate / Registration Number of the EV being handed over:
          </p>
          <input
            type="text"
            className="w-full px-4 py-2.5 rounded-xl border border-gray-300 focus:ring-2 focus:ring-blue-500 focus:border-blue-600 font-mono text-gray-900 uppercase shadow-sm"
            placeholder="e.g. MH 01 AB 1234"
            value={pickupPlateNumber}
            onChange={(e) => setPickupPlateNumber(e.target.value)}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitPickup();
            }}
          />
          <div className="flex justify-end gap-3 pt-4 border-t border-gray-100 mt-6">
            <Button
              variant="outline"
              className="text-gray-600 bg-gray-50 border-gray-200"
              onClick={() => {
                setPickupPromptBookingId(null);
                setPickupPlateNumber('');
              }}
            >
              Cancel
            </Button>
            <Button
              className="bg-blue-600 hover:bg-[#143d27] text-white font-bold px-6"
              onClick={submitPickup}
            >
              Confirm & Start Trip
            </Button>
          </div>
        </div>
      </Modal>

    </div>
  );
}

// --- ALL BOOKINGS TABLE ---
function AllBookingsTable({ allBookings, onApprove, onReject, onConfirmPickup, actionLoading, onEdit }) {
  const [selectedBooking, setSelectedBooking] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const formattedBookings = allBookings.map(b => ({
    raw: b,
    id: b.bookingId || (typeof b._id === 'string' ? b._id.substring(0, 12).toUpperCase() : 'EVR-NEW'),
    user: { name: b.user?.fullName || 'Customer', phone: b.user?.phone || '-' },
    scooty: { name: b.vehicle?.name || 'EV Scooter', reg: b.vehicle?.registrationNumber || b.vehicle?.plateNumber || '-' },
    pickup: { 
      date: b.startDate ? new Date(b.startDate).toLocaleDateString() : (b.createdAt ? new Date(b.createdAt).toLocaleDateString() : '-'),
      time: b.startTime ? (typeof b.startTime === 'string' && b.startTime.includes(':') ? b.startTime : new Date(b.startTime).toLocaleTimeString()) : '-',
      location: b.pickupLocation || b.zone?.name || 'Main Hub' 
    },
    financials: { 
      amount: `₹${b.totalAmount || b.amount || b.pricing?.total || 0}`, 
      deposit: depositLabel(b),
      status: b.depositStatus || b.paymentStatus || 'Pending' 
    },
    isCod: isCodBooking(b),
    status: b.status || 'RESERVED'
  }));

  const searchFiltered = formattedBookings.filter(r => 
    r.id.toLowerCase().includes(searchTerm.toLowerCase()) || 
    r.user.name.toLowerCase().includes(searchTerm.toLowerCase()) || 
    r.user.phone.includes(searchTerm) ||
    r.scooty.name.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const paginatedList = searchFiltered.slice((page - 1) * pageSize, page * pageSize);

  return (
    <div className="space-y-4">
      <div className="bg-white p-2 rounded-xl border border-gray-100 shadow-sm flex items-center px-4">
        <Search className="text-gray-400 mr-3" size={20} />
        <input 
          type="text" 
          placeholder="Search by Booking ID, Customer Name, Phone, or Vehicle..." 
          className="w-full bg-transparent border-none outline-none text-gray-700 py-2"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-x-auto">
        <table className="w-full text-left border-collapse whitespace-nowrap">
          <thead>
            <tr className="bg-gray-800 text-sm text-white">
              <th className="px-6 py-4">Booking Info</th>
              <th className="px-6 py-4">Customer Info</th>
              <th className="px-6 py-4">Vehicle Details</th>
              <th className="px-6 py-4">Pickup Timing & Location</th>
              <th className="px-6 py-4">Financials</th>
              <th className="px-6 py-4 text-center">Admin Approval</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            {paginatedList.map((item) => {
              const bId = item.raw._id || item.raw.id;
              const isNeedsApproval = item.status === 'RESERVED' || item.status === 'PENDING_VERIFICATION' || item.status === 'PAYMENT_INITIATED';
              const isAwaitingHandover = item.status === 'CONFIRMED';
              const isCancelled = ['CANCELLED', 'CANCELLED_BY_USER', 'CANCELLED_BY_ADMIN', 'CANCELLED_BY_SYSTEM', 'REJECTED', 'RESERVATION_EXPIRED'].includes(item.status);
              const isApproved = item.status === 'CONFIRMED' || item.status === 'ACTIVE' || item.status === 'COMPLETED';
              const isLoadingThis = actionLoading === bId;

              return (
                <tr key={item.id} className="hover:bg-gray-100/30 transition-colors divide-x divide-gray-200">
                  <td className="px-6 py-4">
                    <div className="font-bold text-gray-900 font-mono">{item.id}</div>
                    <div className="mt-1">
                      <StatusBadge status={item.status} />
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="font-semibold text-gray-900">{item.user.name}</div>
                    <div className="text-sm text-gray-500">{item.user.phone}</div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="font-semibold text-gray-900">{item.scooty.name}</div>
                    <div className="text-sm text-gray-500 bg-gray-100 inline-block px-2 py-0.5 rounded mt-1 font-mono">{item.scooty.reg}</div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="text-sm">
                      <span className="font-semibold text-gray-900 block">{item.pickup.date} at {item.pickup.time}</span>
                      <span className="text-gray-500 block mt-1">{item.pickup.location}</span>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="text-sm text-gray-900">Total: <span className="font-bold">{item.financials.amount}</span></div>
                    <div className="text-xs text-gray-500">Deposit: {item.financials.deposit}</div>
                    {item.isCod && (
                      <div className="mt-1 inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-extrabold text-amber-800">
                        <Banknote size={12} /> COD — collect at hub
                      </div>
                    )}
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center justify-center gap-2">
                      {isNeedsApproval ? (
                        <>
                          <WriteOnly>
                            <button
                              title="Approve Booking"
                              className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl shadow-md transition-all active:scale-95 disabled:opacity-50"
                              onClick={() => onApprove(bId)}
                              disabled={isLoadingThis}
                            >
                              <CheckCircle size={16} />
                              {isLoadingThis ? 'Approving...' : 'Approve'}
                            </button>
                          </WriteOnly>
                          <WriteOnly>
                            <button
                              title="Reject Booking"
                              className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-xl transition-all active:scale-95 disabled:opacity-50"
                              onClick={() => {
                                if (window.confirm("Are you sure you want to reject this booking?")) {
                                  onReject(bId);
                                }
                              }}
                              disabled={isLoadingThis}
                            >
                              <X size={16} />
                              Reject
                            </button>
                          </WriteOnly>
                        </>
                      ) : isAwaitingHandover ? (
                        <WriteOnly>
                          <button
                            title="Customer has collected the EV - start the trip timer"
                            className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-[#143d27] rounded-xl shadow-md transition-all active:scale-95 disabled:opacity-50"
                            onClick={() => onConfirmPickup(bId)}
                            disabled={isLoadingThis}
                          >
                            <KeyRound size={16} />
                            {isLoadingThis ? 'Starting trip...' : 'Confirm Pickup & Start Trip'}
                          </button>
                        </WriteOnly>
                      ) : isCancelled ? (
                        <span className="inline-flex items-center gap-1 px-3 py-1 bg-red-50 text-red-700 border border-red-200 rounded-lg text-xs font-extrabold">
                          <X size={14} /> Cancelled
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-3 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg text-xs font-extrabold">
                          <CheckCircle size={14} /> Handed over
                        </span>
                      )}

                      <WriteOnly>
                        <button
                          title="Edit Booking"
                          aria-label="Edit Booking"
                          className="p-2 text-gray-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-colors"
                          onClick={() => onEdit?.(item.raw)}
                        >
                          <Pencil size={18} />
                        </button>
                      </WriteOnly>
                      <button 
                        title="View Details" 
                        aria-label="View Details"
                        className="p-2 text-gray-400 hover:text-[#143d27] hover:bg-gray-100 rounded-lg transition-colors"
                        onClick={() => openDetail(item, setSelectedBooking)}
                      >
                        <Eye size={18} />
                      </button>
                      {item.user.phone && item.user.phone !== '-' && (
                        <a 
                          href={`tel:${item.user.phone}`}
                          title={`Call ${item.user.phone}`}
                          className="p-2 text-gray-400 hover:text-green-600 hover:bg-green-50 rounded-lg transition-colors"
                        >
                          <Phone size={18} />
                        </a>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {searchFiltered.length === 0 && (
              <tr>
                <td colSpan="6" className="px-6 py-12 text-center text-gray-500">
                  No bookings found matching your search.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <div className="px-6 py-4 bg-gray-50 border-t border-gray-100">
          <Pagination 
            page={page}
            totalPages={Math.ceil(searchFiltered.length / pageSize) || 1}
            total={searchFiltered.length}
            pageSize={pageSize}
            onPageChange={(p) => setPage(p)}
            onPageSizeChange={(s) => { setPageSize(s); setPage(1); }}
          />
        </div>
      </div>

      <Modal 
        isOpen={!!selectedBooking} 
        onClose={() => setSelectedBooking(null)} 
        title={selectedBooking ? `Booking Details - ${selectedBooking.id}` : ''}
        size="md"
      >
        {selectedBooking && (
          <div className="space-y-4 text-base text-gray-700">
            <div className="grid grid-cols-2 gap-4">
              <div><strong className="text-gray-900 block">Customer</strong> {selectedBooking.user.name} <br/> <span className="text-sm text-gray-500">{selectedBooking.user.phone}</span></div>
              <div><strong className="text-gray-900 block">Vehicle</strong> {selectedBooking.scooty.name} <br/> <span className="text-sm text-gray-500">{selectedBooking.scooty.reg}</span></div>
            </div>
            <div className="bg-gray-50 p-4 rounded-xl border border-gray-100">
              <div className="mb-2"><strong className="text-gray-900">Pickup:</strong> {selectedBooking.pickup.date} at {selectedBooking.pickup.time} ({selectedBooking.pickup.location})</div>
              <div><strong className="text-gray-900">Status:</strong> <StatusBadge status={selectedBooking.status} /></div>
            </div>

            {selectedBooking.raw.kycDocuments && (selectedBooking.raw.kycDocuments.aadharFile || selectedBooking.raw.kycDocuments.licenseFile) && (
              <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
                <strong className="text-gray-900 block mb-3">KYC Documents</strong>
                <div className="flex gap-4 overflow-x-auto pb-2">
                  {selectedBooking.raw.kycDocuments.aadharFile && (
                    <div className="flex-shrink-0 cursor-pointer hover:opacity-80 transition" onClick={() => {
                        const w = window.open();
                        w.document.write(`<img src="${selectedBooking.raw.kycDocuments.aadharFile}" style="max-width: 100%;">`);
                      }}>
                      <p className="text-xs font-bold text-gray-500 mb-1">Aadhar Card</p>
                      <img src={selectedBooking.raw.kycDocuments.aadharFile} alt="Aadhar" className="h-24 object-cover rounded-lg border border-gray-200" />
                    </div>
                  )}
                  {selectedBooking.raw.kycDocuments.licenseFile && (
                    <div className="flex-shrink-0 cursor-pointer hover:opacity-80 transition" onClick={() => {
                        const w = window.open();
                        w.document.write(`<img src="${selectedBooking.raw.kycDocuments.licenseFile}" style="max-width: 100%;">`);
                      }}>
                      <p className="text-xs font-bold text-gray-500 mb-1">Driving License</p>
                      <img src={selectedBooking.raw.kycDocuments.licenseFile} alt="License" className="h-24 object-cover rounded-lg border border-gray-200" />
                    </div>
                  )}
                  {selectedBooking.raw.kycDocuments.userPhotoFile && (
                    <div className="flex-shrink-0 cursor-pointer hover:opacity-80 transition" onClick={() => {
                        const w = window.open();
                        w.document.write(`<img src="${selectedBooking.raw.kycDocuments.userPhotoFile}" style="max-width: 100%;">`);
                      }}>
                      <p className="text-xs font-bold text-gray-500 mb-1">User Photo</p>
                      <img src={selectedBooking.raw.kycDocuments.userPhotoFile} alt="User Photo" className="h-24 object-cover rounded-lg border border-gray-200" />
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="flex justify-between items-center bg-blue-50/50 p-4 rounded-xl border border-blue-100">
              <div><strong className="text-gray-900 block">Amount</strong> <span className="text-lg font-bold">{selectedBooking.financials.amount}</span></div>
              <div className="text-right"><strong className="text-gray-900 block">Deposit</strong> {selectedBooking.financials.deposit}</div>
            </div>

            {(selectedBooking.status === 'RESERVED' || selectedBooking.status === 'PENDING_VERIFICATION' || selectedBooking.status === 'PAYMENT_INITIATED') && (
              <WriteOnly>
                <Button 
                  className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 text-base shadow-lg"
                  onClick={() => {
                    onApprove(selectedBooking.raw._id || selectedBooking.raw.id);
                    setSelectedBooking(null);
                  }}
                >
                  <CheckCircle className="mr-2" size={20} /> Approve Booking Now
                </Button>
              </WriteOnly>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

const fmtDateTime = (value) => {
  if (!value) return '-';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '-' : d.toLocaleString();
};

// --- LIVE RENTALS TABLE ---
// `showSubTabs` is off on the Overdue tab, where the rows are already held to
// the overdue rentals and the live sub-views would only lead back out of it.
function LiveRentalsTable({ allBookings, ops, onSelectOps, onConfirmReturn, onRejectReturn, actionLoading, onEdit, onDataChanged, showSubTabs = true }) {
  const [selectedRental, setSelectedRental] = useState(null);
  const [collectingDeposit, setCollectingDeposit] = useState(false);

  // The rider deferred the deposit and has handed it over in cash at the hub.
  const handleCollectDeposit = async (rental) => {
    const targetId = rental?.raw?._id || rental?.raw?.id;
    if (!targetId || collectingDeposit) return;
    if (!window.confirm(`Mark the ₹${rental.raw?.securityDeposit || 0} security deposit for ${rental.id} as collected in cash?`)) return;
    try {
      setCollectingDeposit(true);
      await adminService.collectDepositInCash(targetId);
      setSelectedRental(null);
      onDataChanged?.();
    } catch (err) {
      alert(err?.response?.data?.message || 'Could not record the deposit');
    } finally {
      setCollectingDeposit(false);
    }
  };
  const [searchTerm, setSearchTerm] = useState("");
  // bookingId -> { lat, lng, accuracy, updatedAt } reported back over the socket
  const [liveLocations, setLiveLocations] = useState({});
  // bookingId -> { status: 'waiting' | 'received' | 'timeout' | 'error', notice }
  const [locationState, setLocationState] = useState({});
  const [mapBookingId, setMapBookingId] = useState(null);
  const locationTimersRef = useRef({});

  useEffect(() => {
    const socket = initSocket();
    const handleLocationUpdated = (payload) => {
      if (!payload?.bookingId) return;
      clearTimeout(locationTimersRef.current[payload.bookingId]);
      setLiveLocations((prev) => ({ ...prev, [payload.bookingId]: payload }));
      setLocationState((prev) => ({
        ...prev,
        [payload.bookingId]: { status: 'received', notice: 'Live location received from the rider.' },
      }));
    };
    socket.on('LOCATION_UPDATED', handleLocationUpdated);
    const timers = locationTimersRef.current;
    return () => {
      socket.off('LOCATION_UPDATED', handleLocationUpdated);
      Object.values(timers).forEach(clearTimeout);
    };
  }, []);

  const handleRequestLocation = async (bookingId) => {
    setMapBookingId(bookingId);
    setLocationState((prev) => ({ ...prev, [bookingId]: { status: 'waiting', notice: null } }));
    clearTimeout(locationTimersRef.current[bookingId]);
    // The rider's phone may be off, offline or have location blocked - stop
    // spinning forever and say so.
    locationTimersRef.current[bookingId] = setTimeout(() => {
      setLocationState((prev) =>
        prev[bookingId]?.status === 'waiting'
          ? {
              ...prev,
              [bookingId]: {
                status: 'timeout',
                notice: "The rider's phone did not respond. Their app may be closed, offline, or location permission is off. The request stays open for 30 minutes and is answered as soon as they open the app.",
              },
            }
          : prev
      );
    }, 30000);

    try {
      const res = await adminService.requestLocation(bookingId);
      if (res?.lastKnownLocation) {
        setLiveLocations((prev) => (prev[bookingId] ? prev : { ...prev, [bookingId]: { bookingId, ...res.lastKnownLocation } }));
      }
      if (res?.riderOnline === false) {
        setLocationState((prev) =>
          prev[bookingId]?.status === 'waiting'
            ? {
                ...prev,
                [bookingId]: {
                  status: 'waiting',
                  notice: 'The rider\'s app is not open right now. A push notification was sent asking them to open it - the location will appear here once they do.',
                },
              }
            : prev
        );
      }
    } catch (err) {
      console.error('Failed to request location:', err);
      clearTimeout(locationTimersRef.current[bookingId]);
      setLocationState((prev) => ({
        ...prev,
        [bookingId]: { status: 'error', notice: err.response?.data?.message || 'Could not request the location.' },
      }));
    }
  };

  // Seed with whatever position each rider last reported, so the column is not
  // empty after a page reload.
  useEffect(() => {
    setLiveLocations((prev) => {
      let next = prev;
      allBookings.forEach((b) => {
        const id = b._id || b.id;
        const last = b.lastKnownLocation;
        if (!id || next[id] || last?.lat == null || last?.lng == null) return;
        if (next === prev) next = { ...prev };
        next[id] = { bookingId: id, ...last };
      });
      return next;
    });
  }, [allBookings]);

  // A booking awaiting return verification is still a live rental - the EV is
  // not back in the fleet until an admin confirms it.
  const rawLive = allBookings.filter(b =>
    ['ACTIVE', 'OVERDUE', 'PENDING_RETURN'].includes(b.status)
  );

  const filteredRaw = ops === 'late'
    ? rawLive.filter(b => b.status === 'OVERDUE')
    : ops === 'returns'
    ? rawLive.filter(b => b.status === 'PENDING_RETURN' || b.status === 'ACTIVE')
    : ops === 'extensions'
    ? rawLive.filter(b => b.status === 'ACTIVE' || b.status === 'OVERDUE' || b.statusHistory?.some(h => h.note?.includes('Extend') || h.status === 'EXTENDED'))
    : rawLive;

  const liveBookings = filteredRaw.map(b => ({
    raw: b,
    id: b.bookingId || (typeof b._id === 'string' ? b._id.substring(0, 12).toUpperCase() : 'EVR-NEW'),
    user: { name: b.user?.fullName || 'Unknown', phone: b.user?.phone || 'Unknown' },
    scooty: { name: b.vehicle?.name || 'Unknown', reg: b.assignedPlateNumber || b.vehicle?.registrationNumber || b.vehicle?.plateNumber || 'Unknown' },
    // The real trip clock: handover time and the deadline derived from it.
    pickup: { location: b.pickupLocation || b.zone?.name || 'Unknown', time: fmtDateTime(b.actualPickupAt) },
    expectedReturn: fmtDateTime(b.tripEndsAt || b.endDate),
    actualReturn: fmtDateTime(b.actualReturnAt),
    returnRequestedAt: fmtDateTime(b.returnRequestedAt),
    duration: b.actualPickupAt && b.tripEndsAt
      ? `${Math.round((new Date(b.tripEndsAt) - new Date(b.actualPickupAt)) / 3600000)} Hours`
      : 'N/A',
    financials: {
      amount: `₹${b.totalAmount || b.amount || b.pricing?.total || 0}`,
      deposit: depositLabel(b),
      lateFee: b.lateFee || 0,
      status: b.depositStatus || b.paymentStatus || 'Pending',
    },
    isAwaitingReturn: b.status === 'PENDING_RETURN',
    isOverdue: b.status === 'OVERDUE',
    // Both computed server-side off the admin's late-fee settings; the stored
    // lateFee stays 0 until the return is confirmed.
    overdueDays: b.overdueDays || 0,
    projectedLateFee: b.projectedLateFee || 0,
    lateFeePerDay: b.lateFeePerDay || 0,
    rentalStatus: (b.status || 'ACTIVE').replace(/_/g, ' '),
    // Real counts from BatterySwapLog (attached server-side in listBookings) -
    // not Electica's feed, which carries no user identity to count against.
    batterySwapCount: b.batterySwapCount ?? 0,
    lastBatterySwapAt: b.lastBatterySwapAt ? fmtDateTime(b.lastBatterySwapAt) : null,
  }));

  const searchFiltered = liveBookings
    .filter(r =>
      r.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
      r.user.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      r.user.phone.includes(searchTerm)
    )
    // Anything waiting on the admin goes to the top.
    .sort((a, b) => Number(b.isAwaitingReturn) - Number(a.isAwaitingReturn));

  return (
    <div className="space-y-4">
      {/* Sub-tabs for operational views */}
      {showSubTabs && (
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={() => onSelectOps?.('live')}
          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
            ops === 'live' || !ops
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
          }`}
        >
          All Live ({rawLive.length})
        </button>
        <button
          onClick={() => onSelectOps?.('returns')}
          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
            ops === 'returns'
              ? 'bg-purple-600 text-white shadow-sm'
              : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
          }`}
        >
          Upcoming Returns ({rawLive.filter(b => b.status === 'PENDING_RETURN' || b.status === 'ACTIVE').length})
        </button>
        <button
          onClick={() => onSelectOps?.('late')}
          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
            ops === 'late'
              ? 'bg-red-600 text-white shadow-sm'
              : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
          }`}
        >
          Late / Overdue ({rawLive.filter(b => b.status === 'OVERDUE').length})
        </button>
        <button
          onClick={() => onSelectOps?.('extensions')}
          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
            ops === 'extensions'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
          }`}
        >
          Extensions ({rawLive.filter(b => b.status === 'ACTIVE' || b.status === 'OVERDUE' || b.statusHistory?.some(h => h.note?.includes('Extend') || h.status === 'EXTENDED')).length})
        </button>
        <button
          onClick={() => onSelectOps?.('swaps')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
            ops === 'swaps'
              ? 'bg-teal-600 text-white shadow-sm'
              : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
          }`}
        >
          <BatteryCharging size={14} />
          Monitor Swaps
        </button>
      </div>
      )}

      {ops === 'extensions' && <ExtensionRequestsPanel onDecided={onDataChanged} />}

      {ops === 'swaps' ? (
        <SwapMonitorPanel />
      ) : (
      <>
      <div className="bg-white p-2 rounded-xl border border-gray-100 shadow-sm flex items-center px-4">
        <Search className="text-gray-400 mr-3" size={20} />
        <input 
          type="text" 
          placeholder="Search by Booking ID, User Name, or Phone..." 
          className="w-full bg-transparent border-none outline-none text-gray-700 py-2"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-x-auto">
        <table className="w-full text-left border-collapse whitespace-nowrap">
          <thead>
            <tr className="bg-gray-800 text-sm text-white">
              <th className="px-6 py-4">Booking Info</th>
              <th className="px-6 py-4">Customer Info</th>
              <th className="px-6 py-4">Vehicle Details</th>
              <th className="px-6 py-4">Timing & Location</th>
              <th className="px-6 py-4">Live Location</th>
              <th className="px-6 py-4">Battery Swaps</th>
              <th className="px-6 py-4">Financials</th>
              <th className="px-6 py-4 text-center">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            {searchFiltered.map((rental) => (
              <tr key={rental.id} className="hover:bg-gray-100/30 transition-colors divide-x divide-gray-200">
                <td className="px-6 py-4">
                  <div className="font-bold text-gray-900 font-mono">{rental.id}</div>
                  <div className="mt-1">
                    <StatusBadge status={rental.rentalStatus} />
                  </div>
                  {rental.overdueDays > 0 && (
                    <div className="mt-1.5 text-xs leading-relaxed">
                      <div className="font-bold text-red-600">
                        Overdue by {rental.overdueDays} {rental.overdueDays === 1 ? 'day' : 'days'}
                      </div>
                      {rental.projectedLateFee > 0 ? (
                        <div className="text-gray-600">
                          Late fee: <span className="font-bold text-red-600">₹{rental.projectedLateFee}</span>
                          <span className="text-gray-400"> if returned today</span>
                        </div>
                      ) : (
                        <div className="text-gray-400">
                          {rental.lateFeePerDay > 0 ? 'Within grace period' : 'No late fee rate set'}
                        </div>
                      )}
                    </div>
                  )}
                </td>
                <td className="px-6 py-4">
                  <div className="font-semibold text-gray-900">{rental.user.name}</div>
                  <div className="text-sm text-gray-500">{rental.user.phone}</div>
                </td>
                <td className="px-6 py-4">
                  <div className="font-semibold text-gray-900">{rental.scooty.name}</div>
                  <div className="text-sm text-gray-500 bg-gray-100 inline-block px-2 py-0.5 rounded mt-1 font-mono">{rental.scooty.reg}</div>
                </td>
                <td className="px-6 py-4">
                  <div className="text-sm">
                    <span className="text-gray-500 block">Picked up: {rental.pickup.time}</span>
                    <span className="text-gray-500 block">Due back: {rental.expectedReturn}</span>
                    {rental.isAwaitingReturn && (
                      <span className="text-purple-700 font-semibold block mt-1">
                        Drop reported: {rental.returnRequestedAt}
                      </span>
                    )}
                  </div>
                </td>
                <td className="px-6 py-4">
                  {(() => {
                    const bId = rental.raw._id || rental.raw.id;
                    const loc = liveLocations[bId];
                    const state = locationState[bId]?.status;
                    const isLocating = state === 'waiting';
                    return (
                      <div className="text-xs space-y-1">
                        <WriteOnly>
                          <button
                            onClick={() => handleRequestLocation(bId)}
                            disabled={isLocating}
                            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-bold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-gray-100 transition-all disabled:opacity-60"
                          >
                            <MapPin size={14} />
                            {isLocating ? 'Waiting for rider...' : loc ? 'Refresh Location' : 'Get Location'}
                          </button>
                        </WriteOnly>
                        {loc && (
                          <button
                            onClick={() => setMapBookingId(bId)}
                            className="block text-blue-700 font-semibold hover:underline"
                          >
                            View on map · {fmtDateTime(loc.updatedAt)}
                          </button>
                        )}
                        {(state === 'timeout' || state === 'error') && (
                          <span className="block text-amber-600">{state === 'timeout' ? 'No response from rider' : 'Request failed'}</span>
                        )}
                      </div>
                    );
                  })()}
                </td>
                <td className="px-6 py-4">
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
                    <BatteryCharging size={14} className="text-emerald-600" />
                    {rental.batterySwapCount}
                  </div>
                  {rental.lastBatterySwapAt && (
                    <div className="text-xs text-gray-400 mt-0.5">Last: {rental.lastBatterySwapAt}</div>
                  )}
                </td>
                <td className="px-6 py-4">
                  <div className="text-sm text-gray-900">Amount: <span className="font-semibold">{rental.financials.amount}</span></div>
                  <div className="text-sm text-gray-500">Deposit: {rental.financials.deposit}</div>
                </td>
                <td className="px-6 py-4">
                  <div className="flex items-center justify-center gap-2">
                    {(() => {
                      const bId = rental.raw._id || rental.raw.id;
                      const isLoadingThis = actionLoading === bId;
                      return (
                        <>
                          <WriteOnly>
                            <button
                              title="Verify the EV is back and close this rental"
                              className={`flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-white rounded-xl shadow-md transition-all active:scale-95 disabled:opacity-50 ${
                                rental.isAwaitingReturn ? 'bg-purple-600 hover:bg-purple-700' : 'bg-gray-700 hover:bg-gray-800'
                              }`}
                              onClick={() => onConfirmReturn(bId)}
                              disabled={isLoadingThis}
                            >
                              <PackageCheck size={15} />
                              {isLoadingThis ? 'Saving...' : rental.isAwaitingReturn ? 'Verify Return' : 'Close Rental'}
                            </button>
                          </WriteOnly>

                          {rental.isAwaitingReturn && (
                            <WriteOnly>
                              <button
                                title="The EV is not at the hub - resume the trip"
                                className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-red-700 bg-red-50 border border-red-200 rounded-xl hover:bg-red-100 transition-all active:scale-95 disabled:opacity-50"
                                onClick={() => onRejectReturn(bId)}
                                disabled={isLoadingThis}
                              >
                                <Undo2 size={15} />
                                Reject
                              </button>
                            </WriteOnly>
                          )}
                        </>
                      );
                    })()}

                    <WriteOnly>
                      <button
                        title="Edit Booking"
                        aria-label="Edit Booking"
                        className="p-2 text-gray-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-colors"
                        onClick={() => onEdit?.(rental.raw)}
                      >
                        <Pencil size={18} />
                      </button>
                    </WriteOnly>
                    <button
                      title="View Details"
                      aria-label="View Details"
                      className="p-2 text-gray-400 hover:text-[#143d27] hover:bg-gray-100 rounded-lg transition-colors"
                      onClick={() => openDetail(rental, setSelectedRental)}
                    >
                      <Eye size={18} />
                    </button>
                    {rental.user.phone && rental.user.phone !== '-' && rental.user.phone !== 'Unknown' && (
                      <a 
                        href={`tel:${rental.user.phone}`}
                        title={`Call ${rental.user.phone}`}
                        className="p-2 text-gray-400 hover:text-green-600 hover:bg-green-50 rounded-lg transition-colors"
                      >
                        <Phone size={18} />
                      </a>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {searchFiltered.length === 0 && (
              <tr>
                <td colSpan="8" className="px-6 py-12 text-center text-gray-500">
                  {ops === 'late' ? 'Nothing is overdue right now.' : 'No live active rentals currently.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      </>
      )}

      <Modal 
        isOpen={!!selectedRental} 
        onClose={() => setSelectedRental(null)} 
        title={selectedRental ? `Booking Details - ${selectedRental.id}` : ''}
        size="md"
      >
        {selectedRental && (
          <div className="space-y-4 text-base text-gray-700">
            <div className="grid grid-cols-2 gap-4">
              <div><strong className="text-gray-900 block">Customer</strong> {selectedRental.user.name} <br/> <span className="text-sm text-gray-500">{selectedRental.user.phone}</span></div>
              <div><strong className="text-gray-900 block">Vehicle</strong> {selectedRental.scooty.name} <br/> <span className="text-sm text-gray-500">{selectedRental.scooty.reg}</span></div>
            </div>
            <div className="bg-gray-50 p-4 rounded-xl border border-gray-100">
              <div className="mb-2"><strong className="text-gray-900">Picked up at:</strong> {selectedRental.pickup.time} ({selectedRental.pickup.location})</div>
              <div className="mb-2"><strong className="text-gray-900">Due back:</strong> {selectedRental.expectedReturn}</div>
              {selectedRental.isAwaitingReturn && (
                <div className="mb-2 text-purple-700 font-semibold">Drop reported at: {selectedRental.returnRequestedAt}</div>
              )}
              {selectedRental.overdueDays > 0 && (
                <div className="text-red-600 font-semibold">
                  Overdue by {selectedRental.overdueDays} {selectedRental.overdueDays === 1 ? 'day' : 'days'}
                  {selectedRental.projectedLateFee > 0
                    ? ` · late fee ₹${selectedRental.projectedLateFee} if returned today`
                    : selectedRental.lateFeePerDay > 0
                      ? ' · still within the grace period'
                      : ' · no late fee rate set in Settings'}
                </div>
              )}
              {/* Charged and stored only once the return is confirmed. */}
              {selectedRental.financials.lateFee > 0 && (
                <div className="text-red-600 font-semibold">Late fee charged: ₹{selectedRental.financials.lateFee}</div>
              )}
            </div>
            <div className="flex justify-between items-center bg-blue-50/50 p-4 rounded-xl border border-blue-100">
              <div><strong className="text-gray-900 block">Amount</strong> <span className="text-lg font-bold">{selectedRental.financials.amount}</span></div>
              <div className="text-right"><strong className="text-gray-900 block">Deposit</strong> {selectedRental.financials.deposit}</div>
            </div>

            {isDepositOwed(selectedRental.raw) && (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between bg-amber-50 p-4 rounded-xl border border-amber-200">
                <div className="text-sm text-amber-900">
                  <strong className="block">Security deposit not paid yet</strong>
                  The rider chose to pay it after pickup
                  {selectedRental.raw.depositDueAt ? `, due by ${fmtDateTime(selectedRental.raw.depositDueAt)}` : ''}.
                  An online or wallet rider pays from the app; record it here if they paid cash at the hub.
                </div>
                <WriteOnly>
                  <Button
                    onClick={() => handleCollectDeposit(selectedRental)}
                    disabled={collectingDeposit}
                    className="shrink-0 bg-amber-600 hover:bg-amber-700 text-white"
                  >
                    <Banknote size={16} className="mr-1.5" />
                    {collectingDeposit ? 'Saving...' : 'Deposit collected (cash)'}
                  </Button>
                </WriteOnly>
              </div>
            )}

            <BookingSwapsSection bookingId={selectedRental.raw?._id || selectedRental.raw?.id} />

            {selectedRental.raw?.kycDocuments && (selectedRental.raw.kycDocuments.aadharFile || selectedRental.raw.kycDocuments.licenseFile || selectedRental.raw.kycDocuments.userPhotoFile) && (
              <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
                <strong className="text-gray-900 block mb-3">KYC Documents</strong>
                <div className="flex gap-4 overflow-x-auto pb-2">
                  {selectedRental.raw.kycDocuments.aadharFile && (
                    <div className="flex-shrink-0 cursor-pointer hover:opacity-80 transition" onClick={() => {
                        const w = window.open();
                        w.document.write(`<img src="${selectedRental.raw.kycDocuments.aadharFile}" style="max-width: 100%;">`);
                      }}>
                      <p className="text-xs font-bold text-gray-500 mb-1">Aadhar Card</p>
                      <img src={selectedRental.raw.kycDocuments.aadharFile} alt="Aadhar" className="h-24 object-cover rounded-lg border border-gray-200" />
                    </div>
                  )}
                  {selectedRental.raw.kycDocuments.licenseFile && (
                    <div className="flex-shrink-0 cursor-pointer hover:opacity-80 transition" onClick={() => {
                        const w = window.open();
                        w.document.write(`<img src="${selectedRental.raw.kycDocuments.licenseFile}" style="max-width: 100%;">`);
                      }}>
                      <p className="text-xs font-bold text-gray-500 mb-1">Driving License</p>
                      <img src={selectedRental.raw.kycDocuments.licenseFile} alt="License" className="h-24 object-cover rounded-lg border border-gray-200" />
                    </div>
                  )}
                  {selectedRental.raw.kycDocuments.userPhotoFile && (
                    <div className="flex-shrink-0 cursor-pointer hover:opacity-80 transition" onClick={() => {
                        const w = window.open();
                        w.document.write(`<img src="${selectedRental.raw.kycDocuments.userPhotoFile}" style="max-width: 100%;">`);
                      }}>
                      <p className="text-xs font-bold text-gray-500 mb-1">User Photo</p>
                      <img src={selectedRental.raw.kycDocuments.userPhotoFile} alt="User Photo" className="h-24 object-cover rounded-lg border border-gray-200" />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      {mapBookingId && (
        <RiderLocationMapModal
          rental={liveBookings.find((r) => (r.raw._id || r.raw.id) === mapBookingId)}
          location={liveLocations[mapBookingId]}
          status={locationState[mapBookingId]?.status || 'idle'}
          notice={locationState[mapBookingId]?.notice}
          onRefresh={() => handleRequestLocation(mapBookingId)}
          onClose={() => setMapBookingId(null)}
        />
      )}
    </div>
  );
}

// --- UPCOMING PICKUPS TABLE ---
function UpcomingPickupsTable({ allBookings, onApprove, onReject, onConfirmPickup, actionLoading, onEdit }) {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedPickup, setSelectedPickup] = useState(null);

  const upcomingBookings = allBookings.filter(b => 
    !b.status || ['PENDING', 'CONFIRMED', 'RESERVED', 'PENDING_VERIFICATION', 'PAYMENT_INITIATED'].includes(b.status)
  ).map(b => ({
    raw: b,
    id: b.bookingId || (typeof b._id === 'string' ? b._id.substring(0, 12).toUpperCase() : 'EVR-NEW'),
    user: { name: b.user?.fullName || 'Unknown', phone: b.user?.phone || 'Unknown' },
    scooty: { name: b.vehicle?.name || 'Unassigned', reg: b.vehicle?.registrationNumber || b.vehicle?.plateNumber || 'Unassigned' },
    pickup: { 
      date: b.startDate ? new Date(b.startDate).toLocaleDateString() : (b.startTime ? new Date(b.startTime).toLocaleDateString() : 'Today'), 
      time: b.startTime ? (typeof b.startTime === 'string' && b.startTime.includes(':') ? b.startTime : new Date(b.startTime).toLocaleTimeString()) : 'Now', 
      location: b.pickupLocation || b.zone?.name || 'Default Hub' 
    },
    financials: { 
      amount: `₹${b.totalAmount || b.amount || b.pricing?.total || 0}`, 
      deposit: depositLabel(b),
      depositStatus: b.depositStatus || b.paymentStatus || 'Pending', 
      paymentStatus: b.paymentStatus || 'Pending' 
    },
    bookingStatus: (b.status || 'RESERVED').replace(/_/g, ' ')
  }));

  const filteredPickups = upcomingBookings.filter(p => {
    return p.id.toLowerCase().includes(searchTerm.toLowerCase()) || 
           p.user.name.toLowerCase().includes(searchTerm.toLowerCase());
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-col md:flex-row gap-4 bg-white p-4 rounded-xl border border-gray-100 shadow-sm">
        <div className="flex-1 flex items-center bg-gray-50 rounded-lg px-4 py-2 border border-gray-200">
          <Search className="text-gray-400 mr-3" size={20} />
          <input 
            type="text" 
            placeholder="Search by Booking ID, User..." 
            className="w-full bg-transparent border-none outline-none text-gray-700"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-x-auto">
        <table className="w-full text-left border-collapse whitespace-nowrap">
          <thead>
            <tr className="bg-gray-800 text-sm text-white">
              <th className="px-6 py-4">Booking ID</th>
              <th className="px-6 py-4">Customer Info</th>
              <th className="px-6 py-4">Vehicle Details</th>
              <th className="px-6 py-4">Pickup Timing & Location</th>
              <th className="px-6 py-4">Financials</th>
              <th className="px-6 py-4 text-center">Admin Approval</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            {filteredPickups.map((pickup) => {
              const bId = pickup.raw._id || pickup.raw.id;
              const isNeedsApproval = pickup.raw.status === 'RESERVED' || pickup.raw.status === 'PENDING_VERIFICATION' || pickup.raw.status === 'PAYMENT_INITIATED';
              // Approved and waiting for the customer to physically collect the EV.
              const isAwaitingHandover = pickup.raw.status === 'CONFIRMED';
              const isLoadingThis = actionLoading === bId;

              return (
                <tr key={pickup.id} className="hover:bg-gray-100/30 transition-colors divide-x divide-gray-200">
                  <td className="px-6 py-4">
                    <div className="font-bold text-gray-900 font-mono">{pickup.id}</div>
                    <div className="mt-1">
                      <StatusBadge status={pickup.bookingStatus} />
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="font-semibold text-gray-900">{pickup.user.name}</div>
                    <div className="text-sm text-gray-500">{pickup.user.phone}</div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="font-semibold text-gray-900">{pickup.scooty.name}</div>
                    <div className="text-sm text-gray-500 bg-gray-100 inline-block px-2 py-0.5 rounded mt-1 font-mono">{pickup.scooty.reg}</div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="text-sm">
                      <span className="font-semibold text-gray-900 block">{pickup.pickup.date} at {pickup.pickup.time}</span>
                      <span className="text-gray-500 block mt-1">{pickup.pickup.location}</span>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="text-sm text-gray-900">Amt: <span className="font-semibold">{pickup.financials.amount}</span></div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center justify-center gap-2">
                      {isNeedsApproval ? (
                        <>
                          <WriteOnly>
                            <button 
                              title="Approve Booking" 
                              className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl shadow-md transition-all active:scale-95 disabled:opacity-50"
                              onClick={() => onApprove(bId)}
                              disabled={isLoadingThis}
                            >
                              <CheckCircle size={16} />
                              {isLoadingThis ? 'Approving...' : 'Approve'}
                            </button>
                          </WriteOnly>
                          <WriteOnly>
                            <button
                              title="Reject Booking"
                              className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-xl transition-all active:scale-95 disabled:opacity-50"
                              onClick={() => {
                                if (window.confirm("Are you sure you want to reject this booking?")) {
                                  onReject(bId);
                                }
                              }}
                              disabled={isLoadingThis}
                            >
                              <X size={16} />
                              Reject
                            </button>
                          </WriteOnly>
                        </>
                      ) : isAwaitingHandover ? (
                        <WriteOnly>
                          <button
                            title="Customer has collected the EV - start the trip timer"
                            className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-[#143d27] rounded-xl shadow-md transition-all active:scale-95 disabled:opacity-50"
                            onClick={() => onConfirmPickup(bId)}
                            disabled={isLoadingThis}
                          >
                            <KeyRound size={16} />
                            {isLoadingThis ? 'Starting trip...' : 'Confirm Pickup & Start Trip'}
                          </button>
                        </WriteOnly>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-3 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg text-xs font-extrabold">
                          <CheckCircle size={14} /> Approved
                        </span>
                      )}

                      <WriteOnly>
                        <button
                          title="Edit Booking"
                          aria-label="Edit Booking"
                          className="p-2 text-gray-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-colors"
                          onClick={() => onEdit?.(pickup.raw)}
                        >
                          <Pencil size={18} />
                        </button>
                      </WriteOnly>
                      <button 
                        title="View Details" 
                        aria-label="View Details"
                        className="p-2 text-gray-400 hover:text-[#143d27] hover:bg-gray-100 rounded-lg transition-colors"
                        onClick={() => openDetail(pickup, setSelectedPickup)}
                      >
                        <Eye size={18} />
                      </button>
                      {pickup.user?.phone && pickup.user.phone !== '-' && pickup.user.phone !== 'Unknown' && (
                        <a 
                          href={`tel:${pickup.user.phone}`} 
                          title={`Call ${pickup.user.phone}`} 
                          className="p-2 text-gray-400 hover:text-green-600 hover:bg-green-50 rounded-lg transition-colors"
                        >
                          <Phone size={18} />
                        </a>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {filteredPickups.length === 0 && (
              <tr>
                <td colSpan="6" className="px-6 py-12 text-center text-gray-500">
                  No upcoming pickups scheduled.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Modal 
        isOpen={!!selectedPickup} 
        onClose={() => setSelectedPickup(null)} 
        title={selectedPickup ? `Pickup Details - ${selectedPickup.id}` : ''}
        size="md"
      >
        {selectedPickup && (
          <div className="space-y-4 text-base text-gray-700">
            <div className="grid grid-cols-2 gap-4">
              <div><strong className="text-gray-900 block">Customer</strong> {selectedPickup.user.name} <br/> <span className="text-sm text-gray-500">{selectedPickup.user.phone}</span></div>
              <div><strong className="text-gray-900 block">Vehicle</strong> {selectedPickup.scooty.name} <br/> <span className="text-sm text-gray-500">{selectedPickup.scooty.reg}</span></div>
            </div>
            <div className="bg-gray-50 p-4 rounded-xl border border-gray-100">
              <div className="mb-2"><strong className="text-gray-900">Pickup Date:</strong> {selectedPickup.pickup.date} at {selectedPickup.pickup.time}</div>
              <div><strong className="text-gray-900">Location:</strong> {selectedPickup.pickup.location}</div>
            </div>

            {selectedPickup.raw.kycDocuments && (selectedPickup.raw.kycDocuments.aadharFile || selectedPickup.raw.kycDocuments.licenseFile) && (
              <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
                <strong className="text-gray-900 block mb-3">KYC Documents</strong>
                <div className="flex gap-4 overflow-x-auto pb-2">
                  {selectedPickup.raw.kycDocuments.aadharFile && (
                    <div className="flex-shrink-0 cursor-pointer hover:opacity-80 transition" onClick={() => {
                        const w = window.open();
                        w.document.write(`<img src="${selectedPickup.raw.kycDocuments.aadharFile}" style="max-width: 100%;">`);
                      }}>
                      <p className="text-xs font-bold text-gray-500 mb-1">Aadhar Card</p>
                      <img src={selectedPickup.raw.kycDocuments.aadharFile} alt="Aadhar" className="h-24 object-cover rounded-lg border border-gray-200" />
                    </div>
                  )}
                  {selectedPickup.raw.kycDocuments.licenseFile && (
                    <div className="flex-shrink-0 cursor-pointer hover:opacity-80 transition" onClick={() => {
                        const w = window.open();
                        w.document.write(`<img src="${selectedPickup.raw.kycDocuments.licenseFile}" style="max-width: 100%;">`);
                      }}>
                      <p className="text-xs font-bold text-gray-500 mb-1">Driving License</p>
                      <img src={selectedPickup.raw.kycDocuments.licenseFile} alt="License" className="h-24 object-cover rounded-lg border border-gray-200" />
                    </div>
                  )}
                  {selectedPickup.raw.kycDocuments.userPhotoFile && (
                    <div className="flex-shrink-0 cursor-pointer hover:opacity-80 transition" onClick={() => {
                        const w = window.open();
                        w.document.write(`<img src="${selectedPickup.raw.kycDocuments.userPhotoFile}" style="max-width: 100%;">`);
                      }}>
                      <p className="text-xs font-bold text-gray-500 mb-1">User Photo</p>
                      <img src={selectedPickup.raw.kycDocuments.userPhotoFile} alt="User Photo" className="h-24 object-cover rounded-lg border border-gray-200" />
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="flex justify-between items-center bg-blue-50/50 p-4 rounded-xl border border-blue-100">
              <div><strong className="text-gray-900 block">Amount</strong> <span className="text-lg font-bold">{selectedPickup.financials.amount}</span></div>
              <div className="text-right"><strong className="text-gray-900 block">Deposit</strong> {selectedPickup.financials.deposit}</div>
            </div>
            
            {(selectedPickup.raw.status === 'RESERVED' || selectedPickup.raw.status === 'PENDING_VERIFICATION' || selectedPickup.raw.status === 'PAYMENT_INITIATED') && (
              <WriteOnly>
                <Button 
                  className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 text-base shadow-lg"
                  onClick={() => {
                    onApprove(selectedPickup.raw._id || selectedPickup.raw.id);
                    setSelectedPickup(null);
                  }}
                >
                  <CheckCircle className="mr-2" size={20} /> Approve Booking Now
                </Button>
              </WriteOnly>
            )}

            {selectedPickup.raw.status === 'CONFIRMED' && (
              <WriteOnly>
                <Button 
                  className="w-full bg-blue-600 hover:bg-[#143d27] text-white font-bold py-3 text-base shadow-lg"
                  onClick={() => {
                    onConfirmPickup(selectedPickup.raw._id || selectedPickup.raw.id);
                    setSelectedPickup(null);
                  }}
                >
                  <KeyRound className="mr-2" size={20} /> Confirm Pickup & Start Trip
                </Button>
              </WriteOnly>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
