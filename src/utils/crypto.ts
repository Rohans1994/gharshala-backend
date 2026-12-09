import crypto from 'node:crypto';

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/** Constant-time comparison for UTF-8 strings (tokens, codes). */
export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

/**
 * Legacy client-side pre-hash applied to parent/tutor/provider passwords before they are
 * passed to pgcrypto `crypt()` in the database. Kept server-side so existing stored hashes
 * keep verifying after the UI/backend split (the UI now sends the raw password over TLS).
 */
export function legacyPbkdf2PasswordHash(plainPassword: string, email: string): string {
  const salt = `gharshala-v1:${email.trim().toLowerCase()}`;
  const hex = crypto.pbkdf2Sync(plainPassword, salt, 100_000, 32, 'sha256').toString('hex');
  return `enc:pbkdf2:sha256:${hex}`;
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return email;
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(1, local.length - visible.length))}@${domain}`;
}
