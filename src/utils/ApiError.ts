/**
 * Typed operational error. Throw this from controllers/services; the global
 * error handler converts it into the standard error response envelope:
 *
 *   { "error": { "code": "NOT_FOUND", "message": "...", "details": ... } }
 */
export type ApiErrorCode =
  | 'BAD_REQUEST'
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'TOKEN_EXPIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'RATE_LIMITED'
  | 'SERVICE_UNAVAILABLE'
  | 'UPSTREAM_ERROR'
  | 'INTERNAL_ERROR';

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details?: unknown;
  /** Extra top-level fields merged into the error body (e.g. `retryAfterSeconds`). */
  readonly meta?: Record<string, unknown>;

  constructor(
    status: number,
    code: ApiErrorCode,
    message: string,
    options: { details?: unknown; meta?: Record<string, unknown>; cause?: unknown } = {}
  ) {
    super(message, { cause: options.cause });
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = options.details;
    this.meta = options.meta;
  }

  static badRequest(message: string, details?: unknown) {
    return new ApiError(400, 'BAD_REQUEST', message, { details });
  }
  static unauthorized(message = 'Authentication required.') {
    return new ApiError(401, 'UNAUTHORIZED', message);
  }
  static tokenExpired(message = 'Your session has expired. Please sign in again.') {
    return new ApiError(401, 'TOKEN_EXPIRED', message);
  }
  static forbidden(message = 'You do not have permission to perform this action.') {
    return new ApiError(403, 'FORBIDDEN', message);
  }
  static notFound(message = 'Resource not found.') {
    return new ApiError(404, 'NOT_FOUND', message);
  }
  static conflict(message: string) {
    return new ApiError(409, 'CONFLICT', message);
  }
  static tooManyRequests(message: string, meta?: Record<string, unknown>) {
    return new ApiError(429, 'RATE_LIMITED', message, { meta });
  }
  static serviceUnavailable(message: string, meta?: Record<string, unknown>) {
    return new ApiError(503, 'SERVICE_UNAVAILABLE', message, { meta });
  }
  static upstream(message: string, cause?: unknown) {
    return new ApiError(502, 'UPSTREAM_ERROR', message, { cause });
  }
  static internal(message = 'Something went wrong. Please try again.', cause?: unknown) {
    return new ApiError(500, 'INTERNAL_ERROR', message, { cause });
  }

  /**
   * Wraps a Supabase/PostgREST error. Business-rule exceptions raised by SECURITY DEFINER
   * RPCs (`RAISE EXCEPTION '...'`, SQLSTATE P0001) carry user-facing messages, so they are
   * surfaced as 400s; everything else becomes a generic 500 with the cause logged.
   */
  static fromSupabase(
    error: { message?: string; code?: string; details?: string | null } | null | undefined,
    fallbackMessage = 'Database request failed.'
  ): ApiError {
    if (error?.code === 'P0001' && error.message) {
      return new ApiError(400, 'BAD_REQUEST', error.message);
    }
    if (error?.code === '23505') {
      return new ApiError(409, 'CONFLICT', fallbackMessage, { cause: error });
    }
    return new ApiError(500, 'INTERNAL_ERROR', fallbackMessage, { cause: error });
  }
}
