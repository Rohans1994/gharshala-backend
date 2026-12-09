import rateLimit from 'express-rate-limit';
import { env } from '../config/env';

const rateLimitedBody = (message: string) => ({
  error: { code: 'RATE_LIMITED', message },
});

/** Applied to the whole API. */
export const apiRateLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: rateLimitedBody('Too many requests. Please slow down and try again shortly.'),
});

/** Stricter limiter for credential / OTP endpoints (brute-force protection). */
export const authRateLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.AUTH_RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: rateLimitedBody('Too many sign-in attempts. Please wait a few minutes and try again.'),
});
