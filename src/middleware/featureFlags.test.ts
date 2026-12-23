import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, describe, it } from 'node:test';
import type { Server } from 'node:http';
import { createApp } from '../app';
import { env } from '../config/env';

/** The flag is read on every request, so tests can switch it. */
const features = env.features as { community: boolean };

describe('COMMUNITY_ENABLED guard', () => {
  let server: Server;
  let base = '';
  const original = env.features.community;
  before(async () => {
    server = createApp().listen(0, '127.0.0.1');
    await new Promise<void>((r) => server.once('listening', () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/parents`;
  });
  after(() => server.close());
  afterEach(() => {
    features.community = original;
  });

  it('defaults to on', () => {
    assert.equal(original, true);
  });

  it('answers 503 "coming soon" for every parent community route while off', async () => {
    features.community = false;
    for (const [method, path] of [
      ['GET', '/me/circles'],
      ['POST', '/me/circles/11111111-1111-4111-8111-111111111111/join'],
      ['GET', '/me/circles/11111111-1111-4111-8111-111111111111/feed'],
      ['GET', '/me/meetups'],
      ['GET', '/me/notifications/unread-count'],
      ['POST', '/me/community-guidelines/accept'],
    ] as const) {
      const res = await fetch(`${base}${path}`, { method });
      assert.equal(res.status, 503, `${method} ${path}`);
      const body = (await res.json()) as { error?: { code?: string; message?: string } };
      assert.equal(body.error?.code, 'SERVICE_UNAVAILABLE');
      assert.match(String(body.error?.message), /coming soon/i);
    }
  });

  it('leaves the routes as they are while on (they still need a parent login)', async () => {
    features.community = true;
    const res = await fetch(`${base}/me/circles`);
    assert.equal(res.status, 401);
  });

  it('does not touch other parent routes', async () => {
    features.community = false;
    const res = await fetch(`${base}/me/kids`);
    assert.notEqual(res.status, 503);
  });
});
