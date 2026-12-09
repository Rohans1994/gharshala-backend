import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { beforeEach, describe, it, mock } from 'node:test';
import { ApiError } from '../../utils/ApiError';
import {
  __resetOtpStoreForTests,
  authorizeEmailVerification,
  authorizePasswordReset,
  issueOtp,
  verifyOtp,
} from './otp.service';

const email = 'parent@example.com';

describe('otp.service', () => {
  beforeEach(() => {
    __resetOtpStoreForTests();
    mock.restoreAll();
    mock.method(crypto, 'randomInt', () => 123456);
  });

  it('issues, verifies and consumes a sign-up OTP via verification token', async () => {
    await issueOtp({ email, mode: 'signup', accountType: 'parent' });
    const { verificationToken } = verifyOtp({ email, code: '123456', mode: 'signup', accountType: 'parent' });
    const consume = authorizeEmailVerification({ email, accountType: 'tutor', verificationToken });
    consume();
    assert.throws(() => authorizeEmailVerification({ email, accountType: 'parent', verificationToken }), ApiError);
  });

  it('accepts the raw code at registration time', async () => {
    await issueOtp({ email, mode: 'signup', accountType: 'activity' });
    const consume = authorizeEmailVerification({ email, accountType: 'activity', otpCode: '123456' });
    assert.equal(typeof consume, 'function');
  });

  it('enforces the resend cooldown', async () => {
    await issueOtp({ email, mode: 'signup', accountType: 'parent' });
    await assert.rejects(issueOtp({ email, mode: 'signup', accountType: 'parent' }), (err: unknown) => {
      return err instanceof ApiError && err.status === 429 && typeof err.meta?.retryAfterSeconds === 'number';
    });
  });

  it('locks out after too many wrong codes', async () => {
    await issueOtp({ email, mode: 'signup', accountType: 'parent' });
    for (let i = 0; i < 5; i++) {
      assert.throws(() => verifyOtp({ email, code: '000000', mode: 'signup', accountType: 'parent' }), ApiError);
    }
    assert.throws(
      () => verifyOtp({ email, code: '123456', mode: 'signup', accountType: 'parent' }),
      (err: unknown) => err instanceof ApiError && /No active OTP/.test(err.message)
    );
  });

  it('never lets a sign-up OTP authorise a password reset', async () => {
    await issueOtp({ email, mode: 'signup', accountType: 'tutor' });
    assert.throws(() => authorizePasswordReset({ email, accountType: 'tutor', otpCode: '123456' }), ApiError);
  });

  it('scopes reset OTPs per portal', async () => {
    await issueOtp({ email, mode: 'reset', accountType: 'tutor' });
    assert.throws(() => authorizePasswordReset({ email, accountType: 'parent', otpCode: '123456' }), ApiError);
    assert.equal(typeof authorizePasswordReset({ email, accountType: 'tutor', otpCode: '123456' }), 'function');
  });
});
