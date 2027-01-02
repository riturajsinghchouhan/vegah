/**
 * The admin panel sections a sub admin can be given, and which API calls belong
 * to each. Keep the keys in step with
 * Frontend/src/modules/admin/utils/adminSections.js.
 *
 * `writable: false` marks a section that only shows information: it can be
 * given as read only, never as read + write.
 */
export const ADMIN_SECTIONS = {
  dashboard: { writable: false },
  zones: { writable: true },
  categories: { writable: true },
  vehicles: { writable: true },
  electica: { writable: false },
  inventoryMonitor: { writable: false },
  bookings: { writable: true },
  fleetTimeline: { writable: false },
  inspections: { writable: false },
  customers: { writable: true },
  reports: { writable: false },
  wallet: { writable: true },
  coupons: { writable: true },
  finance: { writable: false },
  accounting: { writable: false },
  settlements: { writable: false },
  taxBilling: { writable: true },
  settings: { writable: true },
};

export const LEVELS = ['read', 'write'];

/** Does this permission map give `level` on `section`? Write includes read. */
export const hasAccess = (permissions, section, level = 'read') => {
  const granted = permissions?.[section];
  return level === 'write' ? granted === 'write' : granted === 'read' || granted === 'write';
};

/** Keeps known sections with a valid level, and drops everything else. */
export const normalizePermissions = (input = {}) =>
  Object.entries(ADMIN_SECTIONS).reduce((acc, [section, { writable }]) => {
    const level = input?.[section];
    if (LEVELS.includes(level)) acc[section] = writable ? level : 'read';
    return acc;
  }, {});

// --- API calls -> sections ---

const OBJECT_ID = '[0-9a-fA-F]{24}';
const ANY = '[^/]+';

const rule = (methods, path, access, extra = {}) => ({
  methods: methods.split(' '),
  pattern: new RegExp(`^/api${path}$`),
  access: access.map((entry) => entry.split(':')),
  ...extra,
});

// The Tax & Billing form saves its fees through the settings endpoint. Someone
// who has Tax & Billing but not Settings may touch these keys and no others.
const PRICING_KEYS = [
  'gstRate',
  'platformFee',
  'serviceCharge',
  'cancellationFee',
  'batteryPackageSingle',
  'batteryPackageUnlimited',
];
const isPricing = (req) => req.query?.category === 'pricing';
const keepPricingKeys = (req) => {
  req.body = Object.fromEntries(
    Object.entries(req.body || {}).filter(([key]) => PRICING_KEYS.includes(key))
  );
};

/**
 * Any one of the listed `section:level` pairs is enough. A call that matches no
 * rule is refused, so a new admin route stays closed to sub admins until it is
 * added here.
 */
