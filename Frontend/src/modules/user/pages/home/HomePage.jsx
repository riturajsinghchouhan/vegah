import {
  BadgeIndianRupee,
  Bell,
  Calendar,
  CalendarPlus,
  ChevronDown,
  ChevronRight,
  Copy,
  Headphones,
  MapPin,
  Mic,
  Navigation,
  Search,
  ShieldCheck,
  Tag,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import VehicleCard from "../../../../components/vehicle/VehicleCard";
import { useAuth } from "../../../../hooks/useAuth";
import { useUserLocation } from "../../../../hooks/useLocation";
import { bookingService } from "../../../../services/bookingService";
import { userService } from "../../../../services/userService";
import { vehicleService } from "../../../../services/vehicleService";
import { describeRentalDays } from "../../../../utils/formatters";

const IN_TRIP_STATUSES = "ACTIVE,OVERDUE,PENDING_RETURN";


// Category fallback icons
const CATEGORY_IMAGES = {
  default1: "/assets/category/image.png",
  default2: "/assets/category/dfafa.png",
};

const VehicleSkeleton = () => (
  <div className="min-w-[160px] bg-app-card rounded-[16px] border border-app-border p-3 animate-pulse">
    <div className="h-[90px] bg-app-muted rounded-lg mb-3" />
    <div className="h-3 bg-app-muted rounded w-3/4 mb-2" />
    <div className="h-3 bg-app-muted rounded w-1/2 mb-2" />
    <div className="h-4 bg-app-muted rounded w-2/3" />
  </div>
);

const HomePage = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { location } = useUserLocation();

  const [vehicles, setVehicles] = useState([]);
  const [categories, setCategories] = useState([]);
  const [coupons, setCoupons] = useState([]);
  const [zones, setZones] = useState([]);
  const [userZone, setUserZone] = useState(null);
  const [activeCouponIndex, setActiveCouponIndex] = useState(0);
  const [copiedCode, setCopiedCode] = useState(null);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [isListening, setIsListening] = useState(false);

  const [activeBooking, setActiveBooking] = useState(null);
  const [activeLive, setActiveLive] = useState(null);
  const [activeDeadline, setActiveDeadline] = useState(null);
  // Rentals run in weeks and months, so the card counts days, not seconds.
  const [activeDaysLeft, setActiveDaysLeft] = useState(null);

  const loadActiveBooking = useCallback(async () => {
    try {
      const bookings = await bookingService.listBookings({ status: IN_TRIP_STATUSES, limit: 1 });
      const current = Array.isArray(bookings) && bookings.length ? bookings[0] : null;
      setActiveBooking(current);
      if (current) {
        const live = await bookingService.getLiveStatus(current._id || current.id);
        setActiveLive(live);
        if (live?.timer?.endsAt) setActiveDeadline(new Date(live.timer.endsAt));
      } else {
        setActiveLive(null);
        setActiveDeadline(null);
      }
    } catch (err) {
      console.error("Failed to load active booking on home:", err);
    }
  }, []);

  useEffect(() => {
    loadActiveBooking();
  }, [loadActiveBooking]);

  useEffect(() => {
    if (!activeDeadline) return undefined;
    const tick = () => setActiveDaysLeft(
      describeRentalDays(activeDeadline, { hasStarted: Boolean(activeLive?.timer?.hasStarted) })
    );
    tick();
    const interval = setInterval(tick, 60 * 1000);
    return () => clearInterval(interval);
  }, [activeDeadline, activeLive?.timer?.hasStarted]);

  useEffect(() => {
    const fetchHomeData = async () => {
      try {
        setLoading(true);
        const hasCoords = location?.latitude != null && location?.longitude != null;
        const [vehiclesData, categoriesData, couponsData, zonesData] = await Promise.allSettled([
          hasCoords
            ? vehicleService.listVehiclesForLocation(location.latitude, location.longitude, { limit: 8 })
            : vehicleService.listVehicles({ limit: 8, city: location?.city }).then((list) => ({ vehicles: list, zone: null })),
          vehicleService.getCategories(),
          userService.getActiveCoupons(),
          userService.getPublicZones(),
        ]);

        if (vehiclesData.status === "fulfilled") {
          setVehicles(vehiclesData.value.vehicles);
          setUserZone(vehiclesData.value.zone);
        } else {
          setVehicles([]);
          setUserZone(null);
        }
        if (categoriesData.status === "fulfilled") setCategories(categoriesData.value.slice(0, 5));
        if (couponsData.status === "fulfilled") setCoupons(couponsData.value);
        if (zonesData.status === "fulfilled") setZones(zonesData.value);
      } catch (err) {
        console.error("Failed to load home data", err);
      } finally {
        setLoading(false);
      }
    };

    fetchHomeData();
  }, [location?.latitude, location?.longitude, location?.city]);

  // Auto-rotate coupons
  useEffect(() => {
    if (coupons.length <= 1) return;
    const timer = setInterval(() => {
      setActiveCouponIndex((i) => (i + 1) % coupons.length);
    }, 4000);
    return () => clearInterval(timer);
  }, [coupons]);

  const handleCopyCode = (code) => {
    navigator.clipboard.writeText(code).then(() => {
      setCopiedCode(code);
      setTimeout(() => setCopiedCode(null), 2000);
    });
  };

  const startVoiceSearch = () => {
    if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
      alert("Voice search is not supported in this browser.");
      return;
    }
    
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const recognition = new SpeechRecognition();
    
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = 'en-US';

    recognition.onstart = () => {
      setIsListening(true);
    };

    recognition.onresult = (event) => {
      const transcript = event.results[0][0].transcript;
      setSearchQuery(transcript);
      setIsListening(false);
    };

    recognition.onerror = (event) => {
      console.error("Speech recognition error", event.error);
      setIsListening(false);
    };

    recognition.onend = () => {
      setIsListening(false);
    };

    recognition.start();
  };



  const userInitial = user?.fullName?.charAt(0)?.toUpperCase() || "U";
  const activeCoupon = coupons[activeCouponIndex];

  return (
    <div className="bg-app min-h-screen pb-24 relative overflow-x-hidden font-sans">
      
      {/* Header (Image 3) */}
      <div className="px-4 pt-5 pb-3 flex items-center justify-between">
        <div 
          onClick={() => navigate("/user/select-location")}
          className="flex items-start gap-2.5 cursor-pointer group p-1 -ml-1 rounded-xl hover:bg-app-muted/60 transition-colors"
        >
          <MapPin size={22} className="text-[#D1FF42] mt-0.5 shrink-0" />
          <div>
            <div className="flex items-center gap-1">
              <h2 className="text-sm font-bold text-app-text group-hover:text-[#D1FF42] transition-colors truncate max-w-[180px]">
                {location?.title || location?.primaryAddress || "Select Location"}
              </h2>
              <ChevronDown size={14} className="text-app-text group-hover:text-[#D1FF42] transition-colors shrink-0" />
            </div>
            <p className="text-[10px] text-app-subtle truncate max-w-[200px]">
              {location?.subtitle || (location?.city ? `${location.city}, ${location.state || "India"}` : "Madhya Pradesh, India")}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <button className="relative p-1 hover:bg-app-muted rounded-full transition-colors">
            <Bell size={22} className="text-app-text" />
            <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-[#2E7BE0] border-2 border-white" />
          </button>
          <Link to="/user/profile">
            <div className="h-8 w-8 rounded-full bg-[#D1FF42] flex items-center justify-center text-[#1A2230] font-bold text-sm shadow-sm hover:scale-105 transition-transform">
              {userInitial}
            </div>
          </Link>
        </div>
      </div>

      {/* Search Bar */}
      <div className="px-4 mb-5 flex items-center gap-3">
        <div className="flex-1 flex items-center gap-2 bg-app-card rounded-full border border-app-border px-4 py-3 shadow-sm transition-all focus-within:ring-2 focus-within:ring-blue-500">
          <Search size={18} className="text-app-subtle" />
          <input
            type="text"
            placeholder="Search destination, scoot or offer"
            className="flex-1 bg-transparent text-xs text-app-text placeholder-app-subtle outline-none"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <Mic 
            size={18} 
            className={`cursor-pointer transition-colors ${isListening ? 'text-red-500 animate-pulse' : 'text-app-text hover:text-[#D1FF42]'}`} 
            onClick={startVoiceSearch} 
          />
        </div>
        <div className="flex items-center gap-1.5 bg-app-card rounded-full border border-app-border px-3 py-2 shadow-sm whitespace-nowrap">
          <Tag size={18} className="text-pink-500" />
          <div className="leading-tight">
            <p className="text-[10px] font-bold text-app-text">Offers</p>
            <p className="text-[8px] text-app-subtle">
              {coupons.length > 0 ? `${coupons.length} Active` : "Loading..."}
            </p>
          </div>
        </div>
      </div>

      {/* Active Rental — the quickest path to Extend / End, right on Home */}
      {activeBooking && (
        <div className="px-4 mb-6">
          <div className="rounded-[20px] border border-app-border bg-app-card p-4 shadow-sm">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#D1FF42]">
                  {activeLive?.timer?.isOverdue ? "Overdue" : "Ride in progress"}
                </p>
                <h3 className="mt-0.5 truncate text-base font-bold text-app-text">
                  {activeLive?.vehicle?.name || activeBooking?.vehicle?.name || "Your EV"}
                </h3>
                <p className="text-[11px] text-app-subtle">
                  {activeLive?.assignedPlateNumber || activeBooking?.assignedPlateNumber || "—"}
                </p>
              </div>
              {activeDaysLeft && (
                <div className="shrink-0 rounded-2xl bg-app-muted px-3 py-2 text-right">
                  <p className="text-[9px] font-semibold uppercase tracking-wider text-app-subtle">
                    {activeLive?.timer?.isOverdue ? "Overdue by" : activeDaysLeft.caption}
                  </p>
                  <p className="text-base font-bold text-app-text">{activeDaysLeft.label}</p>
                </div>
              )}
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() =>
                  navigate("/user/rental/active", { state: { autoExtend: true } })
                }
                className="flex items-center justify-center gap-1.5 rounded-xl bg-[#D1FF42] py-2.5 text-[13px] font-bold text-[#1A2230] active:scale-95 transition-all"
              >
                <CalendarPlus size={16} />
                Extend Ride
              </button>
              <button
                type="button"
                onClick={() =>
                  navigate(
                    `/user/navigation?type=drop&bookingId=${activeBooking._id || activeBooking.id}`
                  )
                }
                className="flex items-center justify-center gap-1.5 rounded-xl border border-app-border bg-app-muted py-2.5 text-[13px] font-bold text-app-text active:scale-95 transition-all"
              >
                <Navigation size={16} />
                End Ride
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Categories from API (Commented Out) */}
      {/*
      <div className="px-4 mb-6 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-3 w-max">
          {loading
            ? Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="flex flex-col items-center justify-center bg-app-card rounded-2xl border border-app-border w-[80px] py-3 shadow-sm animate-pulse">
                  <div className="h-8 w-14 bg-app-muted rounded mb-2" />
                  <div className="h-2 w-12 bg-app-muted rounded mb-1" />
                  <div className="h-2 w-10 bg-app-muted rounded" />
                </div>
              ))
            : categories.length > 0
              ? categories.map((cat, i) => (
                  <Link
                    key={cat._id}
                    to={`/user/vehicles?category=${cat._id}`}
                    className={`flex flex-col items-center justify-center bg-app-card rounded-2xl border w-[80px] py-3 shadow-sm transition-colors ${
                      i === 0 ? "border-[#2E7BE0]" : "border-app-border"
                    }`}
                  >
                    <img
                      src={cat.imageUrl || (i % 2 === 0 ? CATEGORY_IMAGES.default1 : CATEGORY_IMAGES.default2)}
                      alt={cat.name}
                      className="h-8 object-contain mb-2"
                      onError={(e) => { e.target.src = CATEGORY_IMAGES.default1; }}
                    />
                    <span className="text-[10px] font-bold text-app-text text-center leading-tight px-1">{cat.name}</span>
                    <span className="text-[8px] text-app-subtle">From ₹{cat.basePrice || 799}</span>
                  </Link>
                ))
              : (
                  <div className="flex items-center justify-center w-full py-4 text-app-subtle">
                    <p className="text-xs">No categories found</p>
                  </div>
                )}
        </div>
      </div>
      */}

      {/* Hero Banner */}
      <div className="px-4 mb-6">
        <Link to="/user/vehicles" className="block relative rounded-[20px] overflow-hidden shadow-md bg-app-card">
          <img
            src="/assets/herobanner.png"
            alt="Drive More, Save Big! Up to 40% OFF"
            className="w-full object-cover"
          />
        </Link>
      </div>



      {/* Active Coupon from API */}
      {(loading || coupons.length > 0) && (
        <div className="px-4 mb-6">
          {loading ? (
            <div className="bg-[#13301F] border border-green-200 border-dashed rounded-xl p-3 animate-pulse h-16" />
          ) : activeCoupon ? (
            <div className="bg-[#13301F] border border-green-200 border-dashed rounded-xl p-3 flex items-center justify-between transition-all">
              <div className="flex items-center gap-3">
                <div className="bg-green-500/20 rounded-lg p-2 text-green-400">
                  <Tag size={20} />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-app-text">
                    {activeCoupon.type === "PERCENTAGE"
                      ? `Flat ${activeCoupon.value}% OFF!`
                      : `₹${activeCoupon.value} OFF!`}
                    {activeCoupon.description && ` — ${activeCoupon.description}`}
                  </h3>
                  <p className="text-[10px] text-app-subtle mt-0.5">
                    Use code{" "}
                    <span className="font-bold text-green-400">{activeCoupon.code}</span>
                    {activeCoupon.minBookingAmount > 0 && (
                      <span className="text-app-subtle"> · Min ₹{activeCoupon.minBookingAmount}</span>
                    )}
                  </p>
                </div>
              </div>
              <button
                onClick={() => handleCopyCode(activeCoupon.code)}
                className="flex items-center gap-1 border border-green-500 text-green-400 text-[10px] font-bold px-3 py-1.5 rounded-full bg-app-card transition-colors hover:bg-green-500/15"
              >
                <Copy size={10} />
                {copiedCode === activeCoupon.code ? "Copied!" : "Copy"}
              </button>
            </div>
          ) : null}

          {/* Coupon dots */}
          {coupons.length > 1 && (
            <div className="flex justify-center gap-1.5 mt-2">
              {coupons.map((_, i) => (
                <button
                  key={i}
                  onClick={() => setActiveCouponIndex(i)}
                  className={`h-1.5 rounded-full transition-all ${
                    i === activeCouponIndex ? "w-4 bg-green-500" : "w-1.5 bg-app-subtle"
                  }`}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Scoots in the user's zone */}
      <div className="mb-6 px-4">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-bold text-app-text">
            {loading ? "Finding scoots near you..." : userZone ? `Scoots in ${userZone.name}` : "Scoots Near You"}
          </h2>
          {!loading && vehicles.length > 0 && (
            <Link
              to={userZone ? `/user/vehicles?zone=${userZone._id}` : "/user/vehicles"}
              className="text-xs font-bold text-[#D1FF42] flex items-center"
            >
              View All <ChevronRight size={14} />
            </Link>
          )}
        </div>
        {loading ? (
          <div className="grid grid-cols-2 gap-3 pb-2">
            {Array.from({ length: 4 }).map((_, i) => <VehicleSkeleton key={i} />)}
          </div>
        ) : vehicles.length > 0 ? (
          <>
          {vehicles.every((v) => v.isOutOfStock) && (
            <div className="mb-3 rounded-2xl border border-red-500/30 bg-red-500/10 p-3 text-center">
              <p className="text-xs font-bold text-red-500">All scoots are out of stock</p>
              <p className="mt-1 text-[11px] text-app-subtle">You can browse, but booking opens once a scoot is available.</p>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 pb-2">
            {vehicles.map((vehicle) => (
              <div key={vehicle.id} className="w-full">
                <VehicleCard vehicle={vehicle} />
              </div>
            ))}
          </div>
          </>
        ) : (
          <div className="flex items-center justify-center w-full py-8 text-app-subtle">
            <div className="text-center">
              <MapPin className="mx-auto mb-2" size={24} />
              <p className="text-xs">
                {userZone
                  ? `No scoots available in ${userZone.name} right now`
                  : "Our service is not available at your location yet"}
              </p>
            </div>
          </div>
        )}
      </div>


    </div>
  );
};

export default HomePage;
