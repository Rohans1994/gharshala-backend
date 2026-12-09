import { escapeIlikePattern, supabaseAdmin } from './supabase';

export type AccountTable = 'tutor_accounts' | 'users' | 'activity_provider_accounts' | 'admin_accounts';

/**
 * Finds a row by email using an exact match first and a case-insensitive fallback
 * (with LIKE wildcards escaped and a strict JS equality check on the result).
 */
export async function findRowByEmail<T extends { id?: string; email?: string | null }>(
  table: AccountTable,
  columns: string,
  normalizedEmail: string,
  extraEq?: { column: string; value: boolean | string }
): Promise<T | null> {
  const selectCols = columns.includes('email') ? columns : `${columns}, email`;
  const email = normalizedEmail.trim().toLowerCase();

  let exact = supabaseAdmin.from(table).select(selectCols).eq('email', email);
  if (extraEq) exact = exact.eq(extraEq.column, extraEq.value);
  const { data: exactRows, error: exactErr } = await exact.limit(2);
  if (exactErr) throw exactErr;
  const exactMatch = ((exactRows ?? []) as unknown as T[]).find(
    (r) => String(r?.email || '').trim().toLowerCase() === email
  );
  if (exactMatch) return exactMatch;

  let ci = supabaseAdmin.from(table).select(selectCols).ilike('email', escapeIlikePattern(email));
  if (extraEq) ci = ci.eq(extraEq.column, extraEq.value);
  const { data: ciRows, error: ciErr } = await ci.limit(5);
  if (ciErr) throw ciErr;
  return (
    ((ciRows ?? []) as unknown as T[]).find(
      (r) => String(r?.email || '').trim().toLowerCase() === email
    ) ?? null
  );
}
