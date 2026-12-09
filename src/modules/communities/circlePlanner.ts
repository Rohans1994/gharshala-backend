/**
 * Community circles: PIN code coordinates and circle planning (pure functions, no I/O).
 *
 * - `parsePincodeDirectoryCsv` turns the India Post "All India Pincode Directory" CSV
 *   (data.gov.in; one row per post office with latitude/longitude) into one centroid per PIN.
 * - `planCircles` groups families (registered parents + waitlist sign-ups) into circles of a
 *   fixed radius (default 10 km): it repeatedly centres a circle on the PIN code that covers the
 *   most families not yet in a circle, until every remaining group is below `minFamilies`.
 *
 * Distances here use the haversine formula (same spherical model as Postgres `earthdistance`).
 */

export interface PincodeLocation {
  pincode: string;
  officeName: string | null;
  district: string | null;
  state: string | null;
  latitude: number;
  longitude: number;
  postOfficeCount: number;
}

export interface PincodeDemand {
  pincode: string;
  families: number;
}

export interface ExistingCircle {
  latitude: number;
  longitude: number;
  radiusKm: number;
}

export interface PlannedCircle {
  centerPincode: string;
  name: string;
  slug: string;
  latitude: number;
  longitude: number;
  district: string | null;
  state: string | null;
  radiusKm: number;
  /** Families (in the demand data) within the radius when the circle was planned. */
  families: number;
  /** Demand PIN codes this circle covers, nearest first. */
  demandPincodes: { pincode: string; families: number; distanceKm: number }[];
}

export interface CirclePlan {
  circles: PlannedCircle[];
  /** PIN codes with families that are not in any circle yet (not enough families nearby). */
  waiting: { pincode: string; families: number }[];
  /** Demand PIN codes with no known coordinates (missing from pincode_locations). */
  missingCoordinates: string[];
  /** Demand PIN codes already inside an existing (proposed or active) circle. */
  alreadyCovered: string[];
}

const INDIA_BOUNDS = { minLat: 6, maxLat: 37.6, minLng: 68, maxLng: 97.5 };
const EARTH_RADIUS_KM = 6371.0088;

// ---------------------------------------------------------------------------------------------
// CSV → PIN code centroids
// ---------------------------------------------------------------------------------------------

/** Minimal RFC 4180 CSV parser (quoted fields, escaped quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

/** "Andheri West S.O" -> "Andheri West"; "MUMBAI G.P.O." -> "Mumbai GPO". */
export function cleanOfficeName(raw: string | null | undefined): string | null {
  const name = String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    // "Kidwai Nagar S.O (Mumbai)": drop a trailing "(City)" first, then the office suffix.
    .replace(/\s*\([^)]*\)\s*$/, '')
    .replace(/\s*\b(?:S\.?\s?O|B\.?\s?O|H\.?\s?O|Sub Office|Branch Office|Head Office)\.?\s*$/i, '')
    .replace(/\bG\.?\s?P\.?\s?O\.?$/i, 'GPO')
    .trim();
  if (!name) return null;
  const isAllCaps = name === name.toUpperCase();
  return isAllCaps
    ? name.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/\bGpo\b/, 'GPO')
    : name;
}

const toTitle = (raw: string | undefined) => {
  const v = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!v) return null;
  return v === v.toUpperCase() ? v.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase()) : v;
};

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/**
 * Parses the India Post directory CSV (columns include officename, pincode, officetype, delivery,
 * district, statename, latitude, longitude; header names are matched case-insensitively) into one
 * centroid per PIN code: the median position of its post offices with valid coordinates inside
 * India. Delivery offices are preferred when a PIN has any. The office name shown for the PIN is a
 * head/sub office when available (branch offices are usually villages).
 */
