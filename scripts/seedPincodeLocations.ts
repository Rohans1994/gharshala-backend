/**
 * Loads PIN code coordinates into `public.pincode_locations` (migration 20261208000030).
 *
 * Source: India Post "All India Pincode Directory" (one row per post office, with latitude and
 * longitude) published on the Open Government Data Platform, data.gov.in, under the Government
 * Open Data Licence – India. Download the CSV from the portal, then:
 *
 *   npm run seed:pincode-locations -- "path/to/pincode-directory.csv"
 *
 * Each PIN code becomes one centroid (median of its delivery post offices). Rows with missing
 * or out-of-India coordinates are skipped and counted. Upserts in batches of 1000.
 */
import fs from 'node:fs';
import path from 'node:path';
import { supabaseAdmin } from '../src/lib/supabase';
import { parsePincodeDirectoryCsv } from '../src/modules/communities/circlePlanner';

const BATCH_SIZE = 1000;

async function main() {
  // Accept an unquoted path containing spaces (joined back together) and ignore stray
  // characters typed before it (e.g. "±" from Option+Shift+= instead of "--").
  const file = process.argv
    .slice(2)
    .join(' ')
    .trim()
    .replace(/^[^\w./~-]+/, '')
    .replace(/^~(?=\/)/, process.env.HOME || '~');
  if (!file) {
    console.error('Usage: npm run seed:pincode-locations -- "<path to All India Pincode Directory CSV>"');
    process.exit(1);
  }
  const fullPath = path.resolve(file);
  if (!fs.existsSync(fullPath)) {
    console.error(`File not found: ${fullPath}\nTip: put the path in quotes if it contains spaces.`);
    process.exit(1);
  }
  console.log(`Reading ${fullPath} ...`);
  const { locations, skippedRows } = parsePincodeDirectoryCsv(fs.readFileSync(fullPath, 'utf8'));
  console.log(`Parsed ${locations.length} PIN codes (${skippedRows} post office rows skipped: missing/invalid coordinates).`);

  let done = 0;
  for (let i = 0; i < locations.length; i += BATCH_SIZE) {
    const batch = locations.slice(i, i + BATCH_SIZE).map((l) => ({
      pincode: l.pincode,
      office_name: l.officeName,
      district: l.district,
      state: l.state,
      latitude: l.latitude,
      longitude: l.longitude,
      post_office_count: l.postOfficeCount,
      updated_at: new Date().toISOString(),
    }));
    const { error } = await supabaseAdmin.from('pincode_locations').upsert(batch, { onConflict: 'pincode' });
    if (error) throw new Error(`Upsert failed after ${done}/${locations.length}: ${error.message}`);
    done += batch.length;
    console.log(`  ${done}/${locations.length}`);
  }
  console.log(`Done. ${done} PIN codes in public.pincode_locations.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
