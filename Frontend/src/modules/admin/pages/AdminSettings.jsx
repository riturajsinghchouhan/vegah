import React, { useState, useEffect } from "react";
import { Save, Building, Calendar, DollarSign, Bell, Shield, User, Loader2, BatteryCharging, CreditCard } from "lucide-react";

// The gateways the Payments tab offers. The server reports which have their
// credentials in .env (paymentGatewayStatus); a missing one cannot be picked.
const PAYMENT_GATEWAYS = [
  { id: "RAZORPAY", name: "Razorpay", env: "RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET" },
  { id: "ZOHO", name: "Zoho Payments", env: "ZOHO_PAY_*" },
];
import { adminService } from "../services/adminService";
import SwapAccessSettings from "../components/SwapAccessSettings";
import { WriteOnly, useCanWrite } from "../context/AdminAccessContext";

export default function AdminSettings() {
  const canWrite = useCanWrite();
  const [activeTab, setActiveTab] = useState("General");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingContent, setEditingContent] = useState(null);

  const [settings, setSettings] = useState({
    appName: "Swoop Rentals",
    supportEmail: "support@vegah.com",
    supportPhone: "+91 98765 43210",
    address: "Koramangala, Bangalore",
    minDurationHours: "2",
    maxDurationDays: "30",
    advanceBookingDays: "15",
    freeCancellationHours: "24",
    // Cash on delivery. On unless an admin turns it off; see Booking tab.
    codEnabled: true,
    // Pay the rent at booking and the security deposit later. Off unless an
    // admin turns it on; see Booking tab.
    depositPayLaterEnabled: false,
    depositPayLaterDays: "3",
    // Which gateway takes online payments; see Payments tab.
    paymentGateway: "RAZORPAY",
    securityDeposit: "1000",
    // Late returns are billed per day at this rate, after the grace days below.
    lateFeePerDay: "0",
    lateFeeGraceDays: "0",
    weekendSurgePercent: "10",
    emailNotifications: true,
    smsAlerts: true,
    pushNotifications: false,
    termsContent: "Terms and Conditions go here...",
    privacyContent: "Privacy Policy goes here...",
    supportContent: "Support information goes here...",
  });

  useEffect(() => {
    const fetchSettings = async () => {
      try {
        setLoading(true);
        const data = await adminService.getSettings();
        if (data && Object.keys(data).length > 0) {
          setSettings((prev) => ({ ...prev, ...data }));
        }
      } catch (err) {
        console.error("Error loading settings:", err);
      } finally {
        setLoading(false);
      }
    };
    fetchSettings();
  }, []);

  const handleSave = async (e) => {
    e.preventDefault();
    try {
      setSaving(true);
      // The per-rider swap list is saved by its own switches (Battery Swap tab).
      const payload = { ...settings };
      delete payload.swapBlockedUsers;
      delete payload.paymentGatewayStatus;
      await adminService.updateSettings(payload);
      alert("Settings updated successfully!");
    } catch (err) {
      alert(err.response?.data?.message || "Failed to save settings");
    } finally {
      setSaving(false);
    }
  };

  const tabs = [
    { id: "General", icon: Building },
    { id: "Booking", icon: Calendar },
    { id: "Pricing", icon: DollarSign },
    { id: "Payments", icon: CreditCard },
    { id: "Notifications", icon: Bell },
    { id: "Battery Swap", icon: BatteryCharging },
    { id: "Admin", icon: Shield },
  ];

  return (
    <div className="space-y-6 pb-8 max-w-[1200px] mx-auto">


      {/* Header */}
      <div className="admin-page-header">
        <h1 className="text-2xl font-bold tracking-tight text-gray-900">Settings</h1>
        <p className="text-sm text-gray-500 mt-1">Dashboard &gt; Settings</p>
      </div>

      <div className="flex flex-col md:flex-row gap-6">
        {/* Sidebar Tabs */}
        <div className="w-full md:w-64 shrink-0">
          <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-2 flex flex-col gap-1">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center gap-3 px-4 py-3 rounded-lg text-sm font-medium transition-colors ${
                    isActive 
                      ? 'bg-blue-50 text-blue-700' 
                      : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                  }`}
                >
                  <Icon className={`w-5 h-5 ${isActive ? 'text-blue-600' : 'text-gray-400'}`} />
                  {tab.id}
                </button>
              );
            })}
          </div>
        </div>

        {/* Content Area */}
        <div className="flex-1">
          <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
            {loading ? (
              <div className="flex items-center justify-center p-12 text-gray-500">
                <Loader2 className="w-6 h-6 animate-spin mr-2" /> Loading settings...
              </div>
            ) : (
              <form onSubmit={handleSave}>
               <fieldset disabled={!canWrite} className="contents">
                {/* General Settings */}
                {activeTab === "General" && (
                  <div>
                    <div className="p-6 border-b border-gray-100">
                      <h3 className="text-lg font-semibold text-gray-900">General Settings</h3>
                      <p className="text-sm text-gray-500 mt-1">Manage your application's basic information.</p>
                    </div>
                    <div className="p-6 space-y-6">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Application Name</label>
                          <input 
                            type="text" 
                            value={settings.appName}
                            onChange={(e) => setSettings({ ...settings, appName: e.target.value })}
                            className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none" 
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Support Email</label>
                          <input 
                            type="email" 
                            value={settings.supportEmail}
                            onChange={(e) => setSettings({ ...settings, supportEmail: e.target.value })}
                            className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none" 
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Support Phone</label>
                          <input 
                            type="text" 
                            value={settings.supportPhone}
                            onChange={(e) => setSettings({ ...settings, supportPhone: e.target.value })}
                            className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none" 
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Address</label>
                          <input 
                            type="text" 
                            value={settings.address}
                            onChange={(e) => setSettings({ ...settings, address: e.target.value })}
                            className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none" 
                          />
                        </div>
                      </div>
                    </div>
                    <div className="p-6 border-t border-gray-100">
                      <h3 className="text-lg font-semibold text-gray-900 mb-4">App Pages Content</h3>
                      <div className="flex flex-wrap gap-4">
                        <button
                          type="button"
                          onClick={() => setEditingContent({ key: 'termsContent', title: 'Terms & Conditions' })}
                          className="px-4 py-2 bg-white border border-gray-300 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
                        >
                          Edit Terms & Conditions
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingContent({ key: 'privacyContent', title: 'Privacy Policy' })}
                          className="px-4 py-2 bg-white border border-gray-300 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
                        >
                          Edit Privacy Policy
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingContent({ key: 'supportContent', title: 'Support Info' })}
                          className="px-4 py-2 bg-white border border-gray-300 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
                        >
                          Edit Support Info
                        </button>
                      </div>
                      
                      {/* Inline Editor */}
                      {editingContent && (
                        <div className="mt-6 border border-gray-200 rounded-xl overflow-hidden shadow-sm bg-white">
                          <div className="bg-gray-50 border-b border-gray-200 px-4 py-3 flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <div className="w-2 h-2 rounded-full bg-orange-400"></div>
                              <h3 className="font-medium text-gray-800">Editing {editingContent.title}</h3>
                            </div>
                            <button 
                              type="button"
                              onClick={() => setEditingContent(null)}
                              className="text-gray-500 hover:text-gray-700 text-sm font-medium"
                            >
                              Close
                            </button>
                          </div>
                          <div className="p-4">
                            <textarea 
                              className="w-full h-[400px] p-4 border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none resize-none overflow-y-auto show-scrollbar"
                              value={settings[editingContent.key]}
                              onChange={(e) => setSettings({ ...settings, [editingContent.key]: e.target.value })}
                              onWheel={(e) => e.stopPropagation()}
                            />
                            <div className="mt-4 flex justify-between items-center text-sm">
                              <span className="text-gray-500">Tip: Don't forget to save changes below.</span>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Booking Settings */}
                {activeTab === "Booking" && (
                  <div>
                    <div className="p-6 border-b border-gray-100">
                      <h3 className="text-lg font-semibold text-gray-900">Booking Rules</h3>
                      <p className="text-sm text-gray-500 mt-1">Configure rental limits and cancellation policies.</p>
                    </div>
                    <div className="p-6 space-y-6">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Min Rental Duration (Hours)</label>
                          <input 
                            type="number" 
                            value={settings.minDurationHours}
                            onChange={(e) => setSettings({ ...settings, minDurationHours: e.target.value })}
                            className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none" 
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Max Rental Duration (Days)</label>
                          <input 
                            type="number" 
                            value={settings.maxDurationDays}
                            onChange={(e) => setSettings({ ...settings, maxDurationDays: e.target.value })}
                            className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none" 
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Advance Booking Limit (Days)</label>
                          <input 
                            type="number" 
                            value={settings.advanceBookingDays}
                            onChange={(e) => setSettings({ ...settings, advanceBookingDays: e.target.value })}
                            className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none" 
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Free Cancellation Window (Hours)</label>
                          <input 
                            type="number" 
                            value={settings.freeCancellationHours}
                            onChange={(e) => setSettings({ ...settings, freeCancellationHours: e.target.value })}
                            className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none" 
                          />
                        </div>
                      </div>

                      <div className="border-t border-gray-100 pt-6">
                        <div className="flex items-start justify-between gap-6">
                          <div>
                            <p className="font-medium text-gray-900">Cash on Delivery</p>
                            <p className="text-sm text-gray-500 mt-1">
                              Let riders choose &ldquo;pay cash at the hub&rdquo; at checkout and when extending a rental.
                            </p>
                            {!Boolean(settings.codEnabled) && (
                              <p className="text-sm text-amber-700 mt-2">
                                Off: new bookings and extensions must be paid online or from the wallet. Bookings already
                                running on cash are unaffected, and the hub still collects what is owed.
                              </p>
                            )}
                          </div>
                          <input
                            type="checkbox"
                            checked={Boolean(settings.codEnabled)}
                            onChange={(e) => setSettings({ ...settings, codEnabled: e.target.checked })}
                            className="w-5 h-5 text-blue-600 rounded shrink-0 mt-0.5"
                          />
                        </div>
                      </div>

                      <div className="border-t border-gray-100 pt-6">
                        <div className="flex items-start justify-between gap-6">
                          <div>
                            <p className="font-medium text-gray-900">Pay Security Deposit Later</p>
                            <p className="text-sm text-gray-500 mt-1">
                              Let riders choose at checkout to pay only the rent now and the security deposit after pickup.
                            </p>
                            {!(settings.depositPayLaterEnabled === true || settings.depositPayLaterEnabled === "true") && (
                              <p className="text-sm text-gray-500 mt-2">
                                Off: every booking is paid in full at checkout. Bookings that already deferred their
                                deposit still have to pay it.
                              </p>
                            )}
                          </div>
                          <input
                            type="checkbox"
                            checked={settings.depositPayLaterEnabled === true || settings.depositPayLaterEnabled === "true"}
                            onChange={(e) => setSettings({ ...settings, depositPayLaterEnabled: e.target.checked })}
                            className="w-5 h-5 text-blue-600 rounded shrink-0 mt-0.5"
                          />
                        </div>
                        {(settings.depositPayLaterEnabled === true || settings.depositPayLaterEnabled === "true") && (
                          <div className="mt-4 max-w-xs">
                            <label className="block text-sm font-medium text-gray-700 mb-1">Deposit Due Within (Days after pickup)</label>
                            <input
                              type="number"
                              min="0"
                              value={settings.depositPayLaterDays}
                              onChange={(e) => setSettings({ ...settings, depositPayLaterDays: e.target.value })}
                              className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                            />
                            <p className="text-xs text-gray-500 mt-1">
                              The rider and admins get a reminder from a day before it is due until it is paid.
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Pricing Settings */}
                {activeTab === "Pricing" && (
                  <div>
                    <div className="p-6 border-b border-gray-100">
                      <h3 className="text-lg font-semibold text-gray-900">Default Pricing & Fees</h3>
                      <p className="text-sm text-gray-500 mt-1">Set global base prices and late fee penalties.</p>
                    </div>
                    <div className="p-6 space-y-6">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Default Security Deposit (₹)</label>
                          <input 
                            type="number" 
                            value={settings.securityDeposit}
                            onChange={(e) => setSettings({ ...settings, securityDeposit: e.target.value })}
                            className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none" 
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Late Return Fee (per day) (₹)</label>
                          <input
                            type="number"
                            min="0"
                            value={settings.lateFeePerDay}
                            onChange={(e) => setSettings({ ...settings, lateFeePerDay: e.target.value })}
                            className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                          />
                          <p className="mt-1 text-xs text-gray-500">
                            Charged for every started day the vehicle is late. 0 means no late fee at all.
                          </p>
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Late Fee Grace (days)</label>
                          <input
                            type="number"
                            min="0"
                            value={settings.lateFeeGraceDays}
                            onChange={(e) => setSettings({ ...settings, lateFeeGraceDays: e.target.value })}
                            className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                          />
                          <p className="mt-1 text-xs text-gray-500">
                            Late days forgiven before charging. With 1 day grace and ₹
                            {Number(settings.lateFeePerDay) || 0}/day: 1 day late = ₹0, 2 days late = ₹
                            {Number(settings.lateFeePerDay) || 0}, 3 days late = ₹
                            {(Number(settings.lateFeePerDay) || 0) * 2}.
                          </p>
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Weekend Surge (%)</label>
                          <input 
                            type="number" 
                            value={settings.weekendSurgePercent}
                            onChange={(e) => setSettings({ ...settings, weekendSurgePercent: e.target.value })}
                            className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none" 
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Payment Gateway */}
                {activeTab === "Payments" && (
                  <div>
                    <div className="p-6 border-b border-gray-100">
                      <h3 className="text-lg font-semibold text-gray-900">Payment Gateway</h3>
                      <p className="text-sm text-gray-500 mt-1">
                        Choose which gateway riders pay through online: bookings, plan extensions and deferred deposits.
                      </p>
                    </div>
                    <div className="p-6 space-y-3 max-w-xl">
                      {PAYMENT_GATEWAYS.map((gateway) => {
                        const selected = String(settings.paymentGateway || "RAZORPAY").toUpperCase() === gateway.id;
                        // Unknown (older server) counts as available; the server still checks.
                        const available = settings.paymentGatewayStatus?.[gateway.id] !== false;
                        return (
                          <label
                            key={gateway.id}
                            className={`flex items-start gap-3 rounded-lg border p-4 ${
                              selected ? "border-blue-500 bg-blue-50" : "border-gray-200"
                            } ${available ? "cursor-pointer" : "cursor-not-allowed opacity-60"}`}
                          >
                            <input
                              type="radio"
                              name="paymentGateway"
                              value={gateway.id}
                              checked={selected}
                              disabled={!available && !selected}
                              onChange={() => setSettings({ ...settings, paymentGateway: gateway.id })}
                              className="w-4 h-4 text-blue-600 mt-1"
                            />
                            <div>
                              <p className="font-medium text-gray-900">{gateway.name}</p>
                              {available ? (
                                <p className="text-sm text-gray-500">Credentials found on the server.</p>
                              ) : (
                                <p className="text-sm text-amber-700">
                                  Not configured. Add {gateway.env} to the backend .env first.
                                </p>
                              )}
                            </div>
                          </label>
                        );
                      })}
                      <p className="text-xs text-gray-500 pt-2">
                        Switching only affects payments started after you save. A payment already in progress is
                        finished on the gateway it started on.
                      </p>
                    </div>
                  </div>
                )}

                {/* Notifications Settings */}
                {activeTab === "Notifications" && (
                  <div>
                    <div className="p-6 border-b border-gray-100">
                      <h3 className="text-lg font-semibold text-gray-900">Communication Alerts</h3>
                      <p className="text-sm text-gray-500 mt-1">Manage which channels send automated alerts to users and admins.</p>
                    </div>
                    <div className="p-6 space-y-6">
                      <div className="space-y-4 max-w-md">
                        <div className="flex items-center justify-between">
                          <div>
                            <p className="font-medium text-gray-900">Email Notifications</p>
                            <p className="text-sm text-gray-500">Send invoices and booking updates via email.</p>
                          </div>
                          <input 
                            type="checkbox" 
                            checked={Boolean(settings.emailNotifications)}
                            onChange={(e) => setSettings({ ...settings, emailNotifications: e.target.checked })}
                            className="w-5 h-5 text-blue-600 rounded"
                          />
                        </div>
                        
                        <div className="flex items-center justify-between">
                          <div>
                            <p className="font-medium text-gray-900">SMS Alerts</p>
                            <p className="text-sm text-gray-500">Send OTPs and urgent updates via SMS.</p>
                          </div>
                          <input 
                            type="checkbox" 
                            checked={Boolean(settings.smsAlerts)}
                            onChange={(e) => setSettings({ ...settings, smsAlerts: e.target.checked })}
                            className="w-5 h-5 text-blue-600 rounded"
                          />
                        </div>
                        
                        <div className="flex items-center justify-between">
                          <div>
                            <p className="font-medium text-gray-900">Push Notifications</p>
                            <p className="text-sm text-gray-500">App notifications for offers and reminders.</p>
                          </div>
                          <input 
                            type="checkbox" 
                            checked={Boolean(settings.pushNotifications)}
                            onChange={(e) => setSettings({ ...settings, pushNotifications: e.target.checked })}
                            className="w-5 h-5 text-blue-600 rounded"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Battery Swap -- per-customer switch, saves on its own */}
                {activeTab === "Battery Swap" && <SwapAccessSettings />}

                {/* Admin Profile */}
                {activeTab === "Admin" && (
                  <div>
                    <div className="p-6 border-b border-gray-100">
                      <h3 className="text-lg font-semibold text-gray-900">Admin Account</h3>
                      <p className="text-sm text-gray-500 mt-1">Manage your admin configuration.</p>
                    </div>
                    <div className="p-6 space-y-6">
                      <div className="flex items-center gap-4 mb-6">
                        <div className="w-16 h-16 bg-blue-100 rounded-full flex items-center justify-center text-blue-600">
                          <User className="w-8 h-8" />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {activeTab !== "Battery Swap" && (
                <div className="p-6 bg-gray-50 border-t border-gray-100 flex justify-end">
                  <WriteOnly>
                    <button 
                      type="submit"
                      disabled={saving}
                      className="flex items-center gap-2 px-6 py-2.5 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-[#143d27] transition-colors"
                    >
                      {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                      Save Changes
                    </button>
                  </WriteOnly>
                </div>
                )}
               </fieldset>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
