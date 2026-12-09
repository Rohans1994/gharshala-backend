/**
 * Neighbourhood circles: planning new circles from where families are, admin management and the
 * parent "circles near you" list. Data lives in `communities`, `community_pincodes` and
 * `pincode_locations` (migration 20261208000030); distance queries use Postgres `earthdistance`.
 *
 * Families = registered parents (users.pincode) + launch waitlist sign-ups (launch_waitlist.pincode),
 * one per email (a registered parent's profile PIN wins over their waitlist PIN).
 *
 * Membership (`community_members`, migration 20261209000032): verified parents join active circles
 * that cover their PIN code; the rules live in ./membershipRules.ts.
 */
import { logger } from '../../lib/logger';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import {
  CIRCLE_STAGES,
  haversineKm,
  planCircles,
  summariseCircle,
  type CirclePlan,
  type CircleStage,
  type FamilyPoint,
  type PincodeLocation,
} from './circlePlanner';
import type { MemberActionBody, UpdateCircleBody } from './communities.schemas';
import {
  asMembershipStatus,
  decideJoin,
  decideMemberAction,
  joinBlockedReason,
  type JoinBlockedReason,
  type MembershipRole,
  type MembershipStatus,
} from './membershipRules';
import { notify, notifyNewCircleNearby } from './notifications.service';

type Row = Record<string, unknown>;

export type CircleStatus = 'proposed' | 'active' | 'paused' | 'archived';

export interface AdminCircleDto {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  status: CircleStatus;
  joinPolicy: 'open_nearby' | 'request';
  centerPincode: string;
  district: string | null;
  state: string | null;
  radiusKm: number;
  /** Families within the radius right now. */
  families: number;
  familiesAtCreation: number;
  stageCounts: Record<CircleStage, number>;
  coveredPincodeCount: number;
  /** Nearest localities (post office names) the circle covers. */
  localities: string[];
  /** Joined members (status 'active'). */
  memberCount: number;
  /** Join requests waiting for an admin (status 'pending'). */
  pendingRequests: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ParentCircleDto {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  centerPincode: string;
  district: string | null;
  radiusKm: number;
  /** Distance from the parent's PIN code to the circle centre. */
  distanceKm: number;
  families: number;
  stageCounts: Record<CircleStage, number>;
  localities: string[];
  joinPolicy: 'open_nearby' | 'request';
  /** Joined members (status 'active'). */
  memberCount: number;
  /** This parent's membership, if any ('left' / 'rejected' are reported so the UI can say so). */
  membership: { status: MembershipStatus; role: MembershipRole } | null;
  /** False for a circle the parent belongs to whose area no longer covers their PIN code. */
  withinArea: boolean;
  /** Why the parent cannot join right now (null = can join, or already in). */
  joinBlockedReason: JoinBlockedReason;
}

export interface ParentCirclesDto {
  pincode: string | null;
  /** False when the parent's PIN code has no known coordinates. */
  pincodeLocated: boolean;
  verificationStatus: string;
  /** False until migration 20261209000032 (community_members) is applied. */
  joiningAvailable: boolean;
  circles: ParentCircleDto[];
}

export interface CircleMemberDto {
  id: string;
  parentId: string;
  name: string;
  email: string | null;
  phone: string | null;
  pincode: string | null;
  neighbourhood: string | null;
  verificationStatus: string;
  status: MembershipStatus;
  role: MembershipRole;
  requestedAt: string;
  joinedAt: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
}

const isMissingTable = (error: { code?: string } | null | undefined) =>
  error?.code === '42P01' || error?.code === 'PGRST205' || error?.code === '42883' || error?.code === 'PGRST202';

function unavailable(error: unknown): never {
  logger.error({ err: error }, 'communities: tables missing; apply migration 20261208000030');
  throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Neighbourhood circles are not set up yet. Please try again later.');
}

async function fetchAll(table: string, columns: string, apply?: (q: any) => any): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += 1000) {
    let q = supabaseAdmin.from(table).select(columns).range(from, from + 999);
    if (apply) q = apply(q);
    const { data, error } = await q;
    if (error) {
      if (isMissingTable(error)) {
        if (table === 'communities' || table === 'community_pincodes' || table === 'pincode_locations') unavailable(error);
        return out; // e.g. launch_waitlist not created yet: no waitlist families
      }
      throw ApiError.fromSupabase(error, `Could not load ${table}.`);
    }
    out.push(...((data ?? []) as unknown as Row[]));
    if (!data || data.length < 1000) return out;
  }
}

