/**
 * Server-side Supabase client.
 *
 * Uses the service role key, which bypasses RLS. It must only ever be used inside
 * this backend after the request has been authenticated/authorised by middleware.
 * Services are responsible for scoping every query to the authenticated principal
 * (e.g. `.eq('parent_id', req.auth.sub)`).
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from '../config/env';

export const supabaseAdmin: SupabaseClient = createClient(
  env.SUPABASE_URL,
  env.SUPABASE_SERVICE_ROLE_KEY,
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: { 'X-Client-Info': 'gharshala-backend' },
    },
  }
);

/** Escapes `%`, `_` and `\` so a value can be used safely inside `ilike`. */
export function escapeIlikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function isValidUuid(value?: string | null): value is string {
  return (
    !!value &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}
