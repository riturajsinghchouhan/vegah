import React from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import AdminLayout from "./layouts/AdminLayout";
import AdminPlaceholderPage from "./pages/AdminPlaceholderPage";
import AdminDashboard from "./pages/AdminDashboard";
import AdminZones from "./pages/AdminZones";
import AdminZoneForm from "./pages/AdminZoneForm";
import AdminZoneStations from "./pages/AdminZoneStations";
import AdminCategories from "./pages/AdminCategories";
import AdminCategoryForm from "./pages/AdminCategoryForm";
import AdminEVs from "./pages/AdminEVs";
import AdminEVForm from "./pages/AdminEVForm";
import AdminBookings from "./pages/AdminBookings";
import AdminBookingDetails from "./pages/AdminBookingDetails";
import AdminFleetTimeline from "./pages/AdminFleetTimeline";
import AdminInspections from "./pages/AdminInspections";
import AdminInspectionDetails from "./pages/AdminInspectionDetails";
import AdminCustomers from "./pages/AdminCustomers";
import AdminCustomerDetails from "./pages/AdminCustomerDetails";
import AdminReports from "./pages/AdminReports";
import AdminWallet from "./pages/AdminWallet";
import AdminCoupons from "./pages/AdminCoupons";
import AdminFinance from "./pages/AdminFinance";
import AdminAccounting from "./pages/AdminAccounting";
import AdminAccountingBalance from "./pages/accounting/AdminAccountingBalance";
import AdminBalanceSheet from "./pages/accounting/AdminBalanceSheet";
import AdminAccountingProfitLoss from "./pages/accounting/AdminAccountingProfitLoss";
import AdminAccountingRevenue from "./pages/accounting/AdminAccountingRevenue";
import AdminLedger from "./pages/accounting/AdminLedger";
import AdminZohoSync from "./pages/accounting/AdminZohoSync";
import AdminGstDocuments from "./pages/accounting/AdminGstDocuments";
import AdminSettlements from "./pages/AdminSettlements";
import AdminTaxBilling from "./pages/AdminTaxBilling";
import AdminSettings from "./pages/AdminSettings";
import AdminProfile from "./pages/AdminProfile";
import AdminLogin from "./pages/AdminLogin";
import AdminElecticaDashboard from "./pages/AdminElecticaDashboard";
import AdminInventoryMonitor from "./pages/AdminInventoryMonitor";
import AdminSubAdmins from "./pages/AdminSubAdmins";
import AdminProtectedRoute from "./components/AdminProtectedRoute";
import AdminSectionGuard from "./components/AdminSectionGuard";
import { AdminAccessProvider } from "./context/AdminAccessContext";

export default function AdminRoutes() {
  return (
    <Routes>
      {/* Login route (no sidebar) */}
      <Route path="login" element={<AdminLogin />} />

      {/* Authenticated routes (with sidebar) */}
      <Route element={<AdminProtectedRoute><AdminAccessProvider><AdminLayout /></AdminAccessProvider></AdminProtectedRoute>}>
       <Route element={<AdminSectionGuard />}>
        {/* Redirect root admin to dashboard */}
        <Route path="/" element={<Navigate to="dashboard" replace />} />
        
        {/* Actual Dashboard route */}
        <Route path="dashboard" element={<AdminDashboard />} />

        {/* Zones route */}
        <Route path="zones" element={<AdminZones />} />
        <Route path="zones/new" element={<AdminZoneForm />} />
        <Route path="zones/:id" element={<AdminZoneForm />} />
        <Route path="zones/:id/stations" element={<AdminZoneStations />} />

        {/* Categories route */}
        <Route path="categories" element={<AdminCategories />} />
        <Route path="categories/new" element={<AdminCategoryForm />} />
        <Route path="categories/:id" element={<AdminCategoryForm />} />

        {/* EV Management route */}
        <Route path="evs" element={<AdminEVs />} />
        <Route path="evs/new" element={<AdminEVForm />} />
        <Route path="evs/:id" element={<AdminEVForm />} />

        {/* Electica BSS Partner route */}
        <Route path="electica" element={<AdminElecticaDashboard />} />
        
        {/* Real-time Inventory & Port/Battery Monitor route */}
        <Route path="inventory-monitor" element={<AdminInventoryMonitor />} />

        {/* Bookings route */}
        <Route path="bookings" element={<AdminBookings />} />
        <Route path="bookings/:id" element={<AdminBookingDetails />} />
        
        {/* Fleet Timeline route */}
        <Route path="fleet-timeline" element={<AdminFleetTimeline />} />

        {/* Inspections route */}
        <Route path="inspections" element={<AdminInspections />} />
        <Route path="inspections/:id" element={<AdminInspectionDetails />} />

        {/* Customers route */}
        <Route path="customers" element={<AdminCustomers />} />
        <Route path="customers/:id" element={<AdminCustomerDetails />} />

        {/* Reports route */}
        <Route path="reports" element={<AdminReports />} />

        {/* Wallet route */}
        <Route path="wallet" element={<AdminWallet />} />

        {/* New feature routes */}
        <Route path="coupons" element={<AdminCoupons />} />
        <Route path="finance" element={<AdminFinance />} />
        <Route path="accounting" element={<AdminAccounting />} />
        <Route path="accounting/balance" element={<AdminAccountingBalance />} />
        <Route path="accounting/balance-sheet" element={<AdminBalanceSheet />} />
        <Route path="accounting/profit-loss" element={<AdminAccountingProfitLoss />} />
        <Route path="accounting/revenue" element={<AdminAccountingRevenue />} />
        <Route path="accounting/ledger" element={<AdminLedger />} />
        <Route path="accounting/gst" element={<AdminGstDocuments />} />
        <Route path="accounting/zoho" element={<AdminZohoSync />} />
        <Route path="settlements" element={<AdminSettlements />} />
        <Route path="tax-billing" element={<AdminTaxBilling />} />
        <Route path="settings" element={<AdminSettings />} />

        {/* Sub admins: full admins only */}
        <Route path="sub-admins" element={<AdminSubAdmins />} />

        {/* Profile route */}
        <Route path="profile" element={<AdminProfile />} />

        {/* Catch-all route for the placeholders */}
        <Route path="*" element={<AdminPlaceholderPage />} />
       </Route>
      </Route>
    </Routes>
  );
}

