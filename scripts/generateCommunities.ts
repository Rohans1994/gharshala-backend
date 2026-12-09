/**
 * Proposes neighbourhood circles from where families are (command-line version of the admin
 * console's "Suggest circles" button; both use src/modules/communities/communities.service.ts).
 *
 *   npm run communities:generate -- [--radius 10] [--min-families 3] [--dry-run] [--created-by <label>]
 *
 * Families = registered parents (users.pincode) + launch waitlist sign-ups (launch_waitlist.pincode),
 * one per email. Repeatedly centres a circle on the PIN code that covers the most families not yet in
 * a circle (within --radius km) until the remaining groups are smaller than --min-families. Areas
 * already inside a proposed/active circle are skipped, so re-running only adds new circles.
 * New circles are saved as 'proposed' with every PIN code in their radius; an admin activates them.
 *
 * `--created-by` labels new circles (default "generator"), e.g. `--created-by sample-data` so
 * circles made from sample data can be removed with `npm run sample:circles -- --remove`.
 */
import { generateCircles, planNewCircles } from '../src/modules/communities/communities.service';

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  const v = i >= 0 ? Number(process.argv[i + 1]) : NaN;
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

async function main() {
  const radiusKm = arg('radius', 10);
  const minFamilies = Math.round(arg('min-families', 3));
  const dryRun = process.argv.includes('--dry-run');
  const createdByIdx = process.argv.indexOf('--created-by');
  const createdBy =
    createdByIdx >= 0 && process.argv[createdByIdx + 1]
      ? String(process.argv[createdByIdx + 1]).replace(/[^a-zA-Z0-9:_-]/g, '').slice(0, 60) || 'generator'
      : 'generator';
  console.log(`Planning circles: radius ${radiusKm} km, at least ${minFamilies} families${dryRun ? ' (dry run)' : ''}`);

  const plan = dryRun
    ? { ...(await planNewCircles({ radiusKm, minFamilies })), created: [] as { name: string; coveredPincodes: number }[] }
    : await generateCircles({ radiusKm, minFamilies, createdBy });

  console.log(`Families: ${plan.totalFamilies}.`);
  console.log(`\nNew circles: ${plan.circles.length}`);
  for (const c of plan.circles) {
    console.log(
      `  ${c.name.padEnd(32)} ${c.centerPincode}  ${String(c.families).padStart(3)} families  ` +
        `PINs: ${c.demandPincodes.map((p) => `${p.pincode}(${p.families}, ${p.distanceKm} km)`).join(' ')}`
    );
  }
  if (plan.alreadyCovered.length) console.log(`Already in a circle: ${plan.alreadyCovered.length} PIN codes`);
  if (plan.waiting.length) {
    console.log(`Waiting for more families nearby: ${plan.waiting.map((w) => `${w.pincode}(${w.families})`).join(' ')}`);
  }
  if (plan.missingCoordinates.length) {
    console.log(`No coordinates (load or fix pincode_locations): ${plan.missingCoordinates.join(' ')}`);
  }
  for (const c of plan.created) console.log(`Saved ${c.name} (proposed) covering ${c.coveredPincodes} PIN codes.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