const asStage = (v: unknown): CircleStage | null =>
  (CIRCLE_STAGES as readonly string[]).includes(String(v)) ? (String(v) as CircleStage) : null;

const cleanPin = (v: unknown) => {
  const pin = String(v ?? '').replace(/\D/g, '');
  return /^[1-9][0-9]{5}$/.test(pin) ? pin : null;
};

// ---------------------------------------------------------------------------------------------
// Families and coordinates
// ---------------------------------------------------------------------------------------------

interface FamilyRecord {
  pincode: string;
  stages: Set<CircleStage>;
}

/** One family per email, with a PIN code and the NIOS stages of its children. */
export async function loadFamilies(): Promise<FamilyRecord[]> {
  const byEmail = new Map<string, FamilyRecord>();

  const waitlist = await fetchAll('launch_waitlist', 'email, pincode, child_stage', (q) => q.not('pincode', 'is', null));
  for (const w of waitlist) {
    const pin = cleanPin(w.pincode);
    if (!pin) continue;
    const stage = asStage(w.child_stage);
    byEmail.set(String(w.email).toLowerCase(), { pincode: pin, stages: new Set(stage ? [stage] : []) });
  }

  const parents = await fetchAll('users', 'id, email, pincode, is_blocked, deleted_at', (q) =>
    q.not('pincode', 'is', null).is('deleted_at', null)
  );
  const stagesByParent = new Map<string, Set<CircleStage>>();
  const timetables = await fetchAll('timetable', 'parent_id, obe_stage_code');
  for (const t of timetables) {
    const stage = asStage(t.obe_stage_code);
    if (!stage) continue;
    const set = stagesByParent.get(String(t.parent_id)) ?? new Set<CircleStage>();
    set.add(stage);
    stagesByParent.set(String(t.parent_id), set);
  }
  for (const p of parents) {
    if (p.is_blocked) continue;
    const pin = cleanPin(p.pincode);
    if (!pin) continue;
    const email = String(p.email).toLowerCase();
    const stages = stagesByParent.get(String(p.id)) ?? byEmail.get(email)?.stages ?? new Set<CircleStage>();
    byEmail.set(email, { pincode: pin, stages });
  }
  return [...byEmail.values()];
}

async function loadLocations(pincodes: string[]): Promise<Map<string, PincodeLocation>> {
  const locations = new Map<string, PincodeLocation>();
  const unique = [...new Set(pincodes)];
  for (let i = 0; i < unique.length; i += 500) {
    const { data, error } = await supabaseAdmin
      .from('pincode_locations')
      .select('pincode, office_name, district, state, latitude, longitude, post_office_count')
      .in('pincode', unique.slice(i, i + 500));
    if (error) {
      if (isMissingTable(error)) unavailable(error);
      throw ApiError.fromSupabase(error, 'Could not load PIN code locations.');
    }
    for (const r of (data ?? []) as Row[]) {
      locations.set(String(r.pincode), {
        pincode: String(r.pincode),
        officeName: (r.office_name as string) ?? null,
        district: (r.district as string) ?? null,
        state: (r.state as string) ?? null,
        latitude: Number(r.latitude),
        longitude: Number(r.longitude),
        postOfficeCount: Number(r.post_office_count ?? 1),
      });
    }
  }
  return locations;
}

async function loadFamilyPoints(): Promise<{ families: FamilyRecord[]; points: FamilyPoint[]; locations: Map<string, PincodeLocation> }> {
  const families = await loadFamilies();
  const locations = await loadLocations(families.map((f) => f.pincode));
  const points: FamilyPoint[] = [];
  for (const f of families) {
    const loc = locations.get(f.pincode);
    if (loc) points.push({ pincode: f.pincode, latitude: loc.latitude, longitude: loc.longitude, stages: [...f.stages] });
  }
  return { families, points, locations };
}

