/**
 * Every admin panel section a sub admin can be given. Keep the keys in step
 * with Backend/src/access/adminSections.js, which is what actually enforces it.
 *
 * `writable: false`: the section only shows information, so there is nothing to
 * give write access to.
 */
export const ADMIN_SECTIONS = [
  { key: "dashboard", label: "Dashboard", group: "Main Menu", path: "/admin/dashboard", writable: false },
  { key: "zones", label: "EV Rent Zones", group: "Inventory", path: "/admin/zones", writable: true },
  { key: "categories", label: "EV Categories", group: "Inventory", path: "/admin/categories", writable: true },
  { key: "vehicles", label: "EV Management", group: "Inventory", path: "/admin/evs", writable: true },
  { key: "electica", label: "Electica BSS", group: "Inventory", path: "/admin/electica", writable: false },
  { key: "inventoryMonitor", label: "Port & Battery Monitor", group: "Inventory", path: "/admin/inventory-monitor", writable: false },
  { key: "bookings", label: "Bookings", group: "Booking Management", path: "/admin/bookings", writable: true },
  { key: "fleetTimeline", label: "Fleet Timeline", group: "Booking Management", path: "/admin/fleet-timeline", writable: false },
  { key: "inspections", label: "EV Inspections", group: "Booking Management", path: "/admin/inspections", writable: false },
  { key: "customers", label: "Customers", group: "Customers", path: "/admin/customers", writable: true },
  { key: "reports", label: "Reports", group: "Operations", path: "/admin/reports", writable: false },
  { key: "wallet", label: "Wallet & Refunds", group: "Operations", path: "/admin/wallet", writable: true },
  { key: "coupons", label: "Coupons", group: "Operations", path: "/admin/coupons", writable: true },
  { key: "finance", label: "Finance", group: "Operations", path: "/admin/finance", writable: false },
  { key: "accounting", label: "Accounting", group: "Operations", path: "/admin/accounting", writable: false },
  { key: "settlements", label: "Settlements", group: "Operations", path: "/admin/settlements", writable: false },
  { key: "taxBilling", label: "Tax & Billing", group: "Operations", path: "/admin/tax-billing", writable: true },
  { key: "settings", label: "Settings", group: "Operations", path: "/admin/settings", writable: true },
];

/** The page only full admins can open. */
export const SUB_ADMINS_PATH = "/admin/sub-admins";

const isUnder = (pathname, base) => pathname === base || pathname.startsWith(`${base}/`);

/** The section a page belongs to, or null (profile, sub admins). */
export const sectionForPath = (pathname) =>
  ADMIN_SECTIONS.find((section) => isUnder(pathname, section.path))?.key ?? null;

// Add and edit forms: pages with no use to someone who cannot save.
const FORM_PAGE = /^\/admin\/(zones|categories|evs)\/[^/]+\/?$/;
export const isFormPage = (pathname) => FORM_PAGE.test(pathname);

export const isSubAdminsPage = (pathname) => isUnder(pathname, SUB_ADMINS_PATH);
