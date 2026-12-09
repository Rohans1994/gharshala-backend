import { z } from 'zod';

export const emailSchema = z
  .string({ error: 'Email is required.' })
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: 'Please enter a valid email address.' }));

export const passwordSchema = z
  .string({ error: 'Password is required.' })
  .trim()
  .min(6, 'Password must be at least 6 characters.')
  .max(128, 'Password must be at most 128 characters.');

export const otpCodeSchema = z
  .string()
  .transform((v) => v.replace(/\D/g, ''))
  .pipe(z.string().regex(/^\d{6}$/, 'Please enter the 6-digit OTP sent to your email.'));

export const accountTypeSchema = z.enum(['parent', 'tutor', 'activity']);
export const otpModeSchema = z.enum(['signup', 'login', 'reset']);

/** Fields any registration endpoint accepts to prove email ownership. */
export const emailProofSchema = z.object({
  otpCode: z.string().optional(),
  otpVerificationToken: z.string().optional(),
});

export const sendOtpBody = z.object({
  email: emailSchema,
  mode: otpModeSchema.default('signup'),
  accountType: accountTypeSchema.default('parent'),
  recipientName: z.string().trim().max(120).optional(),
});

export const verifyOtpBody = z.object({
  email: emailSchema,
  otpCode: otpCodeSchema,
  mode: otpModeSchema.default('signup'),
  accountType: accountTypeSchema.default('parent'),
});

export const resetPasswordBody = z
  .object({
    accountType: accountTypeSchema,
    email: emailSchema,
    newPassword: passwordSchema,
    otpCode: z.string().optional(),
    verificationToken: z.string().optional(),
  })
  .refine((b) => Boolean(b.verificationToken) || (b.otpCode ?? '').replace(/\D/g, '').length === 6, {
    message: 'Please verify the 6-digit OTP sent to your email before resetting your password.',
    path: ['otpCode'],
  });

export type SendOtpBody = z.infer<typeof sendOtpBody>;
export type VerifyOtpBody = z.infer<typeof verifyOtpBody>;
export type ResetPasswordBody = z.infer<typeof resetPasswordBody>;
