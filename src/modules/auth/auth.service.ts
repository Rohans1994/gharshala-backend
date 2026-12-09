import { findRowByEmail } from '../../lib/emailLookup';
import { getMailProvider, isMailDeliveryAvailable } from '../../lib/mailer';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import { legacyPbkdf2PasswordHash, maskEmail } from '../../utils/crypto';
import type { ResetPasswordBody, SendOtpBody, VerifyOtpBody } from './auth.schemas';
import { authorizePasswordReset, issueOtp, verifyOtp, type OtpAccountType } from './otp.service';

export function getOtpConfig() {
  const provider = getMailProvider();
  return {
    brevoConfigured: provider === 'brevo_api' || provider === 'brevo_smtp',
    deliveryAvailable: isMailDeliveryAvailable(),
    provider,
  };
}

/** Looks up the account a password reset is for; returns a display name for the email. */
async function findResetTarget(accountType: OtpAccountType, email: string): Promise<string | undefined> {
  if (accountType === 'tutor') {
    const row = await findRowByEmail<{ id: string; full_name?: string; is_active?: boolean }>(
      'tutor_accounts',
      'id, full_name, is_active',
      email
    );
    if (!row?.id || row.is_active === false) {
      throw ApiError.notFound('No active tutor account found for this email address.');
    }
    return row.full_name;
  }
  if (accountType === 'activity') {
    const row = await findRowByEmail<{ id: string; owner_name?: string; business_name?: string }>(
      'activity_provider_accounts',
      'id, owner_name, business_name, account_claimed',
      email,
      { column: 'account_claimed', value: true }
    );
    if (!row?.id) {
      throw ApiError.notFound('No activity provider account found for this email address.');
    }
    return row.owner_name || row.business_name;
  }
  const row = await findRowByEmail<{ id: string; full_name?: string }>('users', 'id, full_name', email);
  if (!row?.id) throw ApiError.notFound('No parent account found for this email address.');
  return row.full_name;
}

export async function sendOtp(body: SendOtpBody) {
  let recipientName = body.recipientName;
  if (body.mode === 'reset') {
    recipientName = recipientName || (await findResetTarget(body.accountType, body.email));
  }

  const result = await issueOtp({
    email: body.email,
    mode: body.mode,
    accountType: body.accountType,
    recipientName,
  });

  return {
    sent: true,
    provider: result.provider,
    expiresInSeconds: result.expiresInSeconds,
    maskedEmail: maskEmail(body.email),
  };
}

export function confirmOtp(body: VerifyOtpBody) {
  const { verificationToken, expiresInSeconds } = verifyOtp({
    email: body.email,
    code: body.otpCode,
    mode: body.mode,
    accountType: body.accountType,
  });
  return { verified: true, email: body.email, verificationToken, expiresInSeconds };
}

/**
 * Resets the password via the service_role-only SECURITY DEFINER RPCs from migration 000019.
 * The OTP is consumed only after the database update succeeds.
 */
export async function resetPassword(body: ResetPasswordBody) {
  const consume = authorizePasswordReset({
    email: body.email,
    accountType: body.accountType,
    verificationToken: body.verificationToken,
    otpCode: body.otpCode,
  });

  const rpc =
    body.accountType === 'tutor'
      ? supabaseAdmin.rpc('reset_tutor_account_password', {
          p_email: body.email,
          p_raw_password: body.newPassword,
        })
      : body.accountType === 'activity'
        ? supabaseAdmin.rpc('reset_activity_provider_password', {
            p_email: body.email,
            p_raw_password: body.newPassword,
          })
        : supabaseAdmin.rpc('reset_parent_user_password', {
            p_email: body.email,
            p_encrypted_or_raw_password: legacyPbkdf2PasswordHash(body.newPassword, body.email),
          });

  const { error } = await rpc;
  if (error) throw ApiError.fromSupabase(error, 'Could not reset your password.');

  consume();
  return { reset: true, email: body.email, accountType: body.accountType };
}
