import React, { useState, useEffect } from "react";
import { adminService } from "../services/adminService";
import {
  Calendar as CalendarIcon,
  CheckCircle,
  XCircle,
  IndianRupee,
  RefreshCcw,
  Users,
  Download,
  Filter,
  ChevronDown
} from "lucide-react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell
} from "recharts";
import StatCard from "../../../shared/components/admin/StatCard";

export default function AdminReports() {
  const [dateFilter, setDateFilter] = useState("This Month");
  const [activeTab, setActiveTab] = useState("Overview");
  const [showDateDropdown, setShowDateDropdown] = useState(false);
  const [reportsData, setReportsData] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const fetchAnalytics = async () => {
      try {
        setLoading(true);
        let range = '30d';
        if (dateFilter === '7 Days') range = '7d';
        if (dateFilter === 'Today') range = '7d';
        if (dateFilter === 'Custom Date') range = '365d';
        const data = await adminService.getReportsData({ range });
        setReportsData(data);
      } catch (err) {
        console.error("Error fetching reports:", err);
      } finally {
        setLoading(false);
      }
    };
    fetchAnalytics();
  }, [dateFilter]);

  const summary = reportsData?.summary || {};
  const dailyRevenue = reportsData?.dailyRevenueChart || [];
  const bookingsStatus = reportsData?.bookingsStatusData || [];
  const revenueSource = reportsData?.revenueSourceData || [];
  const recentBks = reportsData?.recentBookings || [];
  const topScts = reportsData?.topScooties || [];
  const zoneBks = reportsData?.zoneBookings || [];
  const topSpndrs = reportsData?.topSpenders || [];
  const recentTxns = reportsData?.recentTransactions || [];
  const refundReqs = reportsData?.refundRequests || [];

  const tabs = ["Overview", "Bookings", "Revenue", "Customers", "Scooties", "Payments", "Refunds"];
  const dateOptions = ["Today", "7 Days", "This Month", "Custom Date"];

  const getStatusColor = (status) => {
    switch (status) {
      case 'Completed': return 'bg-green-50 text-green-700';
      case 'Ongoing': return 'bg-blue-50 text-blue-700';
      case 'Cancelled': return 'bg-red-50 text-red-700';
      default: return 'bg-gray-50 text-gray-700';
    }
  };

  const getPaymentColor = (payment) => {
    switch (payment) {
      case 'Paid': return 'bg-green-50 text-green-700 border border-green-200';
      case 'Refunded': return 'bg-purple-50 text-purple-700 border border-purple-200';
      default: return 'bg-gray-50 text-gray-700 border border-gray-200';
    }
  };

  return (
    <div className="space-y-6 pb-8 max-w-[1600px] mx-auto">
      {/* Header & Actions */}
      <div className="admin-page-header flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">Reports & Analytics</h1>
          <p className="text-sm text-gray-500 mt-1">Live database performance metrics & operational insights</p>
        </div>
        
        <div className="flex items-center gap-3">
          {/* Date Filter Dropdown */}
          <div className="relative">
            <button 
              onClick={() => setShowDateDropdown(!showDateDropdown)}
              className="flex items-center gap-2 px-4 py-2 bg-white border border-gray-200 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors shadow-sm"
            >
              <CalendarIcon className="w-4 h-4 text-gray-500" />
              {dateFilter}
              <ChevronDown className="w-4 h-4 text-gray-500 ml-1" />
            </button>
            
            {showDateDropdown && (
              <div className="absolute right-0 mt-2 w-48 bg-white rounded-lg shadow-lg border border-gray-100 py-1 z-10">
                {dateOptions.map(option => (
                  <button
                    key={option}
                    onClick={() => { setDateFilter(option); setShowDateDropdown(false); }}
                    className={`w-full text-left px-4 py-2 text-sm hover:bg-gray-50 transition-colors ${dateFilter === option ? 'text-blue-600 font-medium' : 'text-gray-700'}`}
                  >
                    {option}
                  </button>
                ))}
              </div>
            )}
          </div>
          
          <button className="flex items-center gap-2 px-4 py-2 bg-white border border-gray-200 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors shadow-sm">
            <Filter className="w-4 h-4 text-gray-500" />
            Filters
          </button>
          
          <button 
            onClick={() => window.print()}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-[#143d27] transition-colors shadow-sm"
          >
            <Download className="w-4 h-4" />
            Export Report
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex overflow-x-auto border-b border-gray-200 hide-scrollbar">
        {tabs.map(tab => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`px-4 py-3 text-sm font-medium whitespace-nowrap transition-colors border-b-2 ${
              activeTab === tab 
                ? 'border-blue-600 text-blue-600' 
                : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="p-12 text-center text-gray-500">Loading reports & analytics...</div>
      ) : (
        <>
          {activeTab === "Overview" && (
            <div className="space-y-6">
              {/* Stats Grid */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
                <StatCard className="bg-blue-50/80 border-blue-100" title="Total Bookings" value={summary.totalBookings || 0} icon={<CalendarIcon className="text-blue-600" />} />
                <StatCard className="bg-green-50/80 border-green-100" title="Completed Bookings" value={summary.completedBookings || 0} icon={<CheckCircle className="text-green-600" />} />
                <StatCard className="bg-red-50/80 border-red-100" title="Cancelled Bookings" value={summary.cancelledBookings || 0} icon={<XCircle className="text-red-500" />} />
                <StatCard className="bg-amber-50/80 border-amber-100" title="Total Revenue" value={summary.totalRevenue || "₹0"} icon={<IndianRupee className="text-amber-600" />} />
                <StatCard className="bg-purple-50/80 border-purple-100" title="Total Refunds" value={summary.totalRefunds || "₹0"} icon={<RefreshCcw className="text-purple-500" />} />
                <StatCard className="bg-indigo-50/80 border-indigo-100" title="Total Customers" value={summary.totalCustomers || 0} icon={<Users className="text-indigo-500" />} />
              </div>

              {/* Charts Row */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                {/* Revenue Overview Area Chart */}
                <div className="lg:col-span-6 bg-white p-6 rounded-xl border border-gray-100 shadow-sm flex flex-col">
                  <div className="flex items-center justify-between mb-6">
                    <div>
                      <h3 className="text-lg font-semibold text-gray-900">Revenue Overview</h3>
                      <div className="flex items-baseline gap-2 mt-1">
                        <span className="text-2xl font-bold text-gray-900">{summary.totalRevenue || "₹0"}</span>
                      </div>
                    </div>
                  </div>
                  <div className="h-[250px] w-full mt-auto">
                    {dailyRevenue.length > 0 ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={dailyRevenue} margin={{ top: 10, right: 0, left: 0, bottom: 0 }}>
                          <defs>
                            <linearGradient id="colorRevenue" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.3}/>
                              <stop offset="95%" stopColor="#3b82f6" stopOpacity={0}/>
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f0f0f0" />
                          <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fill: '#888', fontSize: 12 }} dy={10} />
                          <YAxis axisLine={false} tickLine={false} tick={{ fill: '#888', fontSize: 12 }} tickFormatter={(val) => `₹${val}`} dx={-10} />
                          <RechartsTooltip 
                            contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                            formatter={(value) => [`₹${value.toLocaleString()}`, 'Revenue']}
                          />
                          <Area type="monotone" dataKey="revenue" stroke="#3b82f6" strokeWidth={3} fillOpacity={1} fill="url(#colorRevenue)" />
                        </AreaChart>
                      </ResponsiveContainer>
                    ) : (
                      <div className="flex items-center justify-center h-full text-gray-400 text-sm">No revenue recorded in this period</div>
                    )}
                  </div>
                </div>

                {/* Bookings by Status Donut */}
                <div className="lg:col-span-3 bg-white p-6 rounded-xl border border-gray-100 shadow-sm flex flex-col">
                  <h3 className="text-lg font-semibold text-gray-900 mb-6">Bookings by Status</h3>
                  <div className="h-[200px] w-full flex-1">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={bookingsStatus}
                          cx="50%"
                          cy="50%"
                          innerRadius={60}
                          outerRadius={80}
                          paddingAngle={5}
                          dataKey="value"
                        >
                          {bookingsStatus.map((entry, index) => (
                            <Cell key={`cell-${index}`} fill={entry.color} />
                          ))}
                        </Pie>
                        <RechartsTooltip 
                          contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="mt-4 space-y-3">
                    {bookingsStatus.map((item, idx) => (
                      <div key={idx} className="flex items-center justify-between text-sm">
                        <div className="flex items-center gap-2">
                          <div className="w-3 h-3 rounded-full" style={{ backgroundColor: item.color }}></div>
                          <span className="text-gray-600 font-medium">{item.name}</span>
                        </div>
                        <div className="flex gap-2">
                          <span className="text-gray-900 font-semibold">{item.value}</span>
                          <span className="text-gray-400">({summary.totalBookings ? ((item.value / summary.totalBookings) * 100).toFixed(1) : 0}%)</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Revenue by Source Donut */}
                <div className="lg:col-span-3 bg-white p-6 rounded-xl border border-gray-100 shadow-sm flex flex-col">
                  <h3 className="text-lg font-semibold text-gray-900 mb-6">Revenue Breakdown</h3>
                  <div className="h-[200px] w-full flex-1">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={revenueSource}
                          cx="50%"
                          cy="50%"
                          innerRadius={60}
                          outerRadius={80}
                          paddingAngle={5}
                          dataKey="value"
                        >
                          {revenueSource.map((entry, index) => (
                            <Cell key={`cell-${index}`} fill={entry.color} />
                          ))}
                        </Pie>
                        <RechartsTooltip 
                          contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                          formatter={(value) => `₹${Math.abs(value).toLocaleString()}`}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="mt-4 space-y-3">
                    {revenueSource.map((item, idx) => (
                      <div key={idx} className="flex items-center justify-between text-sm">
                        <div className="flex items-center gap-2">
                          <div className="w-3 h-3 rounded-full" style={{ backgroundColor: item.color }}></div>
                          <span className="text-gray-600 font-medium">{item.name}</span>
                        </div>
                        <span className="text-gray-900 font-semibold">₹{Math.abs(item.value).toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Tables Row */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Recent Bookings Table */}
                <div className="lg:col-span-8 bg-white p-6 rounded-xl border border-gray-100 shadow-sm overflow-hidden">
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="text-lg font-semibold text-gray-900">Recent Bookings</h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse min-w-[700px]">
                      <thead>
                        <tr className="bg-gray-800 text-sm text-white">
                          <th className="pb-3 font-medium px-2">Booking ID</th>
                          <th className="pb-3 font-medium px-2">Customer</th>
                          <th className="pb-3 font-medium px-2">Scooty</th>
                          <th className="pb-3 font-medium px-2">Pickup Date</th>
                          <th className="pb-3 font-medium px-2">Return Date</th>
                          <th className="pb-3 font-medium px-2">Amount</th>
                          <th className="pb-3 font-medium px-2">Status</th>
                          <th className="pb-3 font-medium px-2">Payment</th>
                        </tr>
                      </thead>
                      <tbody className="text-sm">
                        {recentBks.length > 0 ? (
                          recentBks.map((booking, idx) => (
                            <tr key={idx} className="border-b border-gray-50 last:border-0 hover:bg-gray-50/50 transition-colors">
                              <td className="py-4 px-2 font-medium text-gray-900">{booking.id}</td>
                              <td className="py-4 px-2 text-gray-700">{booking.customer}</td>
                              <td className="py-4 px-2 text-gray-600">{booking.scooty}</td>
                              <td className="py-4 px-2 text-gray-500 text-xs">{booking.pickup}</td>
                              <td className="py-4 px-2 text-gray-500 text-xs">{booking.returnDate}</td>
                              <td className="py-4 px-2 font-medium text-gray-900">{booking.amount}</td>
                              <td className="py-4 px-2">
                                <span className={`px-2.5 py-1 text-xs font-medium rounded-full ${getStatusColor(booking.status)}`}>
                                  {booking.status}
                                </span>
                              </td>
                              <td className="py-4 px-2">
                                <span className={`px-2.5 py-1 text-[11px] font-semibold rounded-full uppercase tracking-wider ${getPaymentColor(booking.payment)}`}>
                                  {booking.payment}
                                </span>
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan="8" className="py-8 text-center text-gray-500">No bookings recorded yet</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Top Scooties */}
                <div className="lg:col-span-4 flex flex-col gap-6">
                  <div className="bg-white p-6 rounded-xl border border-gray-100 shadow-sm flex-1">
                    <div className="flex items-center justify-between mb-4">
                      <h3 className="text-lg font-semibold text-gray-900">Top Performing Scooties</h3>
                    </div>
                    <div className="space-y-4">
                      {topScts.length > 0 ? (
                        topScts.map((item, idx) => (
                          <div key={idx} className="flex items-center justify-between">
                            <div className="flex items-center gap-3">
                              <div className="w-10 h-10 bg-gray-50 rounded-lg flex items-center justify-center border border-gray-100">
                                <svg className="w-5 h-5 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                                </svg>
                              </div>
                              <div>
                                <p className="text-sm font-medium text-gray-900">{item.scooty}</p>
                                <p className="text-xs text-gray-500">{item.bookings} Bookings</p>
                              </div>
                            </div>
                            <span className="text-sm font-semibold text-gray-900">{item.revenue}</span>
                          </div>
                        ))
                      ) : (
                        <div className="py-8 text-center text-gray-500 text-sm">No scooty booking data yet</div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
              
              {/* Bottom Analytics Row */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="bg-white p-5 rounded-xl border border-gray-100 shadow-sm flex items-center justify-between">
                    <div>
                      <p className="text-xs font-medium text-gray-500 uppercase">Average Order Value</p>
                      <p className="text-xl font-bold text-gray-900 mt-1">{summary.avgOrderValue || "₹0"}</p>
                    </div>
                  </div>
                  <div className="bg-white p-5 rounded-xl border border-gray-100 shadow-sm flex items-center justify-between">
                    <div>
                      <p className="text-xs font-medium text-gray-500 uppercase">Fleet Utilization</p>
                      <p className="text-xl font-bold text-gray-900 mt-1">{summary.utilization || "0%"}</p>
                    </div>
                  </div>
                  <div className="bg-white p-5 rounded-xl border border-gray-100 shadow-sm flex items-center justify-between">
                    <div>
                      <p className="text-xs font-medium text-gray-500 uppercase">Active Fleet Units</p>
                      <p className="text-xl font-bold text-gray-900 mt-1">{summary.activeRentals || 0} / {summary.totalFleet || 0}</p>
                    </div>
                  </div>
                  <div className="bg-white p-5 rounded-xl border border-gray-100 shadow-sm flex flex-col justify-center">
                     <div className="flex justify-between items-center mb-2">
                        <p className="text-xs font-medium text-gray-500 uppercase">Top Zone</p>
                     </div>
                     <div className="flex justify-between items-center">
                        <p className="text-sm font-bold text-gray-900 truncate pr-2">{zoneBks[0]?.zone || "All Zones"}</p>
                        <span className="text-xs font-medium text-blue-600 bg-blue-50 px-2 py-1 rounded-md">{zoneBks[0]?.bookings || 0} bks</span>
                     </div>
                  </div>
              </div>
              
            </div>
          )}

          {activeTab === "Bookings" && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard className="bg-blue-50/80 border-blue-100" title="Total Bookings" value={summary.totalBookings || 0} icon={<CalendarIcon className="text-blue-600" />} />
                <StatCard className="bg-green-50/80 border-green-100" title="Completed" value={summary.completedBookings || 0} icon={<CheckCircle className="text-green-600" />} />
                <StatCard className="bg-indigo-50/80 border-indigo-100" title="Ongoing" value={summary.ongoingBookings || 0} icon={<RefreshCcw className="text-indigo-500" />} />
                <StatCard className="bg-red-50/80 border-red-100" title="Cancelled" value={summary.cancelledBookings || 0} icon={<XCircle className="text-red-500" />} />
              </div>
              <div className="bg-white p-6 rounded-xl border border-gray-100 shadow-sm">
                 <h3 className="text-lg font-semibold text-gray-900 mb-4">Bookings Ledger</h3>
                 <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse min-w-[700px]">
                      <thead>
                        <tr className="bg-gray-800 text-sm text-white">
                          <th className="pb-3 font-medium px-2">Booking ID</th>
                          <th className="pb-3 font-medium px-2">Customer</th>
                          <th className="pb-3 font-medium px-2">Scooty</th>
                          <th className="pb-3 font-medium px-2">Pickup Date</th>
                          <th className="pb-3 font-medium px-2">Status</th>
                          <th className="pb-3 font-medium px-2">Payment</th>
                        </tr>
                      </thead>
                      <tbody className="text-sm">
                        {recentBks.length > 0 ? (
                          recentBks.map((booking, idx) => (
                            <tr key={idx} className="border-b border-gray-50 last:border-0 hover:bg-gray-50/50 transition-colors">
                              <td className="py-4 px-2 font-medium text-gray-900">{booking.id}</td>
                              <td className="py-4 px-2 text-gray-700">{booking.customer}</td>
                              <td className="py-4 px-2 text-gray-600">{booking.scooty}</td>
                              <td className="py-4 px-2 text-gray-500 text-xs">{booking.pickup}</td>
                              <td className="py-4 px-2">
                                <span className={`px-2.5 py-1 text-xs font-medium rounded-full ${getStatusColor(booking.status)}`}>{booking.status}</span>
                              </td>
                              <td className="py-4 px-2">
                                <span className={`px-2.5 py-1 text-[11px] font-semibold rounded-full uppercase tracking-wider ${getPaymentColor(booking.payment)}`}>{booking.payment}</span>
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr><td colSpan="6" className="py-8 text-center text-gray-500">No bookings in this period</td></tr>
                        )}
                      </tbody>
                    </table>
                 </div>
              </div>
            </div>
          )}

          {activeTab === "Revenue" && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard className="bg-amber-50/80 border-amber-100" title="Total Revenue" value={summary.totalRevenue || "₹0"} icon={<IndianRupee className="text-amber-600" />} />
                <StatCard className="bg-blue-50/80 border-blue-100" title="Average Order Value" value={summary.avgOrderValue || "₹0"} icon={<IndianRupee className="text-blue-600" />} />
                <StatCard className="bg-purple-50/80 border-purple-100" title="Coupon Discounts" value={summary.couponDiscounts || "₹0"} icon={<RefreshCcw className="text-purple-500" />} />
                <StatCard className="bg-emerald-50/80 border-emerald-100" title="Late Fees Collected" value={summary.lateFeesCollected || "₹0"} icon={<IndianRupee className="text-emerald-600" />} />
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                 <div className="bg-white p-6 rounded-xl border border-gray-100 shadow-sm">
                    <h3 className="text-lg font-semibold text-gray-900 mb-6">Revenue Trend</h3>
                    <div className="h-[250px] w-full">
                      {dailyRevenue.length > 0 ? (
                        <ResponsiveContainer width="100%" height="100%">
                          <AreaChart data={dailyRevenue} margin={{ top: 10, right: 0, left: 0, bottom: 0 }}>
                            <defs>
                              <linearGradient id="colorRevenueTab" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="5%" stopColor="#22c55e" stopOpacity={0.3}/>
                                <stop offset="95%" stopColor="#22c55e" stopOpacity={0}/>
                              </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f0f0f0" />
                            <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fill: '#888', fontSize: 12 }} dy={10} />
                            <YAxis axisLine={false} tickLine={false} tick={{ fill: '#888', fontSize: 12 }} tickFormatter={(val) => `₹${val}`} dx={-10} />
                            <RechartsTooltip />
                            <Area type="monotone" dataKey="revenue" stroke="#22c55e" strokeWidth={3} fillOpacity={1} fill="url(#colorRevenueTab)" />
                          </AreaChart>
                        </ResponsiveContainer>
                      ) : (
                        <div className="flex items-center justify-center h-full text-gray-400 text-sm">No revenue recorded in this period</div>
                      )}
                    </div>
                 </div>
                 <div className="bg-white p-6 rounded-xl border border-gray-100 shadow-sm flex flex-col">
                    <h3 className="text-lg font-semibold text-gray-900 mb-6">Revenue Breakdown</h3>
                    <div className="h-[200px] w-full flex-1">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie data={revenueSource} cx="50%" cy="50%" innerRadius={60} outerRadius={80} paddingAngle={5} dataKey="value">
                            {revenueSource.map((entry, index) => (
                              <Cell key={`cell-${index}`} fill={entry.color} />
                            ))}
                          </Pie>
                          <RechartsTooltip formatter={(value) => `₹${Math.abs(value).toLocaleString()}`} />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                 </div>
              </div>
            </div>
          )}

          {activeTab === "Customers" && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard className="bg-blue-50/80 border-blue-100" title="Total Customers" value={summary.totalCustomers || 0} icon={<Users className="text-blue-600" />} />
                <StatCard className="bg-green-50/80 border-green-100" title="Active in Period" value={summary.activeCustomers || 0} icon={<CheckCircle className="text-green-600" />} />
                <StatCard className="bg-indigo-50/80 border-indigo-100" title="New Signups" value={summary.newSignups || 0} icon={<Users className="text-indigo-500" />} />
                <StatCard className="bg-red-50/80 border-red-100" title="Banned Accounts" value={summary.bannedAccounts || 0} icon={<XCircle className="text-red-500" />} />
              </div>
              
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Top Customers Leaderboard */}
                <div className="lg:col-span-12 bg-white p-6 rounded-xl border border-gray-100 shadow-sm flex flex-col">
                  <h3 className="text-lg font-semibold text-gray-900 mb-6 flex items-center justify-between">
                    Top Customer Spenders
                    <span className="text-xs font-medium text-blue-600 bg-blue-50 px-2.5 py-1 rounded-full">All Time</span>
                  </h3>
                  <div className="space-y-4">
                    {topSpndrs.length > 0 ? (
                      topSpndrs.map((c, i) => (
                        <div key={i} className="flex items-center justify-between p-3 bg-gray-50/60 rounded-xl border border-gray-100">
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-lg flex items-center justify-center font-bold text-xs bg-blue-500 text-white shadow-sm">
                              #{c.rank}
                            </div>
                            <div>
                              <p className="font-semibold text-gray-900 text-sm">{c.name}</p>
                              <p className="text-xs text-gray-500">{c.bookings} Bookings</p>
                            </div>
                          </div>
                          <div className="text-right">
                            <span className="font-bold text-gray-900 text-sm">{c.spent}</span>
                          </div>
                        </div>
                      ))
                    ) : (
                      <div className="py-8 text-center text-gray-500 text-sm">No customer spending records yet</div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === "Scooties" && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard className="bg-blue-50/80 border-blue-100" title="Total Fleet" value={summary.totalFleet || 0} icon={<RefreshCcw className="text-blue-600" />} />
                <StatCard className="bg-green-50/80 border-green-100" title="Active Rentals" value={summary.activeRentals || 0} icon={<CheckCircle className="text-green-600" />} />
                <StatCard className="bg-orange-50/80 border-orange-100" title="Under Maintenance" value={summary.underMaintenance || 0} icon={<XCircle className="text-orange-500" />} />
                <StatCard className="bg-purple-50/80 border-purple-100" title="Fleet Utilization" value={summary.utilization || "0%"} icon={<CalendarIcon className="text-purple-500" />} />
              </div>
              <div className="bg-white p-6 rounded-xl border border-gray-100 shadow-sm">
                <h3 className="text-lg font-semibold text-gray-900 mb-4">Fleet Performance</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                   {topScts.length > 0 ? (
                     topScts.map((s, i) => (
                       <div key={i} className="p-4 border border-gray-100 rounded-lg flex justify-between items-center bg-gray-50/50">
                          <div>
                            <p className="font-semibold text-gray-900">{s.scooty}</p>
                            <p className="text-xs text-gray-500">{s.bookings} Total Bookings</p>
                          </div>
                          <span className="font-bold text-green-600">{s.revenue}</span>
                       </div>
                     ))
                   ) : (
                     <div className="col-span-2 py-8 text-center text-gray-500 text-sm">No fleet usage recorded yet</div>
                   )}
                </div>
              </div>
            </div>
          )}

          {activeTab === "Payments" && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard className="bg-amber-50/80 border-amber-100" title="Total Collected" value={summary.totalPaymentsCollected || "₹0"} icon={<IndianRupee className="text-amber-600" />} />
                <StatCard className="bg-green-50/80 border-green-100" title="Successful Payments" value={summary.successfulPaymentsCount || 0} icon={<CheckCircle className="text-green-600" />} />
                <StatCard className="bg-red-50/80 border-red-100" title="Failed Payments" value={summary.failedPaymentsCount || 0} icon={<XCircle className="text-red-500" />} />
                <StatCard className="bg-blue-50/80 border-blue-100" title="Total Refunds" value={summary.totalRefunds || "₹0"} icon={<RefreshCcw className="text-blue-500" />} />
              </div>
              <div className="bg-white p-6 rounded-xl border border-gray-100 shadow-sm">
                 <h3 className="text-lg font-semibold text-gray-900 mb-4">Recent Payment Transactions</h3>
                 <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse min-w-[700px]">
                      <thead>
                        <tr className="bg-gray-800 text-sm text-white">
                          <th className="pb-3 font-medium px-2">Transaction ID</th>
                          <th className="pb-3 font-medium px-2">Booking ID</th>
                          <th className="pb-3 font-medium px-2">Date</th>
                          <th className="pb-3 font-medium px-2">Method</th>
                          <th className="pb-3 font-medium px-2">Amount</th>
                          <th className="pb-3 font-medium px-2">Status</th>
                        </tr>
                      </thead>
                      <tbody className="text-sm">
                        {recentTxns.length > 0 ? (
                          recentTxns.map((tx, idx) => (
                            <tr key={idx} className="border-b border-gray-50 last:border-0 hover:bg-gray-50/50">
                              <td className="py-4 px-2 font-medium text-gray-900">{tx.tid}</td>
                              <td className="py-4 px-2 text-blue-600">{tx.bid}</td>
                              <td className="py-4 px-2 text-gray-500 text-xs">{tx.date}</td>
                              <td className="py-4 px-2 text-gray-700">{tx.method}</td>
                              <td className="py-4 px-2 font-medium">{tx.amt}</td>
                              <td className="py-4 px-2">
                                <span className={`px-2.5 py-1 text-[11px] font-semibold rounded-full uppercase ${tx.status === 'Success' ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>{tx.status}</span>
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr><td colSpan="6" className="py-8 text-center text-gray-500">No payment transactions recorded yet</td></tr>
                        )}
                      </tbody>
                    </table>
                 </div>
              </div>
            </div>
          )}

          {activeTab === "Refunds" && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <StatCard className="bg-purple-50/80 border-purple-100" title="Total Refunded" value={summary.totalRefunds || "₹0"} icon={<RefreshCcw className="text-purple-500" />} />
                <StatCard className="bg-amber-50/80 border-amber-100" title="Pending Refunds" value={summary.pendingRefundsCount || 0} icon={<CalendarIcon className="text-amber-500" />} />
                <StatCard className="bg-blue-50/80 border-blue-100" title="Total Customers" value={summary.totalCustomers || 0} icon={<CheckCircle className="text-blue-500" />} />
              </div>
              <div className="bg-white p-6 rounded-xl border border-gray-100 shadow-sm">
                 <h3 className="text-lg font-semibold text-gray-900 mb-4">Refund Requests</h3>
                 <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse min-w-[700px]">
                      <thead>
                        <tr className="bg-gray-800 text-sm text-white">
                          <th className="pb-3 font-medium px-2">Booking ID</th>
                          <th className="pb-3 font-medium px-2">Customer</th>
                          <th className="pb-3 font-medium px-2">Reason</th>
                          <th className="pb-3 font-medium px-2">Amount</th>
                          <th className="pb-3 font-medium px-2">Status</th>
                        </tr>
                      </thead>
                      <tbody className="text-sm">
                        {refundReqs.length > 0 ? (
                          refundReqs.map((tx, idx) => (
                            <tr key={idx} className="border-b border-gray-50 last:border-0 hover:bg-gray-50/50">
                              <td className="py-4 px-2 text-blue-600 font-medium">{tx.bid}</td>
                              <td className="py-4 px-2 text-gray-700">{tx.customer}</td>
                              <td className="py-4 px-2 text-gray-500">{tx.reason}</td>
                              <td className="py-4 px-2 font-medium text-gray-900">{tx.amt}</td>
                              <td className="py-4 px-2">
                                <span className={`px-2.5 py-1 text-[11px] font-semibold rounded-full uppercase ${tx.status === 'Processed' ? 'bg-green-50 text-green-700' : 'bg-yellow-50 text-yellow-700'}`}>{tx.status}</span>
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr><td colSpan="5" className="py-8 text-center text-gray-500">No refund requests recorded yet</td></tr>
                        )}
                      </tbody>
                    </table>
                 </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
