/**
 * Email OTP issuing / verification.
 *
 * NOTE: OTP records live in process memory. This is fine for a single backend instance;
 * for horizontal scaling move `otpStore` to Redis or a Supabase table.
 *
 * Flow:
 *   1. POST /auth/otp/send    -> 6-digit code emailed (hashed + salted in the store)
 *   2. POST /auth/otp/verify  -> returns a short-lived `verificationToken`
 *   3. A follow-up endpoint (parent/tutor/provider registration, password reset) calls
 *      `consumeEmailVerification` / `consumeResetAuthorization` which accept either the
 *      verificationToken or the raw OTP code and delete the record (single use).
 */
import crypto from 'node:crypto';
import { escapeHtml, sendMail, type MailProvider } from '../../lib/mailer';
import { ApiError } from '../../utils/ApiError';
import { safeEqual } from '../../utils/crypto';

export type OtpAccountType = 'parent' | 'tutor' | 'activity';
export type OtpMode = 'signup' | 'login' | 'reset';

interface OtpRecord {
  salt: string;
  codeHash: string;
  expiresAt: number;
  attempts: number;
  lastSentAt: number;
  mode: OtpMode;
  accountType: OtpAccountType;
  verifiedUntil?: number;
  verificationToken?: string;
}

export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_RESEND_COOLDOWN_MS = 45 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_VERIFIED_WINDOW_MS = 15 * 60 * 1000;

const otpStore = new Map<string, OtpRecord>();

/**
 * Reset OTPs are namespaced per portal so a sign-up OTP (or another portal's reset OTP) can
 * never authorise a password reset. Sign-up/login OTPs only prove email ownership, so they
 * share one slot per email regardless of portal.
 */
function storeKey(email: string, mode: OtpMode, accountType: OtpAccountType): string {
  return mode === 'reset' ? `reset:${accountType}:${email}` : `verify:${email}`;
}

function hashCode(code: string, salt: string): string {
  return crypto.createHash('sha256').update(`${salt}:${code}`).digest('hex');
}

function codeMatches(record: OtpRecord, code: string): boolean {
  return safeEqual(hashCode(code, record.salt), record.codeHash);
}

const ROLE_LABEL: Record<OtpAccountType, string> = {
  parent: 'Parent',
  tutor: 'Tutor',
  activity: 'Activity Provider',
};

