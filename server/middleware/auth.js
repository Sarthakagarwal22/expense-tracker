const jwt = require('jsonwebtoken');
const userModel = require('../models/userModel');
const { AppError } = require('./errorHandler');

function getJwtSecret() {
  return process.env.JWT_SECRET || 'dev-jwt-secret';
}

/**
 * Sign a JWT token for the given user.
 * @param {{ id: number|string, email: string }} user
 * @returns {string}
 */
function signToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email },
    getJwtSecret(),
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );
}

/**
 * Authenticate requests via Passport session or Bearer JWT token.
 */
async function requireAuth(req, res, next) {
  if (req.isAuthenticated && req.isAuthenticated() && req.user) {
    return next();
  }

  const authHeader =
    req.headers && (req.headers.authorization || req.headers.Authorization);

  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      let payload = null;
      try {
        payload = jwt.verify(token, getJwtSecret());
      } catch (_err) {
        // Invalid or expired JWT — fall through to 401 authentication error
        payload = null;
      }

      if (payload && payload.sub !== undefined && payload.sub !== null) {
        try {
          const user = await userModel.findById(payload.sub);
          if (user) {
            req.user = user;
            return next();
          }
        } catch (dbErr) {
          // Do NOT turn database/network errors into fake 401 logouts
          return next(dbErr);
        }
      }
    }
  }

  return next(new AppError('Authentication required', 401));
}

module.exports = {
  signToken,
  requireAuth,
};