/** Nearest distinct locality names covered by each circle. */
async function loadLocalities(circleIds: string[], limit = 8): Promise<Map<string, { names: string[]; count: number }>> {
  const result = new Map<string, { names: string[]; count: number }>();
  if (circleIds.length === 0) return result;
  const rows = await fetchAll('community_pincodes', 'community_id, pincode, distance_km', (q) =>
    q.in('community_id', circleIds).order('distance_km', { ascending: true })
  );
  const names = await loadLocations(rows.map((r) => String(r.pincode)));
  for (const r of rows) {
    const id = String(r.community_id);
    const entry = result.get(id) ?? { names: [], count: 0 };
    entry.count++;
    const name = names.get(String(r.pincode))?.officeName;
    if (name && entry.names.length < limit && !entry.names.includes(name)) entry.names.push(name);
    result.set(id, entry);
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// Planning / generating circles
// ---------------------------------------------------------------------------------------------

export async function planNewCircles(params: { radiusKm: number; minFamilies: number }): Promise<CirclePlan & { totalFamilies: number }> {
  const { families, locations } = await loadFamilyPoints();
  const existing = await fetchAll('communities', 'slug, latitude, longitude, radius_km, status');
  const familiesByPin = new Map<string, number>();
  for (const f of families) familiesByPin.set(f.pincode, (familiesByPin.get(f.pincode) ?? 0) + 1);

  const plan = planCircles({
    demand: [...familiesByPin].map(([pincode, count]) => ({ pincode, families: count })),
    locations,
    existingCircles: existing
      .filter((c) => c.status === 'proposed' || c.status === 'active')
      .map((c) => ({ latitude: Number(c.latitude), longitude: Number(c.longitude), radiusKm: Number(c.radius_km) })),
    radiusKm: params.radiusKm,
    minFamilies: params.minFamilies,
    takenSlugs: new Set(existing.map((c) => String(c.slug))),
  });
  return { ...plan, totalFamilies: families.length };
}

async function replaceCoverage(communityId: string, centerPincode: string, radiusKm: number): Promise<number> {
  const { data: covered, error } = await supabaseAdmin.rpc('pincodes_within_radius', {
    p_pincode: centerPincode,
    p_radius_km: radiusKm,
  });
  if (error) {
    if (isMissingTable(error)) unavailable(error);
    throw ApiError.fromSupabase(error, 'Could not work out the PIN codes this circle covers.');
  }
  const { error: delErr } = await supabaseAdmin.from('community_pincodes').delete().eq('community_id', communityId);
  if (delErr) throw ApiError.fromSupabase(delErr, 'Could not update circle coverage.');
  const rows = ((covered ?? []) as Row[]).map((p) => ({
    community_id: communityId,
    pincode: String(p.pincode),
    distance_km: Number(p.distance_km),
  }));
  for (let i = 0; i < rows.length; i += 1000) {
    const { error: insErr } = await supabaseAdmin.from('community_pincodes').insert(rows.slice(i, i + 1000));
    if (insErr) throw ApiError.fromSupabase(insErr, 'Could not save circle coverage.');
  }
  return rows.length;
}

/** Plans circles and saves the new ones as 'proposed' (with their PIN code coverage). */
export async function generateCircles(params: { radiusKm: number; minFamilies: number; createdBy: string }) {
  const plan = await planNewCircles(params);
  const created: { id: string; name: string; families: number; coveredPincodes: number }[] = [];
  for (const c of plan.circles) {
    const { data, error } = await supabaseAdmin
      .from('communities')
      .insert({
        slug: c.slug,
        name: c.name,
        center_pincode: c.centerPincode,
        latitude: c.latitude,
        longitude: c.longitude,
        radius_km: c.radiusKm,
        district: c.district,
        state: c.state,
        status: 'proposed',
        families_at_creation: c.families,
        created_by: params.createdBy,
      })
      .select('id')
      .single();
    if (error || !data) throw ApiError.fromSupabase(error, `Could not save ${c.name}.`);
    const coveredPincodes = await replaceCoverage(String(data.id), c.centerPincode, c.radiusKm);
    created.push({ id: String(data.id), name: c.name, families: c.families, coveredPincodes });
  }
  return { ...plan, created };
}

// ---------------------------------------------------------------------------------------------
// Admin: list & update
// ---------------------------------------------------------------------------------------------

function mapStatus(v: unknown): CircleStatus {
  const s = String(v);
  return s === 'active' || s === 'paused' || s === 'archived' ? s : 'proposed';
}

export async function listCirclesForAdmin(): Promise<AdminCircleDto[]> {
  const circles = await fetchAll('communities', '*', (q) => q.order('created_at', { ascending: false }));
  const { points } = await loadFamilyPoints();
  const localities = await loadLocalities(circles.map((c) => String(c.id)));
  const counts = (await memberCounts(circles.map((c) => String(c.id)))) ?? new Map<string, { active: number; pending: number }>();
  return circles.map((c) => {
    const radiusKm = Number(c.radius_km);
    const stats = summariseCircle({ latitude: Number(c.latitude), longitude: Number(c.longitude), radiusKm }, points);
    const loc = localities.get(String(c.id));
    return {
      id: String(c.id),
      slug: String(c.slug),
      name: String(c.name),
      description: c.description ? String(c.description) : null,
      status: mapStatus(c.status),
      joinPolicy: c.join_policy === 'request' ? 'request' : 'open_nearby',
      centerPincode: String(c.center_pincode),
      district: c.district ? String(c.district) : null,
      state: c.state ? String(c.state) : null,
      radiusKm,
      families: stats.families,
      familiesAtCreation: Number(c.families_at_creation ?? 0),
      stageCounts: stats.stageCounts,
      coveredPincodeCount: loc?.count ?? 0,
      localities: loc?.names ?? [],
      memberCount: counts.get(String(c.id))?.active ?? 0,
      pendingRequests: counts.get(String(c.id))?.pending ?? 0,
      createdBy: String(c.created_by ?? 'generator'),
      createdAt: String(c.created_at ?? ''),
      updatedAt: String(c.updated_at ?? ''),
    };
  });
}

export async function updateCircle(circleId: string, body: UpdateCircleBody) {
  const { data: existing, error: loadErr } = await supabaseAdmin
    .from('communities')
    .select('id, name, status, center_pincode, radius_km')
    .eq('id', circleId)
    .maybeSingle();
  if (loadErr) {
    if (isMissingTable(loadErr)) unavailable(loadErr);
    throw ApiError.fromSupabase(loadErr, 'Could not load the circle.');
  }
  if (!existing) throw ApiError.notFound('Circle not found.');

  const patch: Row = { updated_at: new Date().toISOString() };
  if (body.name !== undefined) patch.name = body.name;
  if (body.description !== undefined) patch.description = body.description;
  if (body.status !== undefined) patch.status = body.status;
  if (body.joinPolicy !== undefined) patch.join_policy = body.joinPolicy;
  if (body.radiusKm !== undefined) patch.radius_km = body.radiusKm;

  const { error } = await supabaseAdmin.from('communities').update(patch).eq('id', circleId);
  if (error) throw ApiError.fromSupabase(error, 'Could not update the circle.');

  if (body.radiusKm !== undefined && Number(existing.radius_km) !== body.radiusKm) {
    await replaceCoverage(circleId, String(existing.center_pincode), body.radiusKm);
  }
  // Activated: tell registered parents nearby (once per circle and parent).
  if (body.status === 'active' && existing.status !== 'active') {
    void notifyNewCircleNearby({ circleId, circleName: String(body.name ?? existing.name) });
  }
  const circles = await listCirclesForAdmin();
  const updated = circles.find((c) => c.id === circleId);
  if (!updated) throw ApiError.notFound('Circle not found.');
  return updated;
}

// ---------------------------------------------------------------------------------------------
// Membership storage (community_members). Missing table => joining not available yet.
// ---------------------------------------------------------------------------------------------

let warnedMembersMissing = false;

/** Rows from community_members, or null while the table does not exist (migration pending). */
async function fetchMembers(columns: string, apply: (q: any) => any): Promise<Row[] | null> {
  const out: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await apply(supabaseAdmin.from('community_members').select(columns)).range(from, from + 999);
    if (error) {
      if (isMissingTable(error)) {
        if (!warnedMembersMissing) {
          warnedMembersMissing = true;
          logger.warn('communities: community_members table missing; apply migration 20261209000032');
        }
        return null;
      }
      throw ApiError.fromSupabase(error, 'Could not load circle members.');
    }
    out.push(...((data ?? []) as unknown as Row[]));
    if (!data || data.length < 1000) return out;
  }
}

function membersUnavailable(): never {
  throw ApiError.serviceUnavailable('Joining circles is being set up. Please try again a little later.');
}

/** Active member and pending request counts per circle (null when the table is missing). */
async function memberCounts(circleIds: string[]): Promise<Map<string, { active: number; pending: number }> | null> {
  const counts = new Map<string, { active: number; pending: number }>();
  if (circleIds.length === 0) return counts;
  const rows = await fetchMembers('community_id, status', (q) =>
    q.in('community_id', circleIds).in('status', ['active', 'pending'])
  );
  if (rows === null) return null;
  for (const r of rows) {
    const id = String(r.community_id);
    const entry = counts.get(id) ?? { active: 0, pending: 0 };
    if (r.status === 'active') entry.active++;
    else entry.pending++;
    counts.set(id, entry);
  }
  return counts;
}

const asRole = (v: unknown): MembershipRole => (v === 'host' ? 'host' : 'member');

// ---------------------------------------------------------------------------------------------
// Parents: circles near me, join, leave
// ---------------------------------------------------------------------------------------------

interface ParentProfile {
  pincode: string | null;
  verificationStatus: string;
  isBlocked: boolean;
}

async function loadParentProfile(parentId: string): Promise<ParentProfile> {
  const { data: user, error } = await supabaseAdmin
    .from('users')
    .select('pincode, verification_status, is_blocked, deleted_at')
    .eq('id', parentId)
    .maybeSingle();
  if (error) throw ApiError.fromSupabase(error, 'Could not load your profile.');
  if (!user || (user as Row).deleted_at) throw ApiError.notFound('Your account could not be found.');
  return {
    pincode: cleanPin((user as Row).pincode),
    verificationStatus: String((user as Row).verification_status ?? 'unverified'),
    isBlocked: Boolean((user as Row).is_blocked),
  };
}

/** Active circles whose radius covers the PIN code, nearest first (communities_near_pincode). */
async function circlesCoveringPincode(pincode: string): Promise<Row[]> {
  const { data, error } = await supabaseAdmin.rpc('communities_near_pincode', {
    p_pincode: pincode,
    p_include_proposed: false,
  });
  if (error) {
    if (isMissingTable(error)) unavailable(error);
    throw ApiError.fromSupabase(error, 'Could not find circles near you.');
  }
  return (data ?? []) as Row[];
}

export async function circlesForParent(parentId: string): Promise<ParentCirclesDto> {
  const profile = await loadParentProfile(parentId);
  const { pincode, verificationStatus } = profile;

  const membershipRows = await fetchMembers('community_id, status, role', (q) => q.eq('parent_id', parentId));
  const joiningAvailable = membershipRows !== null;
  const membershipByCircle = new Map<string, { status: MembershipStatus; role: MembershipRole }>();
  for (const m of membershipRows ?? []) {
    const status = asMembershipStatus(m.status);
    if (status) membershipByCircle.set(String(m.community_id), { status, role: asRole(m.role) });
  }

  const base = { pincode, verificationStatus, joiningAvailable };
  const located = pincode ? await loadLocations([pincode]) : new Map<string, PincodeLocation>();
  const home = pincode ? located.get(pincode) : undefined;
  const nearRows = pincode && home ? await circlesCoveringPincode(pincode) : [];
  const nearIds = new Set(nearRows.map((r) => String(r.id)));

  // Circles the parent already belongs to (or asked to join) that no longer cover their PIN code
  // (they moved, or the radius changed): still shown so they can see and leave them.
  const joinedElsewhere = [...membershipByCircle]
    .filter(([id, m]) => !nearIds.has(id) && (m.status === 'active' || m.status === 'pending'))
    .map(([id]) => id);

  const ids = [...nearIds, ...joinedElsewhere];
  if (ids.length === 0) return { ...base, pincodeLocated: Boolean(home), circles: [] };

  const details = await fetchAll(
    'communities',
    'id, slug, name, description, status, center_pincode, district, latitude, longitude, radius_km, join_policy',
    (q) => q.in('id', ids)
  );
  const detailById = new Map(details.map((d) => [String(d.id), d]));
  const { points } = await loadFamilyPoints();
  const localities = await loadLocalities(ids, 6);
  const counts = (await memberCounts(ids)) ?? new Map<string, { active: number; pending: number }>();

  const toDto = (id: string, distanceKm: number, withinArea: boolean): ParentCircleDto | null => {
    const d = detailById.get(id);
    if (!d) return null;
    const radiusKm = Number(d.radius_km);
    const stats = summariseCircle({ latitude: Number(d.latitude), longitude: Number(d.longitude), radiusKm }, points);
    const membership = membershipByCircle.get(id) ?? null;
    return {
      id,
      slug: String(d.slug),
      name: String(d.name),
      description: d.description ? String(d.description) : null,
      centerPincode: String(d.center_pincode),
      district: d.district ? String(d.district) : null,
      radiusKm,
      distanceKm,
      families: stats.families,
      stageCounts: stats.stageCounts,
      localities: localities.get(id)?.names ?? [],
      joinPolicy: d.join_policy === 'request' ? 'request' : 'open_nearby',
      memberCount: counts.get(id)?.active ?? 0,
      membership,
      withinArea,
      joinBlockedReason: joinBlockedReason({
        verificationStatus,
        isBlocked: profile.isBlocked,
        membership: membership?.status ?? null,
      }),
    };
  };

  const circles: ParentCircleDto[] = [];
  for (const r of nearRows) {
    const dto = toDto(String(r.id), Number(r.distance_km), true);
    if (dto) circles.push(dto);
  }
  for (const id of joinedElsewhere) {
    const d = detailById.get(id);
    if (!d || d.status === 'archived') continue;
    const distanceKm = home
      ? Math.round(haversineKm(home, { latitude: Number(d.latitude), longitude: Number(d.longitude) }) * 100) / 100
      : 0;
    const dto = toDto(id, distanceKm, false);
    if (dto) circles.push(dto);
  }
  // Circles the parent is in come first, then the rest nearest first.
  const rank = (c: ParentCircleDto) =>
    c.membership?.status === 'active' ? 0 : c.membership?.status === 'pending' ? 1 : 2;
  circles.sort((a, b) => rank(a) - rank(b) || a.distanceKm - b.distanceKm);

  return { ...base, pincodeLocated: Boolean(home), circles };
}

async function loadMembership(circleId: string, parentId: string): Promise<Row | null> {
  const { data, error } = await supabaseAdmin
    .from('community_members')
    .select('id, status, role')
    .eq('community_id', circleId)
    .eq('parent_id', parentId)
    .maybeSingle();
  if (error) {
    if (isMissingTable(error)) membersUnavailable();
    throw ApiError.fromSupabase(error, 'Could not load your circle membership.');
  }
  return (data as Row | null) ?? null;
}

/** Join an open circle, or ask to join an on-request circle. Returns the refreshed list. */
export async function joinCircle(parentId: string, circleId: string): Promise<ParentCirclesDto> {
  const profile = await loadParentProfile(parentId);
  const { data: circle, error } = await supabaseAdmin
    .from('communities')
    .select('id, status, join_policy')
    .eq('id', circleId)
    .maybeSingle();
  if (error) {
    if (isMissingTable(error)) unavailable(error);
    throw ApiError.fromSupabase(error, 'Could not load the circle.');
  }
  if (!circle || (circle as Row).status === 'proposed' || (circle as Row).status === 'archived') {
    throw ApiError.notFound('Circle not found.');
  }

  const existing = await loadMembership(circleId, parentId);
  const withinArea = profile.pincode
    ? (await circlesCoveringPincode(profile.pincode)).some((r) => String(r.id) === circleId)
    : false;

  const decision = decideJoin({
    verificationStatus: profile.verificationStatus,
    isBlocked: profile.isBlocked,
    circleStatus: String((circle as Row).status),
    withinArea,
    joinPolicy: (circle as Row).join_policy === 'request' ? 'request' : 'open_nearby',
    membership: existing ? asMembershipStatus(existing.status) : null,
  });
  if (!decision.ok) {
    throw decision.httpStatus === 409 ? ApiError.conflict(decision.message) : ApiError.forbidden(decision.message);
  }

  if (!decision.unchanged) {
    const now = new Date().toISOString();
    const fields = {
      status: decision.next,
      role: 'member',
      requested_at: now,
      joined_at: decision.next === 'active' ? now : null,
      left_at: null,
      decided_at: null,
      decided_by: null,
      decision_note: null,
      updated_at: now,
    };
    const { error: saveErr } = existing
      ? await supabaseAdmin.from('community_members').update(fields).eq('id', String(existing.id))
      : await supabaseAdmin.from('community_members').insert({ community_id: circleId, parent_id: parentId, ...fields });
    if (saveErr) {
      if (isMissingTable(saveErr)) membersUnavailable();
      if (saveErr.code === '23505') return circlesForParent(parentId); // double click: row already created
      throw ApiError.fromSupabase(saveErr, 'Could not join the circle.');
    }
  }
  return circlesForParent(parentId);
}

/** Leave a circle, or cancel a pending request. Idempotent. Returns the refreshed list. */
export async function leaveCircle(parentId: string, circleId: string): Promise<ParentCirclesDto> {
  const existing = await loadMembership(circleId, parentId);
  const status = existing ? asMembershipStatus(existing.status) : null;
  if (existing && (status === 'active' || status === 'pending')) {
    const now = new Date().toISOString();
    const { error } = await supabaseAdmin
      .from('community_members')
      .update({ status: 'left', role: 'member', left_at: now, updated_at: now })
      .eq('id', String(existing.id));
    if (error) throw ApiError.fromSupabase(error, 'Could not leave the circle.');
  }
  return circlesForParent(parentId);
}

// ---------------------------------------------------------------------------------------------
// Admin: members and join requests
// ---------------------------------------------------------------------------------------------

export async function listCircleMembers(circleId: string): Promise<{ circleId: string; members: CircleMemberDto[] }> {
  const { data: circle, error } = await supabaseAdmin.from('communities').select('id').eq('id', circleId).maybeSingle();
  if (error) {
    if (isMissingTable(error)) unavailable(error);
    throw ApiError.fromSupabase(error, 'Could not load the circle.');
  }
  if (!circle) throw ApiError.notFound('Circle not found.');

  const rows = await fetchMembers('*', (q) => q.eq('community_id', circleId).order('requested_at', { ascending: false }));
  if (rows === null) membersUnavailable();

  const parentIds = [...new Set(rows.map((r) => String(r.parent_id)))];
  const users = parentIds.length
    ? await fetchAll('users', 'id, full_name, email, phone, pincode, neighbourhood, verification_status', (q) =>
        q.in('id', parentIds)
      )
    : [];
  const userById = new Map(users.map((u) => [String(u.id), u]));

  const order: Record<MembershipStatus, number> = { pending: 0, active: 1, rejected: 2, removed: 3, left: 4 };
  const members = rows
    .map((r): CircleMemberDto => {
      const u = userById.get(String(r.parent_id)) ?? {};
      return {
        id: String(r.id),
        parentId: String(r.parent_id),
        name: String(u.full_name || u.email || 'Parent'),
        email: u.email ? String(u.email) : null,
        phone: u.phone ? String(u.phone) : null,
        pincode: u.pincode ? String(u.pincode) : null,
        neighbourhood: u.neighbourhood ? String(u.neighbourhood) : null,
        verificationStatus: String(u.verification_status ?? 'unverified'),
        status: asMembershipStatus(r.status) ?? 'left',
        role: asRole(r.role),
        requestedAt: String(r.requested_at ?? ''),
        joinedAt: r.joined_at ? String(r.joined_at) : null,
        decidedAt: r.decided_at ? String(r.decided_at) : null,
        decidedBy: r.decided_by ? String(r.decided_by) : null,
        decisionNote: r.decision_note ? String(r.decision_note) : null,
      };
    })
    .sort((a, b) => order[a.status] - order[b.status] || (a.role === 'host' ? -1 : 0) - (b.role === 'host' ? -1 : 0));
  return { circleId, members };
}

export async function decideCircleMember(params: {
  circleId: string;
  memberId: string;
  body: MemberActionBody;
  decidedBy: string;
}): Promise<{ circleId: string; members: CircleMemberDto[] }> {
  const { data: row, error } = await supabaseAdmin
    .from('community_members')
    .select('id, parent_id, status, role')
    .eq('id', params.memberId)
    .eq('community_id', params.circleId)
    .maybeSingle();
  if (error) {
    if (isMissingTable(error)) membersUnavailable();
    throw ApiError.fromSupabase(error, 'Could not load the membership.');
  }
  if (!row) throw ApiError.notFound('Membership not found.');

  const current = { status: asMembershipStatus((row as Row).status) ?? 'left', role: asRole((row as Row).role) };
  const result = decideMemberAction(params.body.action, current);
  if (!result.ok) throw ApiError.conflict(result.message);

  // Approving / restoring still requires a verified ID (it may have been revoked since the request).
  if (params.body.action === 'approve' || params.body.action === 'restore') {
    const profile = await loadParentProfile(String((row as Row).parent_id));
    if (profile.verificationStatus !== 'verified') {
      throw ApiError.conflict("This parent's Government ID is not verified, so they cannot be added to a circle.");
    }
  }

  const now = new Date().toISOString();
  const patch: Row = { status: result.status, role: result.role, updated_at: now };
  if (params.body.action === 'approve' || params.body.action === 'reject' || params.body.action === 'remove' || params.body.action === 'restore') {
    patch.decided_at = now;
    patch.decided_by = params.decidedBy;
    patch.decision_note = params.body.note ?? null;
  }
  if (result.status === 'active' && current.status !== 'active') patch.joined_at = now;
  const { error: saveErr } = await supabaseAdmin.from('community_members').update(patch).eq('id', params.memberId);
  if (saveErr) throw ApiError.fromSupabase(saveErr, 'Could not update the membership.');
  if (params.body.action === 'approve' || params.body.action === 'reject') {
    void notifyJoinDecision(params.circleId, String((row as Row).parent_id), params.body.action === 'approve');
  }
  return listCircleMembers(params.circleId);
}

/** Tell a parent their join request was approved or declined (best-effort). */
export async function notifyJoinDecision(circleId: string, parentId: string, approved: boolean) {
  const { data } = await supabaseAdmin.from('communities').select('name').eq('id', circleId).maybeSingle();
  const name = String((data as Row | null)?.name ?? 'the circle');
  await notify([
    approved
      ? {
          parentId,
          type: 'join_approved',
          circleId,
          title: `You’re now a member of ${name}`,
          body: 'Say hello in the circle feed and check upcoming meetups.',
          linkTab: 'posts',
        }
      : {
          parentId,
          type: 'join_declined',
          circleId,
          title: `Your request to join ${name} was declined`,
          body: 'You can ask again later, or look for another circle near you.',
          linkTab: 'circles',
        },
  ]);
}
