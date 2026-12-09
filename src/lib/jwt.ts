/**
 * Access-token issuing and verification.
 *
 * The backend is the only token issuer. After a successful login for any portal it signs
 * an HS256 JWT that the UI sends back as `Authorization: Bearer <token>` on every request.
 *
 * Claims:
 *   sub   - primary key of the principal (users.id / tutor_accounts.id / activity_provider_accounts.id / admin_accounts.id)
 *   role  - 'parent' | 'tutor' | 'activity_provider' | 'admin'
 *   email - normalised email
 *   sid   - (tutor / activity_provider / admin) the DB-issued session token. The DB only stores
 *           sha256(sid); the middleware re-validates it so sign-out / block / password reset
 *           revoke access immediately. It is also forwarded to legacy `*_for_session` RPCs.
 *   key   - tutor_key / provider_key for portal accounts
 */
import jwt, { type JwtPayload, type SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';
import { randomToken } from '../utils/crypto';

export const AUTH_ROLES = ['parent', 'tutor', 'activity_provider', 'admin'] as const;
export type AuthRole = (typeof AUTH_ROLES)[number];

export interface AccessTokenClaims {
  sub: string;
  role: AuthRole;
  email: string;
  name?: string;
  sid?: string;
  key?: string;
  adminRole?: string;
}

export interface VerifiedAccessToken extends AccessTokenClaims {
  jti: string;
  iat: number;
  exp: number;
}

export function signAccessToken(claims: AccessTokenClaims): { token: string; expiresAt: string } {
  const expiresIn = (
    claims.role === 'admin' ? env.JWT_ADMIN_EXPIRES_IN : env.JWT_EXPIRES_IN
  ) as SignOptions['expiresIn'];

  const { sub, ...rest } = claims;
  const token = jwt.sign(rest, env.JWT_SECRET, {
    algorithm: 'HS256',
    subject: sub,
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    expiresIn,
    jwtid: randomToken(12),
  });

  const decoded = jwt.decode(token) as JwtPayload;
  return { token, expiresAt: new Date((decoded.exp ?? 0) * 1000).toISOString() };
}

export class TokenVerificationError extends Error {
  constructor(
    message: string,
    readonly reason: 'expired' | 'invalid'
  ) {
    super(message);
  }
}

export function verifyAccessToken(token: string): VerifiedAccessToken {
  let payload: JwtPayload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET, {
      algorithms: ['HS256'],
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    }) as JwtPayload;
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      throw new TokenVerificationError('Access token expired.', 'expired');
    }
    throw new TokenVerificationError('Access token is invalid.', 'invalid');
  }

  const role = payload.role as AuthRole;
  if (!payload.sub || !AUTH_ROLES.includes(role) || typeof payload.email !== 'string') {
    throw new TokenVerificationError('Access token is malformed.', 'invalid');
  }

  return {
    sub: payload.sub,
    role,
    email: payload.email,
    name: typeof payload.name === 'string' ? payload.name : undefined,
    sid: typeof payload.sid === 'string' ? payload.sid : undefined,
    key: typeof payload.key === 'string' ? payload.key : undefined,
    adminRole: typeof payload.adminRole === 'string' ? payload.adminRole : undefined,
    jti: String(payload.jti ?? ''),
    iat: Number(payload.iat ?? 0),
    exp: Number(payload.exp ?? 0),
  };
}
