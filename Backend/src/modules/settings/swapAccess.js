import mongoose from 'mongoose';
import Setting from '../../models/Setting.js';
import User from '../../models/User.js';
import { BadRequestError, NotFoundError } from '../../utils/errors.js';

/**
 * Per-rider battery swap switch.
 *
 * Admin > Settings > Battery Swap lets an admin stop one rider from starting a
 * swap -- say, for today -- without touching their booking or their account.
 * The riders who are switched off live as a list of user ids under one key in
 * the existing settings collection, so nothing about the database shape
 * changes. Absent, or not on the list, means the rider may swap as before.
 *
 * The list is changed one rider at a time with $addToSet / $pull, so two admins
 * flipping different riders at once cannot overwrite each other.
 */

export const BLOCKED_KEY = 'swapBlockedUsers';

export const BLOCKED_MESSAGE =
  'Battery swap is turned off for your account right now. Please contact support.';

const toIdList = (value) => (Array.isArray(value) ? value.map(String) : []);

export const getBlockedUserIds = async () => {
  const row = await Setting.findOne({ key: BLOCKED_KEY }).lean();
  return toIdList(row?.value);
};

export const isSwapAllowed = async (userId) => {
  if (!userId) return true;
  const ids = await getBlockedUserIds();
  return !ids.includes(String(userId));
};

/** The switched-off riders with enough detail to show them in the admin list. */
export const listBlockedUsers = async () => {
  const ids = await getBlockedUserIds();
  const validIds = ids.filter((id) => mongoose.Types.ObjectId.isValid(id));
  const users = validIds.length
    ? await User.find({ _id: { $in: validIds } }).select('fullName phone email').lean()
    : [];
  const byId = new Map(users.map((u) => [String(u._id), u]));
  return ids.map((id) => {
    const user = byId.get(id);
    return {
      id,
      fullName: user?.fullName || 'Unknown rider',
      phone: user?.phone || '',
      email: user?.email || '',
    };
  });
};

export const setSwapAllowed = async (userId, allowed, adminId) => {
  if (!mongoose.Types.ObjectId.isValid(userId)) throw new BadRequestError('Invalid user id');
  const exists = await User.exists({ _id: userId });
  if (!exists) throw new NotFoundError('User not found');

  const id = String(userId);
  const update = allowed
    ? { $pull: { value: id }, $set: { updatedBy: adminId || null } }
    : { $addToSet: { value: id }, $set: { updatedBy: adminId || null } };

  if (allowed) {
    // Nothing to pull from when the list was never created.
    await Setting.updateOne({ key: BLOCKED_KEY }, update);
  } else {
    await Setting.updateOne({ key: BLOCKED_KEY }, update, { upsert: true });
  }
  return { userId: id, swapAllowed: Boolean(allowed) };
};
