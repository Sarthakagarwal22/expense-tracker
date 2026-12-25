const PG_ERROR_MAP = {
  '23505': { statusCode: 409, message: 'Conflict' },
  '23503': { statusCode: 400, message: 'Invalid reference' },
  '22P02': { statusCode: 400, message: 'Invalid input syntax' },
  '23514': { statusCode: 400, message: 'Constraint violation' },
};

/**
 * Operational application error with HTTP status code and optional details.
 */
class AppError extends Error {
  constructor(message, statusCode = 500, details = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.details = details;
    this.isOperational = true;
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, this.constructor);
    }
  }
}

/**
 * Wraps an async Express route handler and forwards rejected promises to next().
 */
const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

/**
 * Forwards a 404 AppError for unmatched routes.
 */
const notFoundHandler = (req, res, next) => {
  next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404));
};

/**
 * Express global error-handling middleware.
 */
// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  const pgError = err && err.code ? PG_ERROR_MAP[err.code] : null;

  const statusCode = pgError ? pgError.statusCode : err.statusCode || 500;
  const message = pgError
    ? pgError.message
    : err.message || 'Internal server error';
  const details = err.details || null;

  if (statusCode === 500 && !err.isOperational) {
    console.error(err);
  }

  res.status(statusCode).json({
    error: message,
    ...(details ? { details } : {}),
    ...(process.env.NODE_ENV === 'development' && statusCode === 500
      ? { stack: err.stack }
      : {}),
  });
};

module.exports = {
  AppError,
  asyncHandler,
  notFoundHandler,
  errorHandler,
};
