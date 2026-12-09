/**
 * Transactional email via Brevo (REST API key `xkeysib-...` or SMTP key `xsmtpsib-...`).
 *
 * In non-production environments without Brevo credentials, emails are written to the
 * server log instead so the OTP flows remain testable locally. Production refuses to send.
 */
import nodemailer from 'nodemailer';
import { env } from '../config/env';
import { ApiError } from '../utils/ApiError';
import { logger } from './logger';

export type MailProvider = 'brevo_api' | 'brevo_smtp' | 'dev_console';

export interface MailMessage {
  toEmail: string;
  toName: string;
  subject: string;
  text: string;
  html: string;
}

/** Message shown to users when email delivery fails; technical details are only logged. */
const EMAIL_UNAVAILABLE_MESSAGE =
  "We couldn't send the verification email right now. Please try again in a few minutes.";

export function isMailDeliveryAvailable(): boolean {
  return env.brevo.configured || !env.isProduction;
}

export function getMailProvider(): MailProvider | 'unconfigured' {
  if (env.brevo.configured) return env.brevo.provider as MailProvider;
  return env.isProduction ? 'unconfigured' : 'dev_console';
}

function sanitizeHeader(value: string): string {
  return value.replace(/[\r\n"<>]/g, '').trim();
}

export async function sendMail(message: MailMessage): Promise<MailProvider> {
  if (!env.brevo.configured) {
    if (env.isProduction) {
      logger.error('Email delivery is not configured: set BREVO_API_KEY and BREVO_SENDER_EMAIL');
      throw ApiError.serviceUnavailable(EMAIL_UNAVAILABLE_MESSAGE, { brevoConfigured: false });
    }
    logger.warn(
      { to: message.toEmail, subject: message.subject, text: message.text },
      '[dev mailer] Brevo not configured - email logged instead of sent'
    );
    return 'dev_console';
  }

  const { apiKey, senderEmail, senderName, smtpLogin } = env.brevo;

  if (env.brevo.provider === 'brevo_smtp') {
    const transporter = nodemailer.createTransport({
      host: 'smtp-relay.brevo.com',
      port: 587,
      secure: false,
      auth: { user: smtpLogin, pass: apiKey },
    });
    try {
      await transporter.sendMail({
        from: `"${sanitizeHeader(senderName)}" <${senderEmail}>`,
        to: `"${sanitizeHeader(message.toName)}" <${message.toEmail}>`,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
    } catch (err) {
      const msg = String((err as Error)?.message || '');
      logger.error(
        { err },
        msg.includes('525') || /unauthorized ip/i.test(msg)
          ? 'Brevo SMTP blocked this server IP (Brevo → Security → Authorized IPs)'
          : 'Brevo SMTP delivery failed'
      );
      throw ApiError.upstream(EMAIL_UNAVAILABLE_MESSAGE, err);
    }
    return 'brevo_smtp';
  }

  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'api-key': apiKey,
    },
    body: JSON.stringify({
      sender: { name: senderName, email: senderEmail },
      to: [{ email: message.toEmail, name: message.toName }],
      subject: message.subject,
      htmlContent: message.html,
      textContent: message.text,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    let parsedMsg = errText;
    try {
      const parsed = JSON.parse(errText) as { message?: string; code?: string };
      parsedMsg = parsed.message || parsed.code || errText;
    } catch {
      // keep raw text
    }
    logger.error(
      { status: res.status, brevoMessage: parsedMsg },
      /unauthori[sz]ed ip|unrecogni[sz]ed ip/i.test(parsedMsg)
        ? 'Brevo API blocked this server IP (Brevo → Security → Authorized IPs)'
        : 'Brevo API email delivery failed'
    );
    throw ApiError.upstream(EMAIL_UNAVAILABLE_MESSAGE);
  }

  return 'brevo_api';
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
