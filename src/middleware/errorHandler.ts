import type { ErrorRequestHandler, RequestHandler } from 'express';
import { env } from '../config/env';
import { logger } from '../lib/logger';
import { ApiError } from '../utils/ApiError';

/**
 * Non-production only: surfaces the underlying cause (e.g. a Postgres error from Supabase,
 * which is a plain object with `message`/`code`/`details`/`hint`, not always an `Error`).
 */
function debugInfo(cause: unknown): Record<string, unknown> {
  if (!cause || typeof cause !== 'object') return {};
  const c = cause as { message?: unknown; code?: unknown; details?: unknown; hint?: unknown };
  if (typeof c.message !== 'string') return {};
  return {
    debug: {
      message: c.message,
      ...(c.code ? { dbCode: c.code } : {}),
      ...(c.details ? { dbDetails: c.details } : {}),
      ...(c.hint ? { dbHint: c.hint } : {}),
    },
  };
}

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(ApiError.notFound(`Route ${req.method} ${req.originalUrl} not found.`));
};

/**
 * Global error handler. Produces the standard error envelope:
 *
 *   { "error": { "code": "VALIDATION_ERROR", "message": "...", "details": [...], "requestId": "..." } }
 */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let apiError: ApiError;

  if (err instanceof ApiError) {
    apiError = err;
  } else if (err?.type === 'entity.too.large') {
    apiError = new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Request payload is too large.');
  } else if (err?.type === 'entity.parse.failed') {
    apiError = ApiError.badRequest('Malformed JSON body.');
  } else {
    apiError = ApiError.internal(undefined, err);
  }

  if (apiError.status >= 500) {
    logger.error({ err: apiError.cause ?? err, reqId: req.id, path: req.originalUrl }, apiError.message);
  } else {
    logger.debug({ code: apiError.code, reqId: req.id, path: req.originalUrl }, apiError.message);
  }

  res.status(apiError.status).json({
    error: {
      code: apiError.code,
      message: apiError.message,
      ...(apiError.details !== undefined ? { details: apiError.details } : {}),
      ...(apiError.meta ?? {}),
      requestId: req.id,
      ...(!env.isProduction && apiError.status >= 500 ? debugInfo(apiError.cause) : {}),
    },
  });
};
