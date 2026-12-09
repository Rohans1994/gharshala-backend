import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { signAccessToken, verifyAccessToken } from '../lib/jwt';
import { ApiError } from '../utils/ApiError';
import { authenticate, extractBearerToken, revokeAccessToken } from './authenticate';

function fakeReq(authorization?: string): Request {
  return { headers: authorization ? { authorization } : {} } as Request;
}

async function run(handler: ReturnType<typeof authenticate>, req: Request): Promise<unknown> {
  return new Promise((resolve) => {
    const next: NextFunction = (err?: unknown) => resolve(err);
    void handler(req, {} as Response, next);
  });
}

describe('jwt', () => {
  it('round-trips claims', () => {
    const { token } = signAccessToken({ sub: 'u1', role: 'tutor', email: 'a@b.com', sid: 's', key: 'k' });
    const claims = verifyAccessToken(token);
    assert.equal(claims.sub, 'u1');
    assert.equal(claims.role, 'tutor');
    assert.equal(claims.sid, 's');
    assert.equal(claims.key, 'k');
    assert.ok(claims.jti);
  });

  it('rejects tokens signed with another secret', () => {
    const forged = jwt.sign({ role: 'admin', email: 'x@y.z' }, 'another-secret-another-secret-123', {
      subject: 'x',
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    });
    assert.throws(() => verifyAccessToken(forged));
  });

  it('rejects tokens with wrong audience', () => {
    const t = jwt.sign({ role: 'parent', email: 'x@y.z' }, env.JWT_SECRET, {
      subject: 'x',
      issuer: env.JWT_ISSUER,
      audience: 'someone-else',
    });
    assert.throws(() => verifyAccessToken(t));
  });

  it('rejects alg=none tokens', () => {
    const t = jwt.sign({ role: 'admin', email: 'x@y.z' }, '', {
      algorithm: 'none',
      subject: 'x',
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    });
    assert.throws(() => verifyAccessToken(t));
  });
});

describe('authenticate middleware', () => {
  it('extracts bearer tokens', () => {
    assert.equal(extractBearerToken(fakeReq('Bearer abc')), 'abc');
    assert.equal(extractBearerToken(fakeReq('Basic abc')), null);
    assert.equal(extractBearerToken(fakeReq()), null);
  });

  it('401s when the token is missing', async () => {
    const err = await run(authenticate('parent'), fakeReq());
    assert.ok(err instanceof ApiError);
    assert.equal(err.status, 401);
    assert.equal(err.code, 'UNAUTHORIZED');
  });

  it('401s on a garbage token', async () => {
    const err = await run(authenticate('parent'), fakeReq('Bearer not-a-jwt'));
    assert.ok(err instanceof ApiError);
    assert.equal(err.status, 401);
  });

  it('401 TOKEN_EXPIRED on an expired token', async () => {
    const expired = jwt.sign({ role: 'parent', email: 'p@x.com' }, env.JWT_SECRET, {
      subject: 'p1',
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      expiresIn: -10,
    });
    const err = await run(authenticate('parent'), fakeReq(`Bearer ${expired}`));
    assert.ok(err instanceof ApiError);
    assert.equal(err.code, 'TOKEN_EXPIRED');
  });

  it('403s when the role is not allowed (before any DB lookup)', async () => {
    const { token } = signAccessToken({ sub: 'p1', role: 'parent', email: 'p@x.com' });
    const err = await run(authenticate('admin'), fakeReq(`Bearer ${token}`));
    assert.ok(err instanceof ApiError);
    assert.equal(err.status, 403);
  });

  it('rejects revoked (signed-out) tokens', async () => {
    const { token } = signAccessToken({ sub: 'p1', role: 'parent', email: 'p@x.com' });
    revokeAccessToken(verifyAccessToken(token));
    const err = await run(authenticate('parent'), fakeReq(`Bearer ${token}`));
    assert.ok(err instanceof ApiError);
    assert.equal(err.code, 'TOKEN_EXPIRED');
  });
});
