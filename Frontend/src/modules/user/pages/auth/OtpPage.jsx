import { ArrowLeft, ArrowRight, ShieldCheck } from "lucide-react";
import { useState, useRef, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../../../hooks/useAuth";

const RESEND_SECONDS = 30;

const OtpPage = () => {
  const routerLocation = useLocation();
  const navigate = useNavigate();
  const { requestOtp, verifyOtp, user } = useAuth();
  const [otp, setOtp] = useState(["", "", "", ""]);
  const [loading, setLoading] = useState(false);
  // A rejected OTP used to be swallowed into console.error, so the screen looked
  // identical whether the code was right or wrong.
  const [error, setError] = useState("");
  // Count down to a fixed time, so the timer stays right even if the browser
  // pauses it while the user is in their SMS app.
  const [resendAt, setResendAt] = useState(() => Date.now() + RESEND_SECONDS * 1000);
  const [secondsLeft, setSecondsLeft] = useState(RESEND_SECONDS);
  const [resending, setResending] = useState(false);
  const inputRefs = useRef([]);
  // Track whether OTP was actually submitted (not just mounted while already logged in)
  const otpSubmitted = useRef(false);

  // Auto-focus first input on mount
  useEffect(() => {
    if (inputRefs.current[0]) {
      inputRefs.current[0].focus();
    }
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      const left = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left === 0) clearInterval(interval);
    }, 1000);
    return () => clearInterval(interval);
  }, [resendAt]);

  // Safe navigation after authentication state updates
  // Only triggers when OTP was actually submitted (not on initial mount)
  useEffect(() => {
    if (user && otpSubmitted.current) {
      const timer = setTimeout(() => {
        if (user.fullName?.startsWith("User ")) {
          navigate("/user/auth/name", { replace: true });
        } else {
          navigate("/user/home", { replace: true });
        }
      }, 10);
      return () => clearTimeout(timer);
    }
  }, [user, navigate]);

  const handleChange = (index, value) => {
    if (value.length > 1) return; // Prevent multiple chars
    const newOtp = [...otp];
    newOtp[index] = value;
    setOtp(newOtp);
    if (error) setError("");

    // Auto-focus next input
    if (value && index < 3) {
      inputRefs.current[index + 1].focus();
    }
  };

  const handleKeyDown = (index, e) => {
    if (e.key === "Backspace" && !otp[index] && index > 0) {
      inputRefs.current[index - 1].focus();
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const otpString = otp.join("");
    if (otpString.length < 4) return;
    
    setLoading(true);
    try {
      // Mark that OTP was submitted BEFORE calling verifyOtp
      // so the useEffect knows it's safe to navigate
      otpSubmitted.current = true;

      await verifyOtp(phoneNumber, otpString);
      
      // Save city to localStorage so it acts as the user's active zone
      if (city) {
        localStorage.setItem("userCity", city);
      }
      
      // Navigation is now handled by the useEffect above
      // once the AuthContext properly updates the 'user' state.

    } catch (err) {
      console.error("OTP verification failed", err);
      otpSubmitted.current = false; // Reset on failure
      setError(
        err?.response?.data?.message ||
        "That code is not right. Check the OTP and try again."
      );
      setOtp(["", "", "", ""]);
      inputRefs.current[0]?.focus();
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (secondsLeft > 0 || resending || loading) return;
    if (!routerLocation.state?.phone) {
      navigate("/user/login", { replace: true });
      return;
    }

    setResending(true);
    setError("");
    try {
      await requestOtp(phoneNumber);
      setOtp(["", "", "", ""]);
      inputRefs.current[0]?.focus();
      setSecondsLeft(RESEND_SECONDS);
      setResendAt(Date.now() + RESEND_SECONDS * 1000);
    } catch (err) {
      console.error("OTP resend failed", err);
      setError(
        err?.response?.data?.message || "Could not resend the OTP. Please try again."
      );
    } finally {
      setResending(false);
    }
  };

  const isOtpComplete = otp.every(digit => digit !== "");
  const phoneNumber = routerLocation.state?.phone ?? "your phone number";
  const city = routerLocation.state?.city ?? "";

  return (
    <div className="h-[100dvh] w-full max-w-[430px] mx-auto relative flex flex-col justify-end p-5 font-sans overflow-hidden bg-app-muted shadow-2xl">
      
      {/* Background Image Layer */}
      <img 
        src="/assets/loginpagebg.png" 
        alt="Background"
        className="absolute inset-0 w-full h-full object-cover object-top z-0"
      />
      
      {/* Back Button */}
      <button 
        onClick={() => navigate(-1)}
        className="absolute top-8 left-6 z-30 w-10 h-10 bg-app-card/80 backdrop-blur-md rounded-full flex items-center justify-center shadow-sm hover:bg-app-card transition-colors"
      >
        <ArrowLeft size={20} className="text-app-text" />
      </button>
      
      {/* Spacer to push card to bottom */}
      <div className="flex-1" />

      {/* --- Form Container (White Card) --- */}
      <div className="relative z-20 bg-app-card w-full max-w-md mx-auto rounded-[32px] px-6 py-8 shadow-[0_20px_50px_rgba(0,0,0,0.1)] mb-20 transition-all duration-500 ease-out focus-within:-translate-y-8 focus-within:shadow-[0_40px_80px_rgba(0,0,0,0.15)]">
        
        <div className="mb-8">
          <h1 className="text-[24px] font-bold text-app-text leading-tight">Verify Mobile</h1>
          <p className="text-[14px] text-app-subtle mt-2">
            Code sent to <span className="font-semibold text-app-text">{phoneNumber}</span>
          </p>
        </div>

        <form onSubmit={handleSubmit} className="w-full max-w-md mx-auto">
          
          <div className="flex items-center justify-between gap-3 mb-6">
            {otp.map((digit, index) => (
              <input
                key={index}
                ref={el => inputRefs.current[index] = el}
                type="tel"
                maxLength={1}
                value={digit}
                onChange={(e) => handleChange(index, e.target.value.replace(/\D/g, ''))}
                onKeyDown={(e) => handleKeyDown(index, e)}
                className="w-[60px] h-[64px] rounded-[16px] border-2 border-app-border bg-app text-center text-[24px] font-bold text-app-text outline-none focus:border-[#2E7BE0] focus:bg-app-card focus:ring-4 focus:ring-[#2E7BE0]/10 transition-all"
              />
            ))}
          </div>

          {error && (
            <p role="alert" className="-mt-3 mb-5 text-[13px] font-semibold text-red-400">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between mb-8">
            <p className="text-[13px] text-app-subtle font-medium">Didn't receive code?</p>
            <button
              type="button"
              onClick={handleResend}
              disabled={secondsLeft > 0 || resending || loading}
              className="text-[13px] font-bold text-[#D1FF42] enabled:hover:underline disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {resending
                ? "Sending..."
                : secondsLeft > 0
                  ? `Resend in 00:${String(secondsLeft).padStart(2, "0")}`
                  : "Resend OTP"}
            </button>
          </div>

          {/* Continue Button */}
          <button 
            type="submit"
            disabled={loading || !isOtpComplete}
            className="w-full h-[52px] bg-[#D1FF42] hover:bg-[#A9CF2A] disabled:opacity-50 disabled:cursor-not-allowed text-[#1A2230] text-[16px] font-bold rounded-[16px] flex items-center justify-center transition-all shadow-md active:scale-[0.98]"
          >
            {loading ? "Verifying..." : "Verify and proceed"}
            {!loading && <ArrowRight size={18} className="ml-2" />}
          </button>

          <div className="mt-6 bg-app-muted rounded-[16px] p-4 flex items-center gap-3">
            <div className="w-8 h-8 rounded-full bg-app-card flex items-center justify-center shrink-0 border border-app-border">
              <ShieldCheck size={16} className="text-[#D1FF42]" />
            </div>
            <div>
              <p className="text-[12px] font-bold text-app-text leading-tight">Secure verification</p>
              <p className="text-[11px] text-app-subtle mt-0.5">Your session is protected</p>
            </div>
          </div>

        </form>
      </div>

    </div>
  );
};

export default OtpPage;
