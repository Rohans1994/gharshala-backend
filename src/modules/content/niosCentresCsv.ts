/**
 * Parser for the bundled NIOS centres seed CSV (`seed/nios_centres_all_india_95196fb8.csv`).
 *
 * Shared by the public `GET /content/nios-centres` fallback (when `public.nios_centres` is empty)
 * and by `scripts/seedNiosCentres.ts`.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NiosCentreDto } from './content.mappers';

export const NIOS_CENTRES_SEED_FILE = 'nios_centres_all_india_95196fb8.csv';

/**
 * Resolves the seed CSV path. Works from `src/` (tsx), `scripts/` and the esbuild bundle in
 * `dist/`, as long as the process runs from the package root or the `seed/` folder ships next to it.
 */
export function resolveNiosCentresSeedPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), 'seed', NIOS_CENTRES_SEED_FILE),
    path.resolve(here, '../../../seed', NIOS_CENTRES_SEED_FILE), // src/modules/content
    path.resolve(here, '../seed', NIOS_CENTRES_SEED_FILE), // dist/
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) {
    throw new Error(`NIOS centres seed CSV not found (looked in: ${candidates.join(', ')})`);
  }
  return found;
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      result.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

function parseBool(val: string | undefined): boolean {
  if (!val) return false;
  const normalized = val.trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
}

function parseIntOrNull(val: string | undefined): number | null {
  if (!val || !val.trim()) return null;
  const parsed = Number.parseInt(val.trim(), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

const col = (cols: string[], index: number, fallback = '') => (cols[index] || fallback).trim();

/** Parses CSV text into centre records, de-duplicated by `centre_code` (first row wins). */
export function parseNiosCentresCsv(rawText: string): NiosCentreDto[] {
  const lines = rawText.split(/\r?\n/);
  const records: NiosCentreDto[] = [];
  const seenCodes = new Set<string>();

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = parseCsvLine(line);
    if (cols.length < 10) continue;

    const centreCode = col(cols, 1);
    if (!centreCode || seenCodes.has(centreCode)) continue;
    seenCodes.add(centreCode);

    records.push({
      centre_kind: col(cols, 0, 'study_centre'),
      centre_code: centreCode,
      name: col(cols, 2),
      state: col(cols, 3),
      district: col(cols, 4),
      regional_centre: col(cols, 5),
      geo_block: col(cols, 6),
      pincode: col(cols, 7),
      udise_code: col(cols, 8),
      project_type: col(cols, 9),
      project_type_meaning: col(cols, 10),
      access: col(cols, 11, 'open'),
      centre_gender: col(cols, 12),
      offers_secondary: parseBool(cols[13]),
      offers_senior_secondary: parseBool(cols[14]),
      offers_obe_a: parseBool(cols[15]),
      offers_obe_b: parseBool(cols[16]),
      offers_obe_c: parseBool(cols[17]),
      with_science: parseBool(cols[18]),
      medium_of_instruction: col(cols, 19),
      seat_capacity: parseIntOrNull(cols[20]),
      accreditation_year: parseIntOrNull(cols[21]),
      renewal_status: col(cols, 22),
    });
  }

  return records;
}

export async function loadNiosCentresFromSeedCsv(): Promise<NiosCentreDto[]> {
  const raw = await readFile(resolveNiosCentresSeedPath(), 'utf8');
  return parseNiosCentresCsv(raw);
}
