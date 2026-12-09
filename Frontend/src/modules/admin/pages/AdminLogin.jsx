import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  LockIcon as Lock,
  EyeIcon as Eye,
  EyeOffIcon as EyeOff,
} from "lucide-animated";
import { Mail } from "lucide-react";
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

  const inputCls =
    "block w-full pl-12 pr-4 py-3.5 rounded-full bg-white/80 text-[#1f2a24] placeholder:text-[#8a958d] text-[14px] border border-[#cfd8d1] shadow-[inset_0_1px_2px_rgba(0,0,0,0.04)] focus:border-[#1f2a24] focus:bg-white outline-none transition-colors";

  return (
    <div
      className="admin-scope min-h-screen w-full flex items-center justify-center p-4 sm:p-8 bg-[#dfe5df]"
      style={{ fontFamily: "Poppins, sans-serif" }}
    >
      {/* Framed panel */}
      <div className="relative w-full max-w-[1080px] min-h-[600px] rounded-[28px] overflow-hidden border border-white/70 shadow-[0_30px_60px_-20px_rgba(31,42,36,0.35)] bg-gradient-to-br from-[#aebfb1] via-[#8ea593] to-[#5f7a66] flex items-center justify-center lg:justify-end">

        {/* Decorative leaves */}
        <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 1080 640" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <g fill="#e6eee7" opacity="0.28">
            <path d="M-20 640C40 470 120 330 260 250C250 400 180 540 40 650Z" />
            <path d="M130 660C190 560 300 470 430 450C410 560 300 650 150 670Z" />
          </g>
          <g fill="#2f4a38" opacity="0.35">
            <path d="M60 -10C170 60 230 170 220 300C110 240 50 130 60 -10Z" />
            <path d="M260 -20C340 40 380 120 370 210C280 170 240 90 260 -20Z" />
            <path d="M-10 330C80 360 140 430 150 520C60 500 0 430 -10 330Z" />
          </g>
          <g fill="none" stroke="#f1f5f1" strokeOpacity="0.35" strokeWidth="1.5">
            <path d="M80 640C150 520 230 420 340 360" />
            <path d="M120 -10C170 70 190 150 190 240" />
          </g>
        </svg>

        {/* Brand + vehicles */}
        <div className="absolute left-8 top-8 hidden md:block">
          <p className="text-[#f1f5f1]/80 text-xs tracking-[0.25em] uppercase">Admin Console</p>
        </div>
        <div className="absolute left-0 top-0 bottom-0 w-[54%] hidden lg:block pointer-events-none">
          <div className="absolute top-[16%] left-0 right-0 text-center px-10">
            <h1
              className="text-white text-6xl xl:text-7xl leading-none"
              style={{ fontFamily: "'Playfair Display', serif", fontWeight: 700 }}
            >
              Swoop
            </h1>
            <p className="mt-3 text-[#f1f5f1]/85 text-sm">Smart rides. Better cities.</p>
          </div>

          {/* soft light disc behind the vehicles */}
          <div className="absolute bottom-[-12%] left-[4%] w-[92%] aspect-square rounded-full bg-[#eef3ee]/70 blur-[2px]" />
          {/* white-background photos are multiplied into the disc so the backdrop disappears */}
          <img
            src="/assets/category/dfafa.png"
            alt="Scooty"
            className="absolute bottom-[4%] left-[2%] w-[62%] mix-blend-multiply drop-shadow-[0_18px_18px_rgba(31,42,36,0.25)]"
          />
          <img
            src="/assets/category/image.png"
            alt="Electric scooty"
            className="absolute bottom-[14%] right-[-2%] w-[50%] mix-blend-multiply drop-shadow-[0_14px_14px_rgba(31,42,36,0.25)]"
          />
        </div>

        {/* Glass card */}
        <div className="relative z-10 w-full max-w-[380px] m-4 sm:m-8 lg:mr-16 rounded-[28px] bg-white/55 backdrop-blur-xl border border-white/70 shadow-[0_20px_40px_-12px_rgba(31,42,36,0.35)] px-7 py-9">

          <div className="text-center mb-7">
            <h3 className="text-[24px] font-medium text-[#1f2a24]">Welcome back</h3>
            <p className="text-[12px] text-[#4d5a52] mt-1">Sign in to the Swoop admin panel</p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                <Mail size={17} className="text-[#6b786f]" />
              </div>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={inputCls}
                placeholder="Enter your email"
              />
            </div>

            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-[#6b786f]">
                <Lock size={17} />
              </div>
              <input
                type={showPassword ? "text" : "password"}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={`${inputCls} pr-12`}
                placeholder="Enter your password"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute inset-y-0 right-0 pr-4 flex items-center text-[#6b786f] hover:text-[#1f2a24] transition-colors"
              >
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>

            <button
              type="submit"
              className="w-full mt-2 py-3.5 rounded-full bg-[#1f2a24] hover:bg-[#2c3b32] text-white text-[15px] font-medium shadow-[0_8px_18px_-6px_rgba(31,42,36,0.6)] transition-colors active:scale-[0.98]"
            >
              Login
            </button>
          </form>

          <p className="text-center text-[11px] text-[#4d5a52] mt-6">
            © 2025 Swoop. All rights reserved.
          </p>
        </div>
      </div>
    </div>
  );
}
