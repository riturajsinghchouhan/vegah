import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { 
  ShieldCheckIcon as ShieldCheck, 
  MapPinIcon as MapPin, 
  ZapIcon as Zap, 
  LockIcon as Lock, 
  EyeIcon as Eye, 
  EyeOffIcon as EyeOff,
  ArrowRightIcon as ArrowRight
} from "lucide-animated";
import { Shield, Headphones, Award, Mail } from "lucide-react";
import api from "../../../services/api";

export default function AdminLogin() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const handleLogin = async (e) => {
    e.preventDefault();
    try {
      console.log("Attempting login with:", { email: email.trim(), password: password.trim() });
      const response = await api.post("/admin/auth/login", { 
        email: email.trim(), 
        password: password.trim() 
      });
      const { accessToken, admin } = response.data.data;
      
      // We can store it as evora-session or admin_token, since the interceptor uses evora-session
      // Let's store it as evora-session so it works out of the box
      window.localStorage.setItem("evora-session", JSON.stringify({
        accessToken,
        user: admin,
      }));
      window.localStorage.setItem("admin_token", accessToken); // for legacy/other components
      
      navigate("/admin/dashboard");
    } catch (error) {
      console.error("Admin login failed", error);
      alert(error.response?.data?.message || "Login failed");
    }
  };

  return (
    <div className="admin-scope login-dark-bg min-h-screen relative overflow-hidden flex flex-col font-sans text-slate-200">

      {/* Background Graphic Elements */}
      {/* Dotted pattern top-left */}
      <div className="absolute top-10 left-10 opacity-30 hidden md:block">
        <svg width="60" height="60" viewBox="0 0 60 60" xmlns="http://www.w3.org/2000/svg">
          <pattern id="dots" x="0" y="0" width="15" height="15" patternUnits="userSpaceOnUse">
            <circle fill="#60a5fa" cx="2" cy="2" r="2"></circle>
          </pattern>
          <rect x="0" y="0" width="100%" height="100%" fill="url(#dots)"></rect>
        </svg>
      </div>

      {/* Dotted pattern bottom-right */}
      <div className="absolute bottom-20 right-10 opacity-30 hidden md:block">
        <svg width="80" height="80" viewBox="0 0 60 60" xmlns="http://www.w3.org/2000/svg">
          <pattern id="dots2" x="0" y="0" width="15" height="15" patternUnits="userSpaceOnUse">
            <circle fill="#60a5fa" cx="2" cy="2" r="2"></circle>
          </pattern>
          <rect x="0" y="0" width="100%" height="100%" fill="url(#dots2)"></rect>
        </svg>
      </div>

      {/* Large light blue/lime circles/waves */}
      <div className="absolute -top-[20%] left-[20%] w-[50vw] h-[50vw] rounded-full bg-blue-500/10 blur-3xl pointer-events-none"></div>
      <div className="absolute top-[30%] -left-[10%] w-[40vw] h-[40vw] rounded-full bg-violet-600/10 blur-3xl -z-10 pointer-events-none"></div>
      <div className="absolute bottom-0 left-0 w-64 h-64 bg-gradient-to-tr from-blue-600 to-[#D1FF42] rounded-tr-[100%] opacity-40 blur-sm z-0 pointer-events-none"></div>

      {/* Main Content Layout */}
      <div className="flex-1 max-w-[1440px] mx-auto w-full flex flex-col lg:flex-row relative z-10 px-6 sm:px-12 lg:px-20">
        
        {/* Left Panel - Branding & Marketing */}
        <div className="flex-1 flex flex-col justify-between py-10 lg:py-16 pr-0 lg:pr-10">
          
          {/* Logo */}
          <div className="flex items-center gap-3">
            <img src="/assets/swoop/icon-falcon-reversed.svg" alt="Swoop" className="h-10 w-auto" />
            <div>
              <h1 className="text-2xl font-black text-white tracking-tight">Swoop</h1>
              <p className="text-xs text-slate-400 font-medium">Smart Rides. Better Cities.</p>
            </div>
          </div>

          {/* Headlines */}
          <div className="my-16 lg:my-0 mt-20">
            <h2 className="text-5xl lg:text-7xl font-black text-white leading-[1.15] tracking-tight">
              Ride <span className="text-blue-400 drop-shadow-[0_0_18px_rgba(96,165,250,0.6)]">Smart.</span><br />
              Live <span className="text-blue-400 drop-shadow-[0_0_18px_rgba(96,165,250,0.6)]">Free.</span>
            </h2>
            <p className="mt-6 text-lg text-slate-400 max-w-sm leading-relaxed">
              Your trusted scooty rental partner for every journey.
            </p>
            <div className="w-12 h-1 bg-[#D1FF42] mt-8 rounded-full shadow-[0_0_14px_rgba(209,255,66,0.8)]"></div>

            {/* Feature Cards */}
            <div className="login-glass flex flex-wrap gap-4 mt-16 p-4 rounded-3xl max-w-fit">
              <div className="text-center px-4 py-2">
                <div className="w-10 h-10 mx-auto bg-blue-500/15 text-blue-400 ring-1 ring-blue-400/30 shadow-[0_0_14px_rgba(59,130,246,0.35)] rounded-full flex items-center justify-center mb-3">
                  <ShieldCheck size={20} />
                </div>
                <div className="text-xs font-bold text-white">Safe & Reliable</div>
                <div className="text-[10px] text-slate-400 mt-0.5">Well maintained</div>
              </div>
              <div className="text-center px-4 py-2 border-l border-slate-600/50">
                <div className="w-10 h-10 mx-auto bg-blue-500/15 text-blue-400 ring-1 ring-blue-400/30 shadow-[0_0_14px_rgba(59,130,246,0.35)] rounded-full flex items-center justify-center mb-3">
                  <MapPin size={20} />
                </div>
                <div className="text-xs font-bold text-white">Wide Coverage</div>
                <div className="text-[10px] text-slate-400 mt-0.5">Across your city</div>
              </div>
              <div className="text-center px-4 py-2 border-l border-slate-600/50">
                <div className="w-10 h-10 mx-auto bg-blue-500/15 text-blue-400 ring-1 ring-blue-400/30 shadow-[0_0_14px_rgba(59,130,246,0.35)] rounded-full flex items-center justify-center mb-3">
                  <Zap size={20} />
                </div>
                <div className="text-xs font-bold text-white">Easy Booking</div>
                <div className="text-[10px] text-slate-400 mt-0.5">In just a few clicks</div>
              </div>
            </div>
          </div>

          {/* Footer Left */}
          <div className="text-xs text-slate-500 font-medium mt-10 lg:mt-0">
            © 2025 Swoop. All rights reserved.
          </div>
        </div>

        {/* Right Panel - Login Card */}
        <div className="flex-1 flex flex-col justify-center items-center lg:items-end py-10 lg:py-16 relative w-full">
          
          <div className="login-glass p-10 lg:p-14 rounded-[2.5rem] w-full max-w-[460px] relative z-20">

            {/* Form Header */}
            <div className="flex flex-col items-center text-center mb-10">
              <div className="w-20 h-20 bg-blue-500/10 ring-1 ring-blue-400/30 rounded-full flex items-center justify-center shadow-[0_0_30px_rgba(59,130,246,0.4)] mb-6 relative">
                <div className="absolute inset-0 bg-blue-500/20 rounded-full blur-md"></div>
                <img src="/assets/swoop/icon-falcon-reversed.svg" alt="Swoop" className="h-9 w-auto relative z-10" />
              </div>
              <h3 className="text-[28px] font-black text-white">Welcome Back</h3>
              <p className="text-[15px] text-slate-400 mt-2 font-medium">Login to continue your ride</p>
            </div>

            {/* Form */}
            <form onSubmit={handleLogin} className="space-y-6">
              
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-2 pl-1">Email</label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                    <Mail size={20} className="text-slate-500" />
                  </div>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="login-input block w-full pl-12 pr-4 py-4 rounded-2xl focus:ring-4 focus:ring-blue-500/25 focus:border-blue-400 text-[15px] font-medium transition-all outline-none"
                    placeholder="Enter your email"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-2 pl-1">Password</label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                    <Lock size={20} className="text-slate-500" />
                  </div>
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="login-input block w-full pl-12 pr-12 py-4 rounded-2xl focus:ring-4 focus:ring-blue-500/25 focus:border-blue-400 text-[15px] font-medium transition-all outline-none"
                    placeholder="Enter your password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-4 flex items-center text-slate-500 hover:text-slate-300 transition-colors"
                  >
                    {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
                  </button>
                </div>
              </div>

              <div className="pt-4">
                <button
                  type="submit"
                  className="w-full flex justify-between items-center py-4 px-6 rounded-2xl shadow-[0_0_24px_rgba(59,130,246,0.45)] text-[15px] font-bold text-white bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 transition-all hover:shadow-[0_0_34px_rgba(96,165,250,0.65)] hover:-translate-y-0.5 active:scale-95 group"
                >
                  <span className="mx-auto pl-6">Login</span>
                  <ArrowRight size={20} className="group-hover:translate-x-1 transition-transform" />
                </button>
              </div>

            </form>
          </div>

          {/* Footer Right - Mini Features */}
          <div className="flex flex-wrap justify-center lg:justify-end gap-6 mt-12 lg:absolute lg:bottom-12 w-full lg:right-10">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-full border border-blue-400/30 flex items-center justify-center text-blue-400 bg-slate-900/70 shadow-[0_0_12px_rgba(59,130,246,0.3)]">
                <Shield size={14} />
              </div>
              <div>
                <div className="text-[10px] font-bold text-white">Secure Payments</div>
                <div className="text-[9px] text-slate-400">100% safe & secure</div>
              </div>
            </div>
            
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-full border border-blue-400/30 flex items-center justify-center text-blue-400 bg-slate-900/70 shadow-[0_0_12px_rgba(59,130,246,0.3)]">
                <Headphones size={14} />
              </div>
              <div>
                <div className="text-[10px] font-bold text-white">24/7 Support</div>
                <div className="text-[9px] text-slate-400">We're here to help</div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-full border border-blue-400/30 flex items-center justify-center text-blue-400 bg-slate-900/70 shadow-[0_0_12px_rgba(59,130,246,0.3)]">
                <Award size={14} />
              </div>
              <div>
                <div className="text-[10px] font-bold text-white">Best Prices</div>
                <div className="text-[9px] text-slate-400">Affordable rides</div>
              </div>
            </div>
          </div>

        </div>
      </div>
    </div>
  );
}
