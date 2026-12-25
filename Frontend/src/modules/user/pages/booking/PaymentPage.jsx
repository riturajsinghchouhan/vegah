import { toast } from "sonner";
import { CreditCard, Landmark, Loader2, Wallet, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import Button from "../../../../components/common/Button";
import PriceBreakdown from "../../../../components/booking/PriceBreakdown";
import PageHeader from "../../../../components/layout/PageHeader";
import { useBooking } from "../../../../hooks/useBooking";
import { bookingService } from "../../../../services/bookingService";
import { walletService } from "../../../../services/walletService";
import { adminService } from "../../../admin/services/adminService";
import { formatCurrency } from "../../../../utils/formatters";
import { loadRazorpayScript } from "../../../../utils/razorpay";
import { openZohoCheckout } from "../../../../utils/zohoPay";

import { useEffect, useRef, useState } from "react";

const paymentMethods = [
  { id: "ONLINE", title: "Pay Online", description: "UPI, Credit/Debit Cards, Net Banking", icon: Landmark },
  { id: "WALLET", title: "Swoop Wallet", description: "Instant payment using your wallet balance", icon: Wallet },
  { id: "CASH", title: "Pay with Cash", description: "Pay when you pick up the vehicle", icon: CreditCard },
];

const PaymentPage = () => {
  const navigate = useNavigate();
  const { booking, pricing, codEnabled, depositPayLater, setLatestBooking, resetBooking, applyCoupon, removeCoupon } = useBooking();

  // Cash is dropped from the list entirely when the admin switch is off, rather
  // than shown disabled: there is nothing the rider can do about it, so an
  // explanation of an option they cannot take is just noise.
  const availableMethods = codEnabled
    ? paymentMethods
    : paymentMethods.filter((method) => method.id !== "CASH");

  const [paymentMode, setPaymentMode] = useState("ONLINE");
  // "FULL" pays everything now; "RENT_ONLY" leaves the security deposit to be
  // paid after pickup. Only offered while the admin switch is on.
  const [payPlan, setPayPlan] = useState("FULL");
  const canDeferDeposit = depositPayLater.enabled && pricing.securityDeposit > 0;
  const deferDeposit = canDeferDeposit && payPlan === "RENT_ONLY";
  const payNowAmount = deferDeposit ? pricing.total - pricing.securityDeposit : pricing.total;
  const [processing, setProcessing] = useState(false);
  const [showTerms, setShowTerms] = useState(false);
  const [termsContent, setTermsContent] = useState("");
  const sdkReady = useRef(null);
  const [wallet, setWallet] = useState({ balance: 0, loading: true });
  const [couponInput, setCouponInput] = useState("");
  const [couponChecking, setCouponChecking] = useState(false);
  const [couponError, setCouponError] = useState("");

  useEffect(() => {
    adminService.getSettings().then(data => {
      if (data && data.termsContent) {
        setTermsContent(data.termsContent);
      }
    }).catch(err => console.error("Failed to fetch settings", err));
  }, []);

  // The switch arrives with the public settings, a moment after the screen
  // paints, so a rider can have cash selected by the time it says cash is off.
  useEffect(() => {
    if (!codEnabled && paymentMode === "CASH") {
      setPaymentMode("ONLINE");
    }
  }, [codEnabled, paymentMode]);

  // The same for paying the deposit later, should the switch arrive off.
  useEffect(() => {
    if (!canDeferDeposit && payPlan !== "FULL") {
      setPayPlan("FULL");
    }
  }, [canDeferDeposit, payPlan]);

  // Warm the checkout SDK while the user is still picking a payment method. It
  // used to be fetched only after the booking POST returned, so its download sat
  // squarely on the critical path between the tap and the modal appearing.
  useEffect(() => {
    sdkReady.current = loadRazorpayScript();
  }, []);

  // The wallet option used to show no balance at all, so picking it was a coin
  // flip that usually ended in "Insufficient wallet balance" after the booking
  // had already been created.
  useEffect(() => {
    let cancelled = false;
    walletService
      .getWallet()
      .then((w) => { if (!cancelled) setWallet({ balance: w.balance, loading: false }); })
      .catch(() => { if (!cancelled) setWallet({ balance: 0, loading: false }); });
    return () => { cancelled = true; };
  }, []);

  const appliedCoupon = booking.couponCode;

  // The amount the coupon is judged against has to be the same sum the server
  // uses in bookings.service.js -- rental plus battery package -- otherwise a
  // min-spend or percentage coupon validates here and is then recalculated to
  // a different number (or rejected) when the booking is actually created.
  const handleApplyCoupon = async () => {
    const code = couponInput.trim().toUpperCase();
    if (!code) return;

    setCouponError("");
    setCouponChecking(true);
    try {
      const result = await bookingService.validateCoupon(code, pricing.couponBase);
      applyCoupon(code, result.discountAmount);
      setCouponInput("");
      toast.success(`Coupon ${code} applied — ${formatCurrency(result.discountAmount)} off`);
    } catch (err) {
      setCouponError(err.response?.data?.message || "This coupon could not be applied");
    } finally {
      setCouponChecking(false);
    }
  };

  const handleRemoveCoupon = () => {
    removeCoupon();
    setCouponError("");
    setCouponInput("");
  };

  const walletShort = Math.max(0, payNowAmount - wallet.balance);
  const walletUsable = !wallet.loading && walletShort === 0;

  const handlePay = async () => {
    // Check this before creating the booking: failing afterwards left an orphan
    // RESERVED booking that quietly expired.
    if (paymentMode === "WALLET" && !walletUsable) {
      toast.error(`Wallet balance ${formatCurrency(wallet.balance)} is short by ${formatCurrency(walletShort)}. Add money or pick another method.`);
      return;
    }

    try {
      setProcessing(true);
      const createdBooking = await bookingService.createBooking({
        ...booking,
        couponCode: appliedCoupon || undefined,
        pricing,
        amount: pricing.total,
        paymentMethod: paymentMode,
        depositPayLater: deferDeposit,
      });

      const fullBookingInfo = {
        ...createdBooking,
        vehicle: booking.vehicle || createdBooking.vehicle,
        amount: createdBooking.totalAmount ?? createdBooking.amount ?? pricing.total,
        totalAmount: createdBooking.totalAmount ?? createdBooking.amount ?? pricing.total,
        paymentMode: paymentMode,
      };

      if (paymentMode === "CASH") {
        // Without this the booking sits in RESERVED and the server's 15-minute
        // reservation TTL silently expires it after the user sees "success".
        await bookingService.payWithCash(createdBooking.id);
        toast.success("Booking is in process — waiting for admin approval.");
        setLatestBooking(fullBookingInfo);
        resetBooking();
        navigate("/user/booking/success");
        return;
      }

      if (paymentMode === "WALLET") {
        await bookingService.payWithWallet(createdBooking.id);
        setLatestBooking(fullBookingInfo);
        resetBooking();
        navigate("/user/booking/success");
        return;
      }

      // The SDK has been downloading since this screen mounted, so this usually
      // resolves immediately; the order call runs alongside it rather than after.
      const [sdkLoaded, paymentData] = await Promise.all([
        sdkReady.current || loadRazorpayScript(),
        bookingService.initiatePayment(createdBooking.id, 'ONLINE'),
      ]);

      // The admin has switched online payments to Zoho (Settings > Payments).
      if (paymentData?.gateway === "ZOHO") {
        const zohoPaymentId = await openZohoCheckout(paymentData.zoho, {
          amount: paymentData.amount,
          description: "Booking Payment",
        });
        if (!zohoPaymentId) return; // closed the window without paying

        try {
          await bookingService.verifyPayment({
            bookingId: createdBooking.id,
            zohoSessionId: paymentData.zoho.sessionId,
            zohoPaymentId,
            method: 'ONLINE'
          });
        } catch (err) {
          toast.error(err.response?.data?.message || "Payment verification failed. Please contact support.");
          return;
        }
        setLatestBooking(fullBookingInfo);
        resetBooking();
        navigate("/user/booking/success");
        return;
      }

      if (!sdkLoaded || !window.Razorpay) {
        toast.error("Could not load the payment window. Please check your connection and try again.");
        return;
      }

      if (!paymentData?.razorpayKeyId || !paymentData?.razorpayOrderId) {
        throw new Error("Payment gateway is not configured correctly. Please contact support.");
      }
      
      const options = {
        key: paymentData.razorpayKeyId,
        amount: paymentData.amount * 100,
        currency: paymentData.currency || "INR",
        name: "Swoop EVs",
        description: "Booking Payment",
        order_id: paymentData.razorpayOrderId,
        handler: async function (response) {
          try {
            await bookingService.verifyPayment({
              bookingId: createdBooking.id,
              razorpayOrderId: response.razorpay_order_id,
              razorpayPaymentId: response.razorpay_payment_id,
              razorpaySignature: response.razorpay_signature,
              method: 'ONLINE'
            });
            setLatestBooking(fullBookingInfo);
            resetBooking();
            navigate("/user/booking/success");
          } catch (err) {
            alert("Payment verification failed. Please contact support.");
          }
        },
        theme: { color: "#ea580c" },
      };

      const paymentObject = new window.Razorpay(options);
      paymentObject.on('payment.failed', function (response) {
        alert("Payment failed! Please try again.");
      });
      paymentObject.open();

    } catch (error) {
      console.error(error);
      const responseData = error.response?.data;
      // A checkout widget error (no HTTP response) carries its own message.
      let errorMessage = responseData?.message || (!error.response && error.message) || "Failed to process payment";
      
      // If there are validation details, show what is missing/invalid
      if (responseData?.error?.details) {
        const details = Array.isArray(responseData.error.details) 
          ? responseData.error.details.map(d => d.message || d).join(', ')
          : JSON.stringify(responseData.error.details);
        errorMessage = `Validation Error: ${details}`;
      } else if (responseData?.error && typeof responseData.error === 'string') {
        errorMessage = responseData.error;
      }
      
      toast.error(errorMessage);
    } finally {
      setProcessing(false);
    }
  };

  return (
    <main className="page-padding">
      <PageHeader showBack subtitle="Step 6 of 6" title="Payment" />

      <div className="mb-6 flex w-full items-center justify-center">
        {[1, 2, 3, 4, 5, 6].map((step, index, arr) => (
          <div key={step} className="flex items-center">
            <div
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${
                step === 6 ? "bg-app-primary text-white" : step < 6 ? "bg-app-primary/20 text-app-primary" : "bg-app text-app-subtle"
              }`}
            >
              {step}
            </div>
            {index < arr.length - 1 && (
              <div className={`h-[2px] w-6 sm:w-8 mx-1 ${step < 6 ? "bg-app-primary/20" : "bg-app"}`} />
            )}
          </div>
        ))}
      </div>

      <section className="surface-card p-4">
        <p className="text-xs text-app-subtle">Total Amount</p>
        <h2 className="mt-1 text-[30px] font-semibold text-app-text">{formatCurrency(pricing.total)}</h2>
        {appliedCoupon ? (
          <div className="mt-4 flex items-center justify-between rounded-xl border border-green-200 bg-green-50 px-4 py-3">
            <div>
              <p className="text-sm font-semibold text-green-700">{appliedCoupon} applied</p>
              <p className="text-xs text-green-600">
                You saved {formatCurrency(pricing.discountAmount)}
              </p>
            </div>
            <button
              type="button"
              onClick={handleRemoveCoupon}
              className="flex items-center gap-1 text-xs font-semibold text-green-700 hover:text-green-900"
            >
              <X className="h-3.5 w-3.5" /> Remove
            </button>
          </div>
        ) : (
          <div className="mt-4">
            <div className="flex items-center gap-2 rounded-xl bg-app-muted px-4 py-2">
              <input
                type="text"
                value={couponInput}
                onChange={(e) => {
                  setCouponInput(e.target.value.toUpperCase());
                  setCouponError("");
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleApplyCoupon();
                  }
                }}
                placeholder="Apply promo code"
                className="flex-1 bg-transparent text-sm text-app-text placeholder:text-app-subtle focus:outline-none"
              />
              <button
                type="button"
                onClick={handleApplyCoupon}
                disabled={couponChecking || !couponInput.trim()}
                className="flex items-center gap-1 text-xs font-semibold text-app-primary disabled:opacity-40"
              >
                {couponChecking && <Loader2 className="h-3.5 w-3.5 animate-spin" />} APPLY
              </button>
            </div>
            {couponError && <p className="mt-2 text-xs text-red-600">{couponError}</p>}
          </div>
        )}
      </section>

      {canDeferDeposit && (
        <section className="mt-5 surface-card p-4">
          <h2 className="text-base font-semibold text-app-text">How much to pay now</h2>
          <div className="mt-4 space-y-3">
            {[
              {
                id: "FULL",
                title: `Pay full amount ${formatCurrency(pricing.total)}`,
                description: "Rent and security deposit together",
              },
              {
                id: "RENT_ONLY",
                title: `Pay rent now ${formatCurrency(pricing.total - pricing.securityDeposit)}`,
                description: `Security deposit ${formatCurrency(pricing.securityDeposit)} within ${depositPayLater.days} day${depositPayLater.days === 1 ? "" : "s"} of pickup`,
              },
            ].map(({ id, title, description }) => (
              <button
                key={id}
                onClick={() => setPayPlan(id)}
                className={`flex w-full items-center justify-between rounded-[18px] border p-4 text-left transition ${
                  payPlan === id ? "border-app-primary bg-[#13301F]/30" : "border-app-border bg-app-card hover:border-app-primary/50"
                }`}
                type="button"
              >
                <div>
                  <p className="text-sm font-semibold text-app-text">{title}</p>
                  <p className="text-xs text-app-subtle">{description}</p>
                </div>
                <div className={`h-5 w-5 flex shrink-0 items-center justify-center rounded-full border-2 ${payPlan === id ? "border-app-primary bg-app-primary" : "border-app-border"}`}>
                  {payPlan === id && <div className="h-2 w-2 rounded-full bg-app-card" />}
                </div>
              </button>
            ))}
          </div>
          {deferDeposit && (
            <p className="mt-3 text-xs text-app-subtle">
              The deposit is paid the same way as this payment. You will get a reminder before it is due.
            </p>
          )}
        </section>
      )}

      <section className="mt-5 surface-card p-4">
        <h2 className="text-base font-semibold text-app-text">Recommended</h2>
        <div className="mt-4 space-y-3">
          {availableMethods.map(({ id, title, description, icon: Icon }) => {
            const isWallet = id === "WALLET";
            const subtitle = !isWallet
              ? description
              : wallet.loading
                ? "Checking balance..."
                : walletUsable
                  ? `Balance ${formatCurrency(wallet.balance)} - enough for this booking`
                  : `Balance ${formatCurrency(wallet.balance)} - ${formatCurrency(walletShort)} short`;

            return (
            <button
              key={id}
              onClick={() => setPaymentMode(id)}
              className={`flex w-full items-center justify-between rounded-[18px] border p-4 text-left transition ${
                paymentMode === id ? "border-app-primary bg-[#13301F]/30" : "border-app-border bg-app-card hover:border-app-primary/50"
              }`}
              type="button"
            >
              <div className="flex items-center gap-3">
                <div className={`rounded-2xl p-3 ${paymentMode === id ? "bg-app-primary text-white" : "bg-[#13301F] text-app-primary"}`}>
                  <Icon size={18} />
                </div>
                <div>
                  <p className="text-sm font-semibold text-app-text">{title}</p>
                  <p className={`text-xs ${isWallet && !wallet.loading && !walletUsable ? "text-red-400" : "text-app-subtle"}`}>
                    {subtitle}
                  </p>
                </div>
              </div>
              <div className={`h-5 w-5 flex items-center justify-center rounded-full border-2 ${paymentMode === id ? "border-app-primary bg-app-primary" : "border-app-border"}`}>
                {paymentMode === id && <div className="h-2 w-2 rounded-full bg-app-card" />}
              </div>
            </button>
            );
          })}
        </div>
      </section>

      <div className="mt-5">
        <PriceBreakdown pricing={pricing} depositLater={deferDeposit} />
      </div>

      <p className="mt-6 text-xs text-app-subtle text-center px-4">
        By proceeding with the payment, you agree to our <span onClick={() => setShowTerms(!showTerms)} className="underline cursor-pointer hover:text-app-text">Terms & Conditions</span>.
      </p>

      {showTerms && (
        <div 
          className="mt-4 p-4 bg-app-muted border border-app-border rounded-lg text-xs text-app-subtle max-h-60 overflow-y-auto show-scrollbar overscroll-contain"
          onWheel={(e) => e.stopPropagation()}
        >
          {termsContent ? (
            <pre className="whitespace-pre-wrap font-sans">{termsContent}</pre>
          ) : (
            <p>Loading terms and conditions...</p>
          )}
        </div>
      )}

      <Button className="mt-5 w-full" onClick={handlePay} disabled={processing || (paymentMode === "WALLET" && !walletUsable)}>
        {processing
          ? "Processing..."
          : paymentMode === "WALLET" && !walletUsable
            ? wallet.loading ? "Checking wallet..." : `Add ${formatCurrency(walletShort)} to your wallet`
            : paymentMode === "ONLINE"
              ? `Pay Now ${formatCurrency(payNowAmount)}`
              : "Confirm Booking"}
      </Button>
    </main>
  );
};

export default PaymentPage;
