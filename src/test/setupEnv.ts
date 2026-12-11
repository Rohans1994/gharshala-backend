/**
 * Test environment bootstrap. Loaded via `node --import tsx --import ./src/test/setupEnv.ts --test`
 * so validated env (src/config/env.ts) sees safe dummy values. No network calls are made by tests.
 */
process.env.NODE_ENV = 'test';
process.env.SUPABASE_URL ??= 'https://test-project.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-role-key-not-real';
process.env.JWT_SECRET ??= 'test-jwt-secret-that-is-at-least-32-characters-long';
process.env.BREVO_API_KEY = '';
process.env.GEMINI_API_KEY = '';
process.env.ANTHROPIC_API_KEY = '';
process.env.BUNNY_STREAM_API_KEY = '';
