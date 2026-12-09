/**
 * Seeds `public.nios_centres` from the bundled CSV `seed/nios_centres_all_india_95196fb8.csv`
 * (upsert on `centre_code`, batches of 500) using the backend service-role client.
 *
 * Usage: `npm run seed:nios-centres` (loads `.env` from the package root; needs
 * `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`).
 *
 * Replaces the former browser-side `seedNiosCentresToSupabase()`.
 */
import { supabaseAdmin } from '../src/lib/supabase';
import {
  loadNiosCentresFromSeedCsv,
  resolveNiosCentresSeedPath,
} from '../src/modules/content/niosCentresCsv';

const BATCH_SIZE = 500;

async function main() {
  console.log(`Reading ${resolveNiosCentresSeedPath()} ...`);
  const records = await loadNiosCentresFromSeedCsv();
  const totalCount = records.length;
  console.log(`Parsed ${totalCount} unique NIOS centres. Upserting into public.nios_centres ...`);

  let seededCount = 0;
  for (let offset = 0; offset < totalCount; offset += BATCH_SIZE) {
    // `id` is never set by the CSV parser; the DB generates it.
    const batch = records.slice(offset, offset + BATCH_SIZE);
    const { error } = await supabaseAdmin.from('nios_centres').upsert(batch, { onConflict: 'centre_code' });
    if (error) {
      throw new Error(`Upsert failed after ${seededCount}/${totalCount} rows: ${error.message}`);
    }
    seededCount += batch.length;
    console.log(`  ${seededCount}/${totalCount}`);
  }

  console.log(`Done. Seeded ${seededCount} rows into public.nios_centres.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