export function parsePincodeDirectoryCsv(csvText: string): { locations: PincodeLocation[]; skippedRows: number } {
  const [header, ...rows] = parseCsv(csvText);
  if (!header) return { locations: [], skippedRows: 0 };
  const col = (...names: string[]) => header.findIndex((h) => names.includes(h.trim().toLowerCase().replace(/[\s_]/g, '')));
  const idx = {
    office: col('officename', 'office'),
    pincode: col('pincode', 'pin'),
    officeType: col('officetype'),
    delivery: col('delivery', 'deliverystatus'),
    district: col('district', 'districtname'),
    state: col('statename', 'state'),
    lat: col('latitude', 'lat'),
    lng: col('longitude', 'long', 'lng'),
  };
  if (idx.pincode < 0 || idx.lat < 0 || idx.lng < 0) {
    throw new Error('CSV must have pincode, latitude and longitude columns.');
  }

  type Office = { name: string; type: string; delivery: boolean; district?: string; state?: string; lat: number; lng: number };
  const byPin = new Map<string, Office[]>();
  let skippedRows = 0;
  for (const r of rows) {
    const pincode = String(r[idx.pincode] || '').replace(/\D/g, '');
    const lat = Number.parseFloat(String(r[idx.lat] || ''));
    const lng = Number.parseFloat(String(r[idx.lng] || ''));
    const valid =
      /^[1-9][0-9]{5}$/.test(pincode) &&
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= INDIA_BOUNDS.minLat &&
      lat <= INDIA_BOUNDS.maxLat &&
      lng >= INDIA_BOUNDS.minLng &&
      lng <= INDIA_BOUNDS.maxLng;
    if (!valid) {
      skippedRows++;
      continue;
    }
    const list = byPin.get(pincode) ?? [];
    list.push({
      name: idx.office >= 0 ? String(r[idx.office] || '') : '',
      type: idx.officeType >= 0 ? String(r[idx.officeType] || '').toUpperCase() : '',
      delivery: idx.delivery >= 0 ? /^delivery$/i.test(String(r[idx.delivery] || '').trim()) : true,
      district: idx.district >= 0 ? r[idx.district] : undefined,
      state: idx.state >= 0 ? r[idx.state] : undefined,
      lat,
      lng,
    });
    byPin.set(pincode, list);
  }

  const officeRank = (o: Office) => (/^(HO|H\.O)/.test(o.type) ? 0 : /^(SO|S\.O)/.test(o.type) ? 1 : 2);
  const locations: PincodeLocation[] = [];
  for (const [pincode, offices] of byPin) {
    const delivering = offices.filter((o) => o.delivery);
    const basis = delivering.length > 0 ? delivering : offices;
    const named = [...offices].sort((a, b) => officeRank(a) - officeRank(b) || a.name.localeCompare(b.name))[0];
    locations.push({
      pincode,
      officeName: cleanOfficeName(named?.name),
      district: toTitle(named?.district),
      state: toTitle(named?.state),
      latitude: Number(median(basis.map((o) => o.lat)).toFixed(6)),
      longitude: Number(median(basis.map((o) => o.lng)).toFixed(6)),
      postOfficeCount: offices.length,
    });
  }
  locations.sort((a, b) => a.pincode.localeCompare(b.pincode));
  return { locations, skippedRows };
}

// ---------------------------------------------------------------------------------------------
// Distance & circle planning
// ---------------------------------------------------------------------------------------------

export function haversineKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{Letter}\p{Number}]+/gu, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
}

/** "Andheri West Circle"; falls back to the district, then the PIN code. */
export function circleName(location: Pick<PincodeLocation, 'pincode' | 'officeName' | 'district'>): string {
  const base = location.officeName || location.district || `PIN ${location.pincode}`;
  return `${base} Circle`;
}

