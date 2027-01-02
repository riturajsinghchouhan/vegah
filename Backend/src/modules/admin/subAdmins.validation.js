import Joi from 'joi';
import { ADMIN_SECTIONS, LEVELS } from '../../access/adminSections.js';

const permissions = Joi.object(
  Object.fromEntries(Object.keys(ADMIN_SECTIONS).map((key) => [key, Joi.string().valid(...LEVELS)]))
);
const fullName = Joi.string().trim().min(2).max(80);
const email = Joi.string().trim().lowercase().email();
// The login screen trims what is typed, so a password with outer spaces could
// never be used. bcrypt ignores anything past 72 bytes.
const password = Joi.string().trim().min(8).max(72);
const params = Joi.object({ id: Joi.string().hex().length(24).required() });

export const createSchema = {
  body: Joi.object({
    fullName: fullName.required(),
    email: email.required(),
    password: password.required(),
    permissions: permissions.required(),
  }),
};

export const updateSchema = {
  params,
  body: Joi.object({
    fullName,
    email,
    password,
    permissions,
    isActive: Joi.boolean(),
  }).min(1),
};

export const idSchema = { params };
