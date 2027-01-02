import jwt from 'jsonwebtoken';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';
import env from '../config/env.js';
import { loadSubAdmin } from '../access/subAdminSession.js';
import { authorizeSubAdminRequest } from '../access/adminSections.js';

/**
 * A sub admin is checked against the database on every request, so switching a
 * section off (or the whole account) applies to the very next call instead of
 * waiting for their token to expire.
 *
 * Once the call is allowed they are passed on with the ADMIN role: everything
 * behind this point already knows how to treat an admin.
 */
const authenticateSubAdmin = async (req, decoded) => {
  // Some routers run this middleware twice for one request.
  if (req.user?.isSubAdmin) return;

  const admin = await loadSubAdmin(decoded);
  if (!admin) throw new UnauthorizedError('Your session has ended. Please log in again');
  if (!authorizeSubAdminRequest(req, admin.permissions)) {
    throw new ForbiddenError('You do not have permission to perform this action');
  }
  req.user = { ...decoded, _id: decoded.id, role: 'ADMIN', isSubAdmin: true };
};

const authenticate = (req, res, next) => {
  const authHeader = req.headers.authorization;
  
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next(new UnauthorizedError('Access token is missing or invalid'));
  }

  const token = authHeader.split(' ')[1];

  let decoded;
  try {
    decoded = jwt.verify(token, env.JWT_ACCESS_SECRET);
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return next(new UnauthorizedError('Access token has expired'));
    }
    return next(new UnauthorizedError('Invalid access token'));
  }

  if (decoded.role === 'SUB_ADMIN') {
    return authenticateSubAdmin(req, decoded).then(() => next(), next);
  }

  // The JWT payload uses `id`. `_id` is mirrored onto it because several
  // controllers reach for the Mongoose-style name and silently got undefined.
  req.user = { ...decoded, _id: decoded.id };
  next();
};

export default authenticate;
