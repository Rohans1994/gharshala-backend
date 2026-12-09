/**
 * Token verification middleware.
 *
 * Every protected route is mounted behind `authenticate(...roles)`:
 *
 *   router.get('/me', authenticate('parent'), controller.getMe);
 *   router.post('/verify-tutor', authenticate('admin'), controller.verifyTutor);
 *
 * Verification steps:
 *   1. Extract `Authorization: Bearer <jwt>`                      -> 401 UNAUTHORIZED if missing
 *   2. Verify signature, issuer, audience and expiry (HS256)       -> 401 UNAUTHORIZED / TOKEN_EXPIRED
 *   3. Check the token role is allowed on this route               -> 403 FORBIDDEN
 *   4. Re-validate the principal against Supabase (account still active, not blocked or
 *      soft-deleted, and for portal roles the DB session has not been revoked/expired)
 *                                                                  -> 401 TOKEN_EXPIRED / 403 FORBIDDEN
 *   5. Attach the verified claims to `req.auth`
 *
 * Step 4 results are cached per token (`AUTH_SESSION_CACHE_TTL_SECONDS`) to keep DB load low.
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { env } from '../config/env';
import {
  TokenVerificationError,
  verifyAccessToken,
  type AuthRole,
  type VerifiedAccessToken,
} from '../lib/jwt';
import { logger } from '../lib/logger';
import { supabaseAdmin } from '../lib/supabase';
import { ApiError } from '../utils/ApiError';
import { sha256Hex } from '../utils/crypto';

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const [scheme, value] = header.split(' ');
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !value?.trim()) return null;
  return value.trim();
}

// ---------------------------------------------------------------------------
// DB session validation (revocation, block and soft-delete enforcement)
// ---------------------------------------------------------------------------

const sessionCache = new Map<string, number>(); // jti -> cache expiry (ms)
/**
 * Explicitly revoked tokens (sign-out). Needed for parent tokens, which have no DB session row;
 * portal roles are additionally revoked in the DB by their sign-out RPC.
 * NOTE: in-memory, per instance — use Redis for horizontal scaling.
 */
const revokedTokens = new Map<string, number>(); // jti -> token expiry (ms)

export function invalidateCachedSession(jti: string | undefined): void {
  if (jti) sessionCache.delete(jti);
}

/** Revokes a verified token immediately (call from every sign-out endpoint). */
export function revokeAccessToken(auth: Pick<VerifiedAccessToken, 'jti' | 'exp'>): void {
  if (!auth.jti) return;
  sessionCache.delete(auth.jti);
  revokedTokens.set(auth.jti, auth.exp * 1000);
}

type SessionCheck = { ok: true } | { ok: false; error: ApiError };

const blockedError = (who: string) =>
  ApiError.forbidden(`This ${who} account has been blocked or deactivated by GharShalaHub Admin.`);

function isRowBlocked(row: Record<string, unknown>): boolean {
  return Boolean(row.is_blocked) || Boolean(row.deleted_at) || row.is_active === false;
}

function isDbSessionValid(row: Record<string, unknown>, sid: string | undefined): boolean {
  if (!sid) return false;
  if (row.session_token_hash !== sha256Hex(sid)) return false;
  const expiresAt = row.session_expires_at ? new Date(String(row.session_expires_at)).getTime() : 0;
  return expiresAt > Date.now();
}

const SESSION_TABLES: Record<Exclude<AuthRole, 'parent'>, { table: string; label: string }> = {
  tutor: { table: 'tutor_accounts', label: 'tutor' },
  activity_provider: { table: 'activity_provider_accounts', label: 'activity provider' },
  admin: { table: 'admin_accounts', label: 'admin' },
};

async function validatePrincipal(auth: VerifiedAccessToken): Promise<SessionCheck> {
  if (auth.role === 'parent') {
    const { data, error } = await supabaseAdmin
      .from('users')
      .select('*')
      .eq('id', auth.sub)
      .maybeSingle();
    if (error) throw ApiError.fromSupabase(error, 'Could not validate session.');
    if (!data) return { ok: false, error: ApiError.tokenExpired('Account no longer exists.') };
    if (isRowBlocked(data)) return { ok: false, error: blockedError('parent') };
    return { ok: true };
  }

  const { table, label } = SESSION_TABLES[auth.role];
  const { data, error } = await supabaseAdmin.from(table).select('*').eq('id', auth.sub).maybeSingle();
  if (error) throw ApiError.fromSupabase(error, 'Could not validate session.');
  if (!data) return { ok: false, error: ApiError.tokenExpired('Account no longer exists.') };
  if (isRowBlocked(data)) return { ok: false, error: blockedError(label) };
  if (!isDbSessionValid(data, auth.sid)) {
    return { ok: false, error: ApiError.tokenExpired() };
  }
  return { ok: true };
}

async function verifyRequest(req: Request, allowedRoles: readonly AuthRole[]): Promise<VerifiedAccessToken> {
  const token = extractBearerToken(req);
  if (!token) throw ApiError.unauthorized('Missing bearer token.');

  let auth: VerifiedAccessToken;
  try {
    auth = verifyAccessToken(token);
  } catch (err) {
    if (err instanceof TokenVerificationError && err.reason === 'expired') {
      throw ApiError.tokenExpired();
    }
    throw ApiError.unauthorized('Invalid access token.');
  }

  if (revokedTokens.has(auth.jti)) {
    throw ApiError.tokenExpired('This session has been signed out. Please sign in again.');
  }

  if (allowedRoles.length > 0 && !allowedRoles.includes(auth.role)) {
    throw ApiError.forbidden();
  }

  const cachedUntil = sessionCache.get(auth.jti);
  if (!cachedUntil || cachedUntil < Date.now()) {
    const check = await validatePrincipal(auth);
    if (!check.ok) {
      sessionCache.delete(auth.jti);
      throw check.error;
    }
    if (env.AUTH_SESSION_CACHE_TTL_SECONDS > 0) {
      sessionCache.set(auth.jti, Date.now() + env.AUTH_SESSION_CACHE_TTL_SECONDS * 1000);
    }
  }

  return auth;
}

/**
 * Requires a valid access token. Pass one or more roles to restrict the route;
 * pass none to allow any authenticated principal.
 */
export function authenticate(...allowedRoles: AuthRole[]): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      req.auth = await verifyRequest(req, allowedRoles);
      next();
    } catch (err) {
      if (err instanceof ApiError && err.status >= 500) {
        logger.error({ err }, 'auth middleware failure');
      }
      next(err);
    }
  };
}

/**
 * Attaches `req.auth` when a valid token is supplied but never rejects the request.
 * Use for public endpoints that personalise output for signed-in users.
 */
export function optionalAuthenticate(...allowedRoles: AuthRole[]): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    if (!extractBearerToken(req)) return next();
    try {
      req.auth = await verifyRequest(req, allowedRoles);
    } catch {
      req.auth = undefined;
    }
    next();
  };
}

/** Narrowing helper for controllers mounted behind `authenticate`. */
export function requireAuth(req: Request): VerifiedAccessToken {
  if (!req.auth) throw ApiError.unauthorized();
  return req.auth;
}

// Periodically drop stale cache entries so the map cannot grow unbounded.
const sweep = setInterval(() => {
  const now = Date.now();
  for (const [jti, until] of sessionCache) {
    if (until < now) sessionCache.delete(jti);
  }
  for (const [jti, until] of revokedTokens) {
    if (until < now) revokedTokens.delete(jti);
  }
}, 60_000);
sweep.unref();
