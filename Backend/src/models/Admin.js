import mongoose from 'mongoose';

const { Schema } = mongoose;

const adminSchema = new Schema({
  fullName: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ['ADMIN', 'SUPER_ADMIN', 'SUB_ADMIN'], default: 'ADMIN' },
  // SUB_ADMIN only: { [section]: 'read' | 'write' }, see access/adminSections.js.
  // A section that is not listed is closed to them.
  permissions: { type: Schema.Types.Mixed, default: undefined },
  createdBy: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
  passwordChangedAt: { type: Date, default: null },
  avatarUrl: { type: String, default: null },
  isActive: { type: Boolean, default: true },
  lastLoginAt: { type: Date, default: null },
  failedLoginAttempts: { type: Number, default: 0 },
  lockedUntil: { type: Date, default: null },
  refreshTokenHash: { type: String, default: null, select: false },
  fcmTokens: [{ type: String }],
  fcmTokenMobile: [{ type: String }]
}, { timestamps: true });

const Admin = mongoose.model('Admin', adminSchema);
export default Admin;
