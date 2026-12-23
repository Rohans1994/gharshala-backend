/**
 * Centralised, validated environment configuration.
 *
 * Every environment variable the backend reads MUST be declared here.
 * The process fails fast at boot if a required variable is missing or invalid,
 * so misconfiguration never surfaces as a confusing runtime error.
 */
import 'dotenv/config';
import { z } from 'zod';

const booleanFromString = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => v === 'true' || v === '1');

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v ?? '').trim());

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TRUST_PROXY: booleanFromString,

  /** Comma separated list of UI origins allowed to call this API (CORS). */
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  /** Public URL of the UI (used in transactional emails). */
  APP_URL: z.string().url().default('http://localhost:3000'),

  // --- Supabase (server-side only; the service role key must NEVER reach the UI) ---
  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20, 'SUPABASE_SERVICE_ROLE_KEY is required'),
  SUPABASE_TUTOR_DOCS_BUCKET: z.string().default('tutor-verification-docs'),
  SUPABASE_PROVIDER_DOCS_BUCKET: z.string().default('activity-provider-verification-docs'),
  SUPABASE_PARENT_DOCS_BUCKET: z.string().default('parent-verification-docs'),

  // --- API access tokens (issued by this backend, verified by auth middleware) ---
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_ISSUER: z.string().default('gharshala-backend'),
  JWT_AUDIENCE: z.string().default('gharshala-ui'),
  JWT_EXPIRES_IN: z.string().default('12h'),
  JWT_ADMIN_EXPIRES_IN: z.string().default('8h'),
  /** How long (seconds) a verified DB session lookup is cached by the auth middleware. */
  AUTH_SESSION_CACHE_TTL_SECONDS: z.coerce.number().int().min(0).default(30),

  // --- Rate limiting ---
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(600),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),

  // --- Brevo transactional email (OTP) ---
  BREVO_API_KEY: optionalString,
  BREVO_SENDER_EMAIL: optionalString,
  BREVO_SENDER_NAME: z.string().default('GharShalaHub'),
  BREVO_SMTP_LOGIN: optionalString,

  // --- Admin portal ---
  ADMIN_BOOTSTRAP_PASSCODE: optionalString,

  // --- AI for lesson tests (generation + written-answer marking) ---
  // auto: Claude when ANTHROPIC_API_KEY is set, otherwise Gemini. The other configured provider is
  // tried if the first one fails; the built-in NIOS question engine is the last fallback.
  AI_PROVIDER: z.enum(['auto', 'claude', 'gemini']).default('auto'),

  /** Neighbourhood circles for parents (false = "Coming soon"; the parent community API answers 503). */
  COMMUNITY_ENABLED: z
    .enum(['true', 'false', '1', '0', ''])
    .optional()
    .transform((v) => (v === undefined || v === '' ? true : v === 'true' || v === '1')),

  // --- Anthropic Claude ---
  ANTHROPIC_API_KEY: optionalString,
  ANTHROPIC_MODEL: z.string().default('claude-haiku-5-5'),
  // Needed when the API key is not scoped to a workspace (sent as the anthropic-workspace-id header).
  ANTHROPIC_WORKSPACE_ID: optionalString,

  // --- Google Gemini ---
  GEMINI_API_KEY: optionalString,
  GEMINI_MODEL: z.string().default('gemini-4-hydrogen'),

  // --- Bunny Stream (lesson explainer videos) ---
  BUNNY_STREAM_LIBRARY_ID: optionalString,
  // Library API key (Stream > library > API): used only by the upload script.
  BUNNY_STREAM_API_KEY: optionalString,
  // Token authentication key (Stream > library > Security): signs player links that expire.
  BUNNY_STREAM_TOKEN_KEY: optionalString,
  // How long a signed player link stays valid, in seconds (default 2 hours).
  BUNNY_STREAM_EMBED_TTL_SECONDS: z.coerce.number().int().min(300).max(86_400).default(7200),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
    .join('\n');
  // eslint-disable-next-line no-console
  console.error(`\nInvalid backend environment configuration:\n${issues}\n\nSee .env.example.\n`);
  process.exit(1);
}

const raw = parsed.data;

export const env = {
  ...raw,
  isProduction: raw.NODE_ENV === 'production',
  isTest: raw.NODE_ENV === 'test',
  corsOrigins: raw.CORS_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean),
  brevo: {
    apiKey: raw.BREVO_API_KEY,
    senderEmail: raw.BREVO_SENDER_EMAIL || raw.BREVO_SMTP_LOGIN,
    senderName: raw.BREVO_SENDER_NAME,
    smtpLogin: raw.BREVO_SMTP_LOGIN || raw.BREVO_SENDER_EMAIL,
    get configured() {
      return Boolean(raw.BREVO_API_KEY) && Boolean(raw.BREVO_SENDER_EMAIL || raw.BREVO_SMTP_LOGIN);
    },
    get provider(): 'brevo_api' | 'brevo_smtp' | 'unconfigured' {
      if (!raw.BREVO_API_KEY) return 'unconfigured';
      return raw.BREVO_API_KEY.startsWith('xsmtpsib-') ? 'brevo_smtp' : 'brevo_api';
    },
  },
  gemini: {
    apiKey: raw.GEMINI_API_KEY,
    model: raw.GEMINI_MODEL,
    get configured() {
      return Boolean(raw.GEMINI_API_KEY);
    },
  },
  anthropic: {
    apiKey: raw.ANTHROPIC_API_KEY,
    model: raw.ANTHROPIC_MODEL,
    workspaceId: raw.ANTHROPIC_WORKSPACE_ID,
    get configured() {
      return Boolean(raw.ANTHROPIC_API_KEY);
    },
  },
  aiProvider: raw.AI_PROVIDER,
  features: {
    community: raw.COMMUNITY_ENABLED,
  },
  bunnyStream: {
    libraryId: raw.BUNNY_STREAM_LIBRARY_ID,
    apiKey: raw.BUNNY_STREAM_API_KEY,
    tokenKey: raw.BUNNY_STREAM_TOKEN_KEY,
    embedTtlSeconds: raw.BUNNY_STREAM_EMBED_TTL_SECONDS,
    get configured() {
      return Boolean(raw.BUNNY_STREAM_LIBRARY_ID);
    },
  },
} as const;

export type Env = typeof env;