function buildOtpEmail(params: {
  name: string;
  code: string;
  mode: OtpMode;
  accountType: OtpAccountType;
}) {
  const roleLabel = ROLE_LABEL[params.accountType];
  const roleLower = roleLabel.toLowerCase();
  const isReset = params.mode === 'reset';
  const action = isReset
    ? `reset the password for your GharShalaHub ${roleLower} account`
    : params.mode === 'signup'
      ? `complete your GharShalaHub ${roleLower} account sign-up`
      : `sign in to your GharShalaHub ${roleLower} account`;
  const subject = isReset
    ? `${params.code} is your GharShalaHub ${roleLabel} password reset code`
    : `${params.code} is your GharShalaHub ${roleLabel} verification code`;

  const text = [
    `Hello ${params.name},`,
    '',
    `Your 6-digit GharShalaHub ${isReset ? 'password reset' : 'verification'} code is: ${params.code}`,
    '',
    `Enter this code to ${action}. It expires in 10 minutes.`,
    '',
    'If you did not request this code, you can safely ignore this email.',
    '',
    '— GharShalaHub Team',
  ].join('\n');

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f7f5f0;padding:32px 16px;color:#1f2937;">
      <div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #e5e7eb;border-radius:16px;padding:32px;">
        <p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#0f766e;">
          GharShalaHub · ${roleLabel} ${isReset ? 'Password Reset' : 'Verification'}
        </p>
        <h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#111827;">
          ${isReset ? 'Reset your password' : 'Verify your email address'}
        </h1>
        <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#4b5563;">
          Hello <strong>${escapeHtml(params.name)}</strong>, use the 6-digit code below to ${action}:
        </p>
        <div style="background:#f0fdfa;border:1px solid #99f6e4;border-radius:12px;padding:18px;text-align:center;margin:0 0 20px;">
          <span style="font-family:'Courier New',monospace;font-size:32px;font-weight:700;letter-spacing:.28em;color:#0f766e;">${params.code}</span>
        </div>
        <p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#6b7280;">
          This code is valid for <strong>10 minutes</strong> and can only be used once.
        </p>
        <p style="margin:0;font-size:12px;line-height:1.5;color:#9ca3af;">
          If you did not request this code, please ignore this email.
        </p>
      </div>
    </div>`.trim();

  return { subject, text, html };
}

export async function issueOtp(params: {
  email: string;
  mode: OtpMode;
  accountType: OtpAccountType;
  recipientName?: string;
}): Promise<{ provider: MailProvider; expiresInSeconds: number }> {
  const key = storeKey(params.email, params.mode, params.accountType);
  const existing = otpStore.get(key);
  const now = Date.now();

  if (existing && now - existing.lastSentAt < OTP_RESEND_COOLDOWN_MS) {
    const retryAfterSeconds = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - existing.lastSentAt)) / 1000);
    throw ApiError.tooManyRequests(`Please wait ${retryAfterSeconds}s before requesting a new OTP.`, {
      retryAfterSeconds,
    });
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const salt = crypto.randomBytes(16).toString('hex');
  const name = params.recipientName?.trim() || ROLE_LABEL[params.accountType];
  const email = buildOtpEmail({ name, code, mode: params.mode, accountType: params.accountType });

  const provider = await sendMail({ toEmail: params.email, toName: name, ...email });

  otpStore.set(key, {
    salt,
    codeHash: hashCode(code, salt),
    expiresAt: now + OTP_TTL_MS,
    attempts: 0,
    lastSentAt: now,
    mode: params.mode,
    accountType: params.accountType,
  });

  return { provider, expiresInSeconds: Math.floor(OTP_TTL_MS / 1000) };
}

export function verifyOtp(params: {
  email: string;
  code: string;
  mode: OtpMode;
  accountType: OtpAccountType;
}): { verificationToken: string; expiresInSeconds: number } {
  const key = storeKey(params.email, params.mode, params.accountType);
  const record = otpStore.get(key);
  const now = Date.now();

  if (!record) {
    throw ApiError.badRequest('No active OTP found for this email. Request a new code first.');
  }
  if (now > record.expiresAt) {
    otpStore.delete(key);
    throw ApiError.badRequest('This OTP has expired. Please request a fresh 6-digit OTP.');
  }
  if (record.attempts >= OTP_MAX_ATTEMPTS) {
    otpStore.delete(key);
    throw ApiError.tooManyRequests('Too many incorrect attempts. Please request a new 6-digit OTP.');
  }
  if (!codeMatches(record, params.code)) {
    record.attempts += 1;
    const remaining = Math.max(0, OTP_MAX_ATTEMPTS - record.attempts);
    if (remaining === 0) otpStore.delete(key);
    throw ApiError.badRequest(
      remaining > 0
        ? `Incorrect OTP code. ${remaining} attempt(s) remaining.`
        : 'Too many incorrect attempts. Please request a new 6-digit OTP.'
    );
  }

  const verificationToken = crypto.randomBytes(24).toString('hex');
  record.verifiedUntil = now + OTP_VERIFIED_WINDOW_MS;
  record.verificationToken = verificationToken;
  return { verificationToken, expiresInSeconds: Math.floor(OTP_VERIFIED_WINDOW_MS / 1000) };
}

/**
 * Checks (without consuming) that the caller proved ownership of the email, either via the
 * `verificationToken` from `verifyOtp` or by supplying the raw 6-digit code. Returns a
 * `consume` callback; call it only after the dependent DB write succeeded.
 */
function authorize(params: {
  email: string;
  mode: OtpMode;
  accountType: OtpAccountType;
  verificationToken?: string;
  otpCode?: string;
}): () => void {
  const key = storeKey(params.email, params.mode, params.accountType);
  const record = otpStore.get(key);
  const now = Date.now();
  const purpose = params.mode === 'reset' ? 'password reset' : 'email verification';

  if (!record) {
    throw ApiError.badRequest(`Please request and verify the 6-digit ${purpose} OTP sent to your email first.`);
  }

  const token = params.verificationToken?.trim();
  if (
    token &&
    record.verificationToken &&
    record.verifiedUntil &&
    now <= record.verifiedUntil &&
    safeEqual(record.verificationToken, token)
  ) {
    return () => otpStore.delete(key);
  }

  const code = (params.otpCode || '').replace(/\D/g, '');
  if (/^\d{6}$/.test(code) && now <= record.expiresAt && record.attempts < OTP_MAX_ATTEMPTS) {
    if (codeMatches(record, code)) return () => otpStore.delete(key);
    record.attempts += 1;
    const remaining = Math.max(0, OTP_MAX_ATTEMPTS - record.attempts);
    if (remaining === 0) otpStore.delete(key);
    throw ApiError.badRequest(
      remaining > 0
        ? `Incorrect 6-digit OTP. ${remaining} attempt(s) remaining.`
        : 'Too many incorrect attempts. Please request a new OTP.'
    );
  }

  throw ApiError.badRequest(`Your ${purpose} OTP has expired or is invalid. Please request a fresh OTP.`);
}

/** Used by registration endpoints (parent / tutor / activity provider sign-up). */
export function authorizeEmailVerification(params: {
  email: string;
  accountType: OtpAccountType;
  verificationToken?: string;
  otpCode?: string;
}): () => void {
  return authorize({ ...params, mode: 'signup' });
}

/** Used by the password reset endpoint. */
export function authorizePasswordReset(params: {
  email: string;
  accountType: OtpAccountType;
  verificationToken?: string;
  otpCode?: string;
}): () => void {
  return authorize({ ...params, mode: 'reset' });
}

/** Test helper. */
export function __resetOtpStoreForTests(): void {
  otpStore.clear();
}
