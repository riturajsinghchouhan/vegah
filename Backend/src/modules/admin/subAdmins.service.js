import bcrypt from 'bcryptjs';
import Admin from '../../models/Admin.js';
import { ConflictError, NotFoundError, UnauthorizedError } from '../../utils/errors.js';
import { hasAccess, normalizePermissions } from '../../access/adminSections.js';
import { getIO } from '../../config/socket.js';
import logger from '../../utils/logger.js';

const toView = (admin) => ({
  id: String(admin._id),
  fullName: admin.fullName,
  email: admin.email,
  isActive: admin.isActive,
  permissions: admin.permissions || {},
  lastLoginAt: admin.lastLoginAt,
  createdAt: admin.createdAt,
});

const assertEmailFree = async (email, exceptId = null) => {
  const existing = await Admin.findOne({ email }).select('_id').lean();
  if (existing && String(existing._id) !== String(exceptId)) {
    throw new ConflictError('An admin with this email already exists');
  }
};

// Two people saving the same email at once get past the check above.
const save = async (admin) => {
  try {
    await admin.save();
  } catch (error) {
    if (error.code === 11000) throw new ConflictError('An admin with this email already exists');
    throw error;
  }
};

const findSubAdmin = async (id) => {
  // Only ever a SUB_ADMIN: full admin accounts are not managed from here.
  const admin = await Admin.findOne({ _id: id, role: 'SUB_ADMIN' });
  if (!admin) throw new NotFoundError('Sub admin not found');
  return admin;
};

/** Brings a screen they already have open in line with their new access. */
const syncLiveUpdates = (id, allowed) => {
  try {
    const sockets = getIO()?.in(`user_${id}`);
    if (allowed) sockets?.socketsJoin('admin_room');
    else sockets?.socketsLeave('admin_room');
  } catch (error) {
    logger.warn(`Could not update live access for sub admin ${id}: ${error.message}`);
  }
};

export const listSubAdmins = async () => {
  const admins = await Admin.find({ role: 'SUB_ADMIN' }).sort({ createdAt: -1 }).lean();
  return admins.map(toView);
};

export const createSubAdmin = async ({ fullName, email, password, permissions }, createdBy) => {
  await assertEmailFree(email);
  const admin = new Admin({
    fullName,
    email,
    passwordHash: await bcrypt.hash(password, 12),
    role: 'SUB_ADMIN',
    permissions: normalizePermissions(permissions),
    createdBy,
  });
  await save(admin);
  return toView(admin);
};

export const updateSubAdmin = async (id, { fullName, email, password, permissions, isActive }) => {
  const admin = await findSubAdmin(id);

  if (email !== undefined && email !== admin.email) {
    await assertEmailFree(email, id);
    admin.email = email;
  }
  if (fullName !== undefined) admin.fullName = fullName;
  if (isActive !== undefined) admin.isActive = isActive;
  if (permissions !== undefined) admin.permissions = normalizePermissions(permissions);
  if (password !== undefined) {
    admin.passwordHash = await bcrypt.hash(password, 12);
    // Ends the sessions opened with the old password, and lifts a lockout.
    admin.passwordChangedAt = new Date();
    admin.failedLoginAttempts = 0;
    admin.lockedUntil = null;
  }
  await save(admin);

  const keepsSession = admin.isActive && password === undefined;
  syncLiveUpdates(id, keepsSession && hasAccess(admin.permissions, 'bookings'));
  return toView(admin);
};

export const deleteSubAdmin = async (id) => {
  const admin = await findSubAdmin(id);
  await admin.deleteOne();
  syncLiveUpdates(id, false);
};

/** The logged-in admin, with what the panel needs to decide what to show. */
export const getOwnProfile = async (user) => {
  const admin = await Admin.findById(user.id).select('fullName email role permissions avatarUrl').lean();
  if (!admin) throw new UnauthorizedError('Admin account not found');
  return {
    _id: admin._id,
    id: String(admin._id),
    fullName: admin.fullName,
    email: admin.email,
    avatarUrl: admin.avatarUrl,
    role: admin.role,
    permissions: admin.role === 'SUB_ADMIN' ? admin.permissions || {} : null,
  };
};
