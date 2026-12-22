/**
 * Publishes the Marathi (A111 / B111 / C111) weekend projects to `public.nios_subject_projects`.
 * Only the Marathi rows are written (upsert by `project_key`); NIOS rows are not touched.
 *
 * Usage: npm run seed:marathi-projects   (after `npm run build:marathi-catalog`)
 */
import { MARATHI_PROJECTS } from '../src/data/balbharatiMarathiCatalog';
import { supabaseAdmin } from '../src/lib/supabase';
import { subjectProjectToRow } from '../src/modules/content/content.mappers';

const CODES = ['A111', 'B111', 'C111'];

async function countMarathi(): Promise<number> {
  const { count, error } = await supabaseAdmin
    .from('nios_subject_projects')
    .select('id', { count: 'exact', head: true })
    .in('subject_code', CODES);
  if (error) throw new Error(`Count failed: ${error.message}`);
  return count ?? 0;
}

async function main() {
  const { count: total, error } = await supabaseAdmin.from('nios_subject_projects').select('id', { count: 'exact', head: true });
  if (error) throw new Error(`Count failed: ${error.message}`);
  const before = await countMarathi();
  console.log(`nios_subject_projects: ${total} rows, ${before} Marathi before.`);
  const rows = MARATHI_PROJECTS.map(subjectProjectToRow);
  const { error: upsertError } = await supabaseAdmin.from('nios_subject_projects').upsert(rows, { onConflict: 'project_key' });
  if (upsertError) throw new Error(`Upsert failed: ${upsertError.message}`);
  const after = await countMarathi();
  const { count: totalAfter } = await supabaseAdmin.from('nios_subject_projects').select('id', { count: 'exact', head: true });
  console.log(`Upserted ${rows.length} Marathi rows. Now ${totalAfter} rows, ${after} Marathi (${CODES.map((c) => `${c}: ${rows.filter((r) => r.subject_code === c).length}`).join(', ')}).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
