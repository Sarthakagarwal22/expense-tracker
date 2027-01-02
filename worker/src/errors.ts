export const PG_ERROR_MAP: Record<string, { statusCode: number; message: string }> = {
  '23505': { statusCode: 409, message: 'Conflict' },
  '23503': { statusCode: 400, message: 'Invalid reference' },
  '22P02': { statusCode: 400, message: 'Invalid input syntax' },
  '23514': { statusCode: 400, message: 'Constraint violation' },
};

export class AppError extends Error {
  statusCode: number;
  details: unknown;
  isOperational: boolean;

  constructor(message: string, statusCode = 500, details: unknown = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.details = details;
    this.isOperational = true;
  }
}

export function resolveErrorResponse(err: unknown, isDev: boolean): {
  statusCode: number;
  body: Record<string, unknown>;
} {
  const errObj = err as {
    code?: string;
    statusCode?: number;
    message?: string;
    details?: unknown;
    isOperational?: boolean;
    stack?: string;
  };

  const pgError = errObj && errObj.code ? PG_ERROR_MAP[errObj.code] : null;
  const statusCode = pgError ? pgError.statusCode : errObj?.statusCode || 500;
  const message = pgError
    ? pgError.message
    : errObj?.message || 'Internal server error';
  const details = errObj?.details ?? null;

  if (statusCode === 500 && !errObj?.isOperational) {
    console.error(
      JSON.stringify({
        message: 'unhandled_worker_error',
        error: errObj?.message || String(err),
        code: errObj?.code,
      })
    );
  }

  return {
    statusCode,
    body: {
      error: message,
      ...(details ? { details } : {}),
      ...(isDev && statusCode === 500 && errObj?.stack ? { stack: errObj.stack } : {}),
    },
  };
}
