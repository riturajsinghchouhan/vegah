import Admin from '../models/Admin.js';

/**
 * The sub admin a token belongs to, or null when the token no longer counts:
 * account deleted or deactivated, or its password changed since.
 */
export const loadSubAdmin = async (decoded) => {
  const admin = await Admin.findOne({ _id: decoded.id, role: 'SUB_ADMIN', isActive: true })
    .select('permissions passwordChangedAt')
    .lean();
  if (!admin) return null;

  // `iat` is in whole seconds, so compare in seconds.
  const changedAt = admin.passwordChangedAt ? Math.floor(admin.passwordChangedAt.getTime() / 1000) : 0;
  if (decoded.iat < changedAt) return null;

  return { ...admin, permissions: admin.permissions || {} };
};