export function planCircles(params: {
  demand: PincodeDemand[];
  locations: Map<string, PincodeLocation>;
  existingCircles?: ExistingCircle[];
  radiusKm?: number;
  minFamilies?: number;
  takenSlugs?: Set<string>;
}): CirclePlan {
  const radiusKm = params.radiusKm ?? 10;
  const minFamilies = Math.max(1, params.minFamilies ?? 3);
  const existing = params.existingCircles ?? [];
  const takenSlugs = new Set(params.takenSlugs ?? []);

  // Merge duplicate PIN rows.
  const familiesByPin = new Map<string, number>();
  for (const d of params.demand) {
    if (d.families > 0) familiesByPin.set(d.pincode, (familiesByPin.get(d.pincode) ?? 0) + d.families);
  }

  const missingCoordinates: string[] = [];
  const alreadyCovered: string[] = [];
  type Point = { pincode: string; families: number; loc: PincodeLocation };
  let open: Point[] = [];
  for (const [pincode, families] of [...familiesByPin].sort(([a], [b]) => a.localeCompare(b))) {
    const loc = params.locations.get(pincode);
    if (!loc) {
      missingCoordinates.push(pincode);
      continue;
    }
    if (existing.some((c) => haversineKm(loc, c) <= c.radiusKm)) {
      alreadyCovered.push(pincode);
      continue;
    }
    open.push({ pincode, families, loc });
  }

  const circles: PlannedCircle[] = [];
  while (open.length > 0) {
    // Candidate centres are the open demand PIN codes themselves.
    let best: { centre: Point; members: { p: Point; d: number }[]; families: number } | null = null;
    for (const centre of open) {
      const members = open
        .map((p) => ({ p, d: haversineKm(centre.loc, p.loc) }))
        .filter((m) => m.d <= radiusKm);
      const families = members.reduce((n, m) => n + m.p.families, 0);
      // Most families wins; ties: the more compact circle, then the lower PIN (deterministic).
      const spread = members.reduce((n, m) => n + m.d * m.p.families, 0);
      const bestSpread = best ? best.members.reduce((n, m) => n + m.d * m.p.families, 0) : 0;
      if (
        !best ||
        families > best.families ||
        (families === best.families && spread < bestSpread - 1e-9) ||
        (families === best.families && Math.abs(spread - bestSpread) <= 1e-9 && centre.pincode < best.centre.pincode)
      ) {
        best = { centre, members, families };
      }
    }
    if (!best || best.families < minFamilies) break;

    const name = circleName(best.centre.loc);
    let slug = slugify(`${name.replace(/ Circle$/, '')}-${best.centre.pincode}`) || `circle-${best.centre.pincode}`;
    for (let n = 2; takenSlugs.has(slug); n++) slug = `${slugify(name)}-${best.centre.pincode}-${n}`;
    takenSlugs.add(slug);

    circles.push({
      centerPincode: best.centre.pincode,
      name,
      slug,
      latitude: best.centre.loc.latitude,
      longitude: best.centre.loc.longitude,
      district: best.centre.loc.district,
      state: best.centre.loc.state,
      radiusKm,
      families: best.families,
      demandPincodes: best.members
        .sort((a, b) => a.d - b.d || a.p.pincode.localeCompare(b.p.pincode))
        .map((m) => ({ pincode: m.p.pincode, families: m.p.families, distanceKm: Number(m.d.toFixed(2)) })),
    });
    const covered = new Set(best.members.map((m) => m.p.pincode));
    open = open.filter((p) => !covered.has(p.pincode));
  }

  return {
    circles,
    waiting: open
      .map((p) => ({ pincode: p.pincode, families: p.families }))
      .sort((a, b) => b.families - a.families || a.pincode.localeCompare(b.pincode)),
    missingCoordinates,
    alreadyCovered,
  };
}

// ---------------------------------------------------------------------------------------------
// Circle statistics
// ---------------------------------------------------------------------------------------------

export const CIRCLE_STAGES = ['LEVEL_A', 'LEVEL_B', 'LEVEL_C', 'SECONDARY_10', 'NOT_SURE'] as const;
export type CircleStage = (typeof CIRCLE_STAGES)[number];

/** One family (registered parent or waitlist sign-up) with a location and its children's NIOS stages. */
export interface FamilyPoint {
  pincode: string;
  latitude: number;
  longitude: number;
  stages: CircleStage[];
}

export interface CircleStats {
  families: number;
  /** Children per NIOS stage among those families (families with no stage are not counted). */
  stageCounts: Record<CircleStage, number>;
}

/** Families within a circle's radius, and their children's NIOS stages. */
export function summariseCircle(
  circle: { latitude: number; longitude: number; radiusKm: number },
  families: FamilyPoint[]
): CircleStats {
  const stageCounts = Object.fromEntries(CIRCLE_STAGES.map((s) => [s, 0])) as Record<CircleStage, number>;
  let count = 0;
  for (const f of families) {
    if (haversineKm(circle, f) > circle.radiusKm) continue;
    count++;
    for (const s of f.stages) stageCounts[s]++;
  }
  return { families: count, stageCounts };
}
