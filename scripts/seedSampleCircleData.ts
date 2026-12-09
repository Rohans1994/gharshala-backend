/**
 * Sample families for trying out neighbourhood circles (development / demo only).
 *
 *   npm run sample:circles              add sample waitlist families (dummy @example.com emails)
 *   npm run sample:circles -- --remove  remove them, plus circles created with --created-by sample-data
 *
 * Rows go into `launch_waitlist` with source 'sample_data', so they never appear as real parent
 * accounts and can be removed in one step. Then preview / create circles from them:
 *
 *   npm run communities:generate -- --dry-run
 *   npm run communities:generate -- --created-by sample-data
 */
import { supabaseAdmin } from '../src/lib/supabase';

const SAMPLE_SOURCE = 'sample_data';
const SAMPLE_CREATED_BY = 'sample-data';

/** PIN code, locality (for the email label) and number of sample families. */
const SAMPLE_AREAS: { pincode: string; locality: string; families: number }[] = [
  { pincode: '400078', locality: 'bhandup-west', families: 4 },
  { pincode: '400079', locality: 'vikhroli', families: 3 },
  { pincode: '400081', locality: 'mulund-east', families: 3 },
  { pincode: '400082', locality: 'mulund-colony', families: 2 },
  { pincode: '400083', locality: 'kannamwar-nagar', families: 2 },
  { pincode: '400031', locality: 'wadala', families: 3 },
  { pincode: '400022', locality: 'sion', families: 4 },
  { pincode: '400019', locality: 'matunga', families: 3 },
  { pincode: '400014', locality: 'dadar', families: 5 },
  { pincode: '400015', locality: 'sewree', families: 2 },
  { pincode: '400017', locality: 'dharavi', families: 2 },
  { pincode: '400033', locality: 'tank-road', families: 2 },
];

const STAGES = ['LEVEL_A', 'LEVEL_B', 'LEVEL_C', 'SECONDARY_10', 'NOT_SURE'];
const FEATURE_SETS = [
  ['weekly_timetable', 'community', 'weekend_projects'],
  ['create_tests', 'progress_reports', 'book_tutors'],
  ['community', 'study_material_exchange', 'book_activities'],
  ['parent_videos', 'kid_videos', 'nios_admission_guidance'],
  ['community', 'nios_centres', 'readiness_check'],
];

async function add() {
  let i = 0;
  const rows = SAMPLE_AREAS.flatMap((area) =>
    Array.from({ length: area.families }, (_, n) => {
      const row = {
        email: `sample.parent.${area.locality}.${n + 1}@example.com`,
        pincode: area.pincode,
        child_stage: STAGES[i % STAGES.length],
        interested_features: FEATURE_SETS[i % FEATURE_SETS.length],
        source: SAMPLE_SOURCE,
      };
      i++;
      return row;
    })
  );
  const { error } = await supabaseAdmin.from('launch_waitlist').upsert(rows, { onConflict: 'email' });
  if (error) throw new Error(`Could not add sample families: ${error.message}`);
  console.log(`Added ${rows.length} sample families across ${SAMPLE_AREAS.length} PIN codes (source '${SAMPLE_SOURCE}').`);
  for (const a of SAMPLE_AREAS) console.log(`  ${a.pincode}  ${a.locality.padEnd(16)} ${a.families} families`);
}

async function remove() {
  const { data: circles, error: cErr } = await supabaseAdmin
    .from('communities')
    .delete()
    .eq('created_by', SAMPLE_CREATED_BY)
    .select('name');
  if (cErr) throw new Error(`Could not remove sample circles: ${cErr.message}`);
  const { data: rows, error: wErr } = await supabaseAdmin
    .from('launch_waitlist')
    .delete()
    .eq('source', SAMPLE_SOURCE)
    .select('email');
  if (wErr) throw new Error(`Could not remove sample families: ${wErr.message}`);
  console.log(`Removed ${rows?.length ?? 0} sample families and ${circles?.length ?? 0} sample circles.`);
}

(process.argv.includes('--remove') ? remove() : add()).catch((err) => {
  console.error(err);
  process.exit(1);
});
