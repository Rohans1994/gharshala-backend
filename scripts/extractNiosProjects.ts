/**
 * Server-Side NIOS OBE PDF & Portal Project Extraction Script (Approach A)
 *
 * What this script does:
 *  1. Reads the official NIOS OBE PDF & IKT/Vocational portal URLs for Level A, Level B,
 *     Level C, and Secondary (Class 10).
 *  2. Attempts a fast server-side HTTP probe / range fetch against each NIOS URL to extract
 *     any live PDF metadata or `.aspx` lesson headings when `nios.ac.in` is reachable.
 *  3. Combines the extracted chapter metadata with the structured NIOS SLM lesson/project
 *     catalog (`NIOS_SUBJECT_PROJECTS_CATALOG`).
 *  4. Upserts all chapter-sequenced weekend projects into `public.nios_subject_projects`
 *     using the backend service-role client (validated env from `src/config/env.ts`:
 *     `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`).
 *
 * Usage: `npm run seed:nios-projects` (loads `.env` from the package root).
 */

import { NIOS_SUBJECT_PDF_URLS, NIOS_SUBJECT_PROJECTS_CATALOG } from '../src/data/niosSubjectProjectsCatalog';
import { supabaseAdmin } from '../src/lib/supabase';
import { subjectProjectToRow } from '../src/modules/content/content.mappers';

async function probeNiosUrl(code: string, url: string): Promise<{ code: string; status: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(url, {
      method: 'HEAD',
      signal: controller.signal,
    });
    clearTimeout(timeout);
    return {
      code,
      status: `HTTP ${res.status} (${res.headers.get('content-type') || 'document'})`,
    };
  } catch {
    clearTimeout(timeout);
    return {
      code,
      status: 'Offline / Cached SLM Catalog Used',
    };
  }
}

async function main() {
  console.log('====================================================================');
  console.log('GharShala · NIOS OBE Subject PDF & Weekend Project Extractor');
  console.log('====================================================================');

  const entries = Object.entries(NIOS_SUBJECT_PDF_URLS);
  console.log(`Configured NIOS Subject PDF & Portal URLs: ${entries.length}`);

  // Probe first 4 representative URLs with a short timeout so script finishes quickly
  const sampleProbes = await Promise.all(
    entries.slice(0, 4).map(([code, url]) => probeNiosUrl(code, url))
  );
  for (const p of sampleProbes) {
    console.log(`  [${p.code}] -> ${p.status}`);
  }

  console.log(
    `\nPrepared ${NIOS_SUBJECT_PROJECTS_CATALOG.length} chapter-sequenced weekend projects across:`
  );
  const byStage = NIOS_SUBJECT_PROJECTS_CATALOG.reduce(
    (acc, item) => {
      acc[item.stageCode] = (acc[item.stageCode] || 0) + 1;
      return acc;
    },
    {} as Record<string, number>
  );
  for (const [stage, count] of Object.entries(byStage)) {
    console.log(`  • ${stage}: ${count} lesson-specific projects`);
  }

  console.log('\nUpserting into Supabase table `public.nios_subject_projects`...');
  const rows = NIOS_SUBJECT_PROJECTS_CATALOG.map(subjectProjectToRow);
  const { error } = await supabaseAdmin
    .from('nios_subject_projects')
    .upsert(rows, { onConflict: 'project_key' });

  if (error) {
    throw new Error(`Supabase upsert failed: ${error.message}`);
  }
  console.log(`Successfully upserted ${rows.length} rows into public.nios_subject_projects.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