const RULES = [
  // Dashboard (Finance draws its chart from the same figures)
  rule('GET', '/admin/dashboard/(stats|charts)', ['dashboard:read', 'finance:read']),
  rule('GET', '/admin/inventory/summary', ['dashboard:read', 'vehicles:read']),

  // Zones and their swapping stations
  rule('GET', '(/admin)?/zones', ['zones:read', 'vehicles:read']),
  rule('GET', `(/admin)?/zones/${ANY}`, ['zones:read']),
  rule('POST', '(/admin)?/zones', ['zones:write']),
  rule('PUT DELETE', `(/admin)?/zones/${ANY}`, ['zones:write']),
  rule('GET', `/charging-stations(/${ANY})?`, ['zones:read']),
  rule('POST', '/charging-stations', ['zones:write']),
  rule('PUT DELETE', `/charging-stations/${ANY}`, ['zones:write']),
  rule('GET', `/admin/inventory/zones/(${ANY}/)?availability`, ['zones:read', 'vehicles:read']),

  // Categories (reading them is public)
  rule('POST', '(/admin)?/categories', ['categories:write']),
  rule('PUT DELETE', `(/admin)?/categories/${ANY}`, ['categories:write']),

  // EVs
  rule('GET', '/vehicles', ['vehicles:read', 'taxBilling:write']),
  rule('GET', `/vehicles/${ANY}`, ['vehicles:read']),
  rule('POST', '/vehicles', ['vehicles:write']),
  rule('PUT DELETE', `/vehicles/${ANY}`, ['vehicles:write']),
  rule('DELETE', `/vehicles/${ANY}/images/${ANY}`, ['vehicles:write']),
  rule('PATCH', `/admin/inventory/vehicles/${ANY}/status`, ['vehicles:write']),

  // Electica BSS and the port & battery monitor
  rule('GET', '/electica/stations', ['electica:read', 'inventoryMonitor:read', 'zones:read']),
  rule('GET', `/electica/(station(/${ANY})?|pods|swaps|batteries)`, ['electica:read']),
  rule('GET', '/electica/inventory-monitoring', ['inventoryMonitor:read']),
  rule('GET', `/electica/batteries/${ANY}(/telemetry(/latest)?)?`, ['electica:read', 'inventoryMonitor:read']),

  // Bookings
  rule('GET', '/bookings', ['bookings:read']),
  // The customer profile lists that one customer's bookings
  rule('GET', '/bookings', ['customers:read'], {
    when: (req) => typeof req.query?.userId === 'string' && new RegExp(`^${OBJECT_ID}$`).test(req.query.userId),
  }),
  rule('GET', `/bookings/${ANY}`, ['bookings:read']),
  rule('GET', `/bookings/${ANY}/(live|invoice|invoices|deposit|extension-request)`, ['bookings:read']),
  rule('GET', '/bookings/extension-requests/all', ['bookings:read']),
  rule('POST', `/bookings/extension-requests/${ANY}/(approve|reject)`, ['bookings:write']),
  rule('PATCH', `/bookings/${ANY}`, ['bookings:write']),
  rule('PATCH', `/bookings/${ANY}/(status|confirm-pickup|confirm-return|reject-return)`, ['bookings:write']),
  rule('POST', `/bookings/${ANY}/(request-location|deposit/collect-cash)`, ['bookings:write']),
  rule('GET', `/admin/swaps(/export|/booking/${ANY})?`, ['bookings:read']),

  rule('GET', '/admin/fleet-timeline', ['fleetTimeline:read']),
  rule('GET', `/admin/inspections(/${ANY})?`, ['inspections:read']),

  // Customers. Tax & Billing and Settings pick a customer from the list only
  // while making a change, so reading those sections does not open it.
  rule('GET', '/users', ['customers:read', 'taxBilling:write', 'settings:write']),
  rule('GET', `/users/${OBJECT_ID}`, ['customers:read']),
  rule('PATCH', `/users/${OBJECT_ID}/(block|unblock)`, ['customers:write']),
  rule('DELETE', `/users/${OBJECT_ID}`, ['customers:write']),

  rule('GET', '/admin/reports/analytics', ['reports:read']),

  // Wallet & refunds
  rule('GET', '/wallet/admin/(summary|refunds)', ['wallet:read', 'accounting:read']),
  rule('GET', '/wallet/admin/customers', ['wallet:read']),
  rule('GET', `/wallet/admin/user/${ANY}`, ['wallet:read', 'customers:read']),
  rule('POST', '/wallet/admin/adjust', ['wallet:write']),
  rule('PATCH', `/wallet/admin/refunds/${ANY}/status`, ['wallet:write']),

  // Coupons
  rule('GET', '/coupons/admin', ['coupons:read']),
  rule('POST', '/coupons/admin', ['coupons:write']),
  rule('PUT DELETE', `/coupons/admin/${ANY}`, ['coupons:write']),
  rule('PATCH', `/coupons/admin/${ANY}/status`, ['coupons:write']),

  // Finance, settlements, tax & billing
  rule('GET', '/admin/finance/summary', ['finance:read', 'accounting:read']),
  rule('GET', '/admin/finance/settlements', ['settlements:read']),
  rule('GET', `/admin/finance/tax-billing(/bin|/invoices/${ANY}/download)?`, ['taxBilling:read']),
  rule('POST', `/admin/finance/tax-billing/(invoices|bin/${ANY}/restore)`, ['taxBilling:write']),
  rule('DELETE', `/admin/finance/tax-billing/(invoices|bin)/${ANY}`, ['taxBilling:write']),

  // Accounting: reports only. Posting to the books and pushing to Zoho stay
  // with SUPER_ADMIN.
  rule('GET', `/admin/finance/(accounting/summary|expenses|expenses/meta|gst/summary|gst/documents(/${ANY})?)`, ['accounting:read']),
  rule('GET', '/admin/ledger/.+', ['accounting:read']),
  rule('GET', '/admin/zoho/(status|config|lookups|sync)', ['accounting:read']),

  // Settings
  rule('GET', '(/admin)?/settings', ['settings:read']),
  rule('GET', '(/admin)?/settings', ['taxBilling:read'], { when: isPricing }),
  rule('GET', '(/admin)?/settings/swap-access', ['settings:read']),
  rule('PUT', '(/admin)?/settings', ['settings:write']),
  rule('PUT', '(/admin)?/settings', ['taxBilling:write'], { when: isPricing, prepare: keepPricingKeys }),
  rule('PUT', `(/admin)?/settings/swap-access/${ANY}`, ['settings:write']),

  // Their own account, whatever they have been given
  rule('GET', '/admin/profile', [], { always: true }),
  rule('POST DELETE', '/notifications/fcm/token', [], { always: true }),
];

/**
 * Whether a sub admin with these permissions may make this request. May trim
 * the body down to what they are allowed to change.
 */
export const authorizeSubAdminRequest = (req, permissions) => {
  const path = req.originalUrl.split('?')[0].replace(/(.)\/$/, '$1');
  const match = RULES.find(
    (r) =>
      r.methods.includes(req.method) &&
      r.pattern.test(path) &&
      (r.always || r.access.some(([section, level]) => hasAccess(permissions, section, level))) &&
      (!r.when || r.when(req))
  );
  if (!match) return false;
  match.prepare?.(req);
  return true;
};
