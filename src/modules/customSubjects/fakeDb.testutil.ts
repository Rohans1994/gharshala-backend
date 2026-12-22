/**
 * Tiny in-memory stand-in for the Supabase query builder, enough for the custom subject service
 * (select / eq / in / order / maybeSingle / single / insert / update / delete / head counts).
 */
import { randomUUID } from 'node:crypto';

type Row = Record<string, unknown>;

export function createFakeDb(seed: Record<string, Row[]> = {}) {
  const tables: Record<string, Row[]> = { kids: [], custom_subjects: [], custom_subject_chapters: [], ...seed };
  const uniques: Record<string, string[][]> = {
    custom_subjects: [['kid_id', 'subject_code']],
    custom_subject_chapters: [['custom_subject_id', 'chapter_number']],
  };

  function from(table: string) {
    tables[table] ??= [];
    let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let payload: Row | Row[] | null = null;
    let head = false;
    let returnRows = false;
    const filters: ((r: Row) => boolean)[] = [];
    let orderBy: string | null = null;

    const matching = () => tables[table].filter((r) => filters.every((f) => f(r)));
    const run = (single: 'one' | 'maybe' | null) => {
      let rows: Row[] = [];
      if (op === 'insert') {
        const list = (Array.isArray(payload) ? payload : [payload!]).map((p): Row => ({
          id: randomUUID(),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          ...p,
        }));
        for (const r of list) {
          for (const cols of uniques[table] ?? []) {
            if (tables[table].some((e) => cols.every((c) => e[c] === r[c]))) {
              return { data: null, error: { code: '23505', message: 'duplicate key' } };
            }
          }
        }
        tables[table].push(...list);
        rows = list;
      } else if (op === 'update') {
        rows = matching();
        rows.forEach((r) => Object.assign(r, payload));
      } else if (op === 'delete') {
        rows = matching();
        tables[table] = tables[table].filter((r) => !rows.includes(r));
      } else {
        rows = matching();
        if (orderBy) rows = [...rows].sort((a, b) => String(a[orderBy!]).localeCompare(String(b[orderBy!]), undefined, { numeric: true }));
      }
      if (head) return { data: null, count: rows.length, error: null };
      if (single === 'one') return rows[0] ? { data: { ...rows[0] }, error: null } : { data: null, error: { code: 'PGRST116', message: 'no rows' } };
      if (single === 'maybe') return { data: rows[0] ? { ...rows[0] } : null, error: null };
      if ((op === 'insert' || op === 'update') && !returnRows) return { data: null, error: null };
      return { data: rows.map((r) => ({ ...r })), error: null };
    };

    const q: any = {
      select: (_cols?: string, opts?: { count?: string; head?: boolean }) => {
        if (op === 'select') op = 'select';
        else returnRows = true;
        head = Boolean(opts?.head);
        return q;
      },
      insert: (p: Row | Row[]) => ((op = 'insert'), (payload = p), q),
      update: (p: Row) => ((op = 'update'), (payload = p), q),
      delete: () => ((op = 'delete'), q),
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
      in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), q),
      order: (c: string) => ((orderBy = c), q),
      maybeSingle: async () => run('maybe'),
      single: async () => run('one'),
      then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) => {
        try {
          resolve(run(null));
        } catch (e) {
          reject?.(e);
        }
      },
    };
    return q;
  }

  return { tables, from };
}
