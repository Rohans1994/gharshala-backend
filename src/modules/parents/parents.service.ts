/**
 * Parents / family domain: parent accounts (`public.users`), the household hub
 * (`public.families`), parental consent (`public.parental_consents`), kids (`public.kids`),
 * family members (`public.guardian`) and per-kid weekly timetables (`public.timetable`).
 *
 * Every function is scoped to the authenticated parent id (`users.id`). The readiness
 * evaluation itself is computed in the UI (timetable engine) and only persisted here.
 */
import { signAccessToken } from '../../lib/jwt';
import { findRowByEmail } from '../../lib/emailLookup';
import { assertKidOwnedByParent } from '../../lib/ownership';
import { escapeIlikePattern, supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import { legacyPbkdf2PasswordHash } from '../../utils/crypto';
import { authorizeEmailVerification } from '../auth/otp.service';
import {
  mapConsent,
  mapFamilyProfile,
  mapGuardian,
  mapKid,
  mapParentUser,
  mapTimetable,
  type ChildProfileDto,
  type FamilyProfileDto,
  type GuardianDto,
  type ParentalConsentDto,
  type ParentUserDto,
  type Row,
  type TimetableDto,
} from './parents.mappers';
import type {
  ConsentBody,
  CreateKidBody,
  LoginBody,
  QuizInputPayload,
  RegisterBody,
  SaveAssessmentBody,
  SaveTimetableBody,
  UpdateProfileBody,
} from './parents.schemas';

const MAX_KIDS_PER_PARENT = 20;
const DEFAULT_CITY = 'Mumbai';
const DEFAULT_STATE = 'Maharashtra';

export interface FamilySessionBundle {
  family: FamilyProfileDto;
  consent: ParentalConsentDto | null;
  children: ChildProfileDto[];
  guardians: GuardianDto[];
  timetables: TimetableDto[];
}

export interface ParentAuthResult {
  token: string;
  expiresAt: string;
  user: ParentUserDto;
  session: FamilySessionBundle;
}

const nowIso = () => new Date().toISOString();
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));
const clampKidAge = (age: number | undefined) => clamp(age ?? 8, 5, 16);
const clampTargetYear = (year: number | undefined) => clamp(year ?? 2033, 2026, 2045);
const ageBandFor = (age: number) => (age <= 10 ? '5-10' : '11-16');

// ---------------------------------------------------------------------------
// Internal loaders
// ---------------------------------------------------------------------------

async function loadUser(parentId: string): Promise<Row> {
  const { data, error } = await supabaseAdmin.from('users').select('*').eq('id', parentId).maybeSingle();
  if (error) throw ApiError.fromSupabase(error, 'Could not load your parent account.');
  if (!data) throw ApiError.notFound('Parent account not found.');
  return data as Row;
}

function familyAddressColumns(user: Row) {
  return {
    email: String(user.email),
    phone: user.phone ?? null,
    address_line: user.address_line ?? null,
    pincode: user.pincode ?? null,
    neighbourhood: user.neighbourhood ?? null,
    city: (user.city as string) || DEFAULT_CITY,
    state: (user.state as string) || DEFAULT_STATE,
    preferred_language: (user.preferred_language as string) || 'en',
  };
}

/** Returns the parent's `public.families` row, creating (or claiming a legacy owner_id row) if needed. */
async function ensureFamilyRow(user: Row): Promise<Row> {
  const userId = String(user.id);

  const { data: existing, error } = await supabaseAdmin
    .from('families')
    .select('*')
    .eq('parent_id', userId)
    .maybeSingle();
  if (error) throw ApiError.fromSupabase(error, 'Could not load your family profile.');
  if (existing) return existing as Row;

  // Legacy rows created before `parent_id` existed were keyed by owner_id only.
  const { data: legacy, error: legacyErr } = await supabaseAdmin
    .from('families')
    .select('*')
    .eq('owner_id', userId)
    .is('parent_id', null)
    .maybeSingle();
  if (legacyErr) throw ApiError.fromSupabase(legacyErr, 'Could not load your family profile.');
  if (legacy) {
    const { data: claimed, error: claimErr } = await supabaseAdmin
      .from('families')
      .update({ parent_id: userId, updated_at: nowIso() })
      .eq('id', legacy.id)
      .select('*')
      .single();
    if (claimErr) throw ApiError.fromSupabase(claimErr, 'Could not link your family profile.');
    return claimed as Row;
  }

  const { data: inserted, error: insErr } = await supabaseAdmin
    .from('families')
    .insert({
      parent_id: userId,
      owner_id: userId,
      family_name: `${String(user.full_name || 'Parent')} Household`,
      board: 'NIOS',
      ...familyAddressColumns(user),
    })
    .select('*')
    .single();
  if (insErr) {
    if (insErr.code === '23505') {
      // Concurrent request created it first.
      const { data: raced } = await supabaseAdmin.from('families').select('*').eq('parent_id', userId).maybeSingle();
      if (raced) return raced as Row;
    }
    throw ApiError.fromSupabase(insErr, 'Could not create your family profile.');
  }
  return inserted as Row;
}

async function loadLatestConsent(familyId: string): Promise<Row | null> {
  const { data, error } = await supabaseAdmin
    .from('parental_consents')
    .select('*')
    .eq('family_id', familyId)
    .order('consented_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw ApiError.fromSupabase(error, 'Could not load parental consent.');
  return (data as Row) ?? null;
}

async function listKidRows(parentId: string): Promise<Row[]> {
  const { data, error } = await supabaseAdmin
    .from('kids')
    .select('*')
    .eq('parent_id', parentId)
    .order('created_at', { ascending: true });
  if (error) throw ApiError.fromSupabase(error, 'Could not load child profiles.');
  return ((data ?? []) as Row[]).filter((k) => String(k.name ?? '').trim() !== '');
}

async function listGuardianRows(parentId: string): Promise<Row[]> {
  const { data, error } = await supabaseAdmin.from('guardian').select('*').eq('parent_id', parentId);
  if (error) throw ApiError.fromSupabase(error, 'Could not load family members.');
  return (data ?? []) as Row[];
}

async function listTimetableRows(parentId: string): Promise<Row[]> {
  const { data, error } = await supabaseAdmin.from('timetable').select('*').eq('parent_id', parentId);
  if (error) throw ApiError.fromSupabase(error, 'Could not load timetables.');
  return (data ?? []) as Row[];
}

async function buildSessionBundle(user: Row, family: Row): Promise<FamilySessionBundle> {
  const parentId = String(user.id);
  const familyId = String(family.id);
  const [consent, kids, guardians, timetables] = await Promise.all([
    loadLatestConsent(familyId),
    listKidRows(parentId),
    listGuardianRows(parentId),
    listTimetableRows(parentId),
  ]);
  return {
    family: mapFamilyProfile(user, family),
    consent: consent ? mapConsent(consent) : null,
    children: kids.map((k) => mapKid(k, familyId)),
    guardians: guardians.map(mapGuardian),
    timetables: timetables.map(mapTimetable),
  };
}

async function issueSession(user: Row): Promise<ParentAuthResult> {
  const family = await ensureFamilyRow(user);
  const session = await buildSessionBundle(user, family);
  const { token, expiresAt } = signAccessToken({
    sub: String(user.id),
    role: 'parent',
    email: String(user.email),
    name: String(user.full_name || ''),
  });
  return { token, expiresAt, user: mapParentUser(user), session };
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

/** Sign-up: requires a verified email OTP; never overwrites an existing account. */
export async function registerParent(body: RegisterBody): Promise<ParentAuthResult> {
  const consume = authorizeEmailVerification({
    email: body.email,
    accountType: 'parent',
    verificationToken: body.otpVerificationToken,
    otpCode: body.otpCode,
  });

  const existing = await findRowByEmail<{ id: string }>('users', 'id', body.email).catch((err) => {
    throw ApiError.fromSupabase(err, 'Could not check your email address.');
  });
  if (existing?.id) {
    throw ApiError.conflict('A parent account with this email already exists. Please sign in instead.');
  }

  const { data: user, error } = await supabaseAdmin
    .from('users')
    .insert({
      full_name: body.fullName,
      email: body.email,
      phone: body.phone || null,
      address_line: body.addressLine || null,
      pincode: body.pincode || null,
      neighbourhood: body.neighbourhood || null,
      city: body.city || DEFAULT_CITY,
      state: body.state || DEFAULT_STATE,
      preferred_language: body.preferredLanguage || 'en',
      // Pre-hashed (PBKDF2) here; the `trg_encrypt_user_password` trigger bcrypt-wraps it.
      encrypted_password: legacyPbkdf2PasswordHash(body.password, body.email),
    })
    .select('*')
    .single();
  if (error) {
    if (error.code === '23505') {
      throw ApiError.conflict('A parent account with this email already exists. Please sign in instead.');
    }
    throw ApiError.fromSupabase(error, 'Could not create your parent account.');
  }

  consume();
  return issueSession(user as Row);
}

/** Login: the password is verified by the `verify_parent_user_login` RPC (bcrypt compare in Postgres). */
export async function loginParent(body: LoginBody): Promise<ParentAuthResult> {
  const { data, error } = await supabaseAdmin.rpc('verify_parent_user_login', {
    p_email: body.email,
    p_raw_or_cipher_password: legacyPbkdf2PasswordHash(body.password, body.email),
  });
  if (error) {
    // Blocked / soft-deleted accounts raise P0001 with a user-facing message.
    if (error.code === 'P0001' && error.message) throw ApiError.forbidden(error.message);
    throw ApiError.fromSupabase(error, 'Could not sign you in.');
  }
  const user = (Array.isArray(data) ? data[0] : data) as Row | null;
  if (!user?.id) throw ApiError.unauthorized('Invalid email or password.');
  return issueSession(user);
}

// ---------------------------------------------------------------------------
// Profile / session
// ---------------------------------------------------------------------------

export async function getFamilySession(parentId: string): Promise<FamilySessionBundle> {
  const user = await loadUser(parentId);
  const family = await ensureFamilyRow(user);
  return buildSessionBundle(user, family);
}

export async function updateParentProfile(
  parentId: string,
  body: UpdateProfileBody
): Promise<{ family: FamilyProfileDto }> {
  const address = {
    address_line: body.addressLine || null,
    pincode: body.pincode || null,
    neighbourhood: body.neighbourhood || null,
    city: body.city || DEFAULT_CITY,
    state: body.state || DEFAULT_STATE,
  };

  const { data: user, error } = await supabaseAdmin
    .from('users')
    .update({ full_name: body.fullName, phone: body.phone || null, ...address, updated_at: nowIso() })
    .eq('id', parentId)
    .select('*')
    .single();
  if (error) throw ApiError.fromSupabase(error, 'Could not update your parent details.');

  const family = await ensureFamilyRow(user as Row);
  const { data: updatedFamily, error: famErr } = await supabaseAdmin
    .from('families')
    .update({ ...familyAddressColumns(user as Row), updated_at: nowIso() })
    .eq('id', family.id)
    .select('*')
    .single();
  if (famErr) throw ApiError.fromSupabase(famErr, 'Could not update your family profile.');

  // Keep kids in the parent's offline-workshop cluster (pincode + neighbourhood).
  const { error: kidsErr } = await supabaseAdmin
    .from('kids')
    .update({
      pincode: address.pincode,
      neighbourhood: address.neighbourhood,
      city: address.city,
      state: address.state,
      updated_at: nowIso(),
    })
    .eq('parent_id', parentId);
  if (kidsErr) throw ApiError.fromSupabase(kidsErr, 'Could not update your children’s neighbourhood.');

  return { family: mapFamilyProfile(user as Row, updatedFamily as Row) };
}

// ---------------------------------------------------------------------------
// Consent & kids
// ---------------------------------------------------------------------------

export async function recordParentalConsent(parentId: string, body: ConsentBody): Promise<ParentalConsentDto> {
  const user = await loadUser(parentId);
  const family = await ensureFamilyRow(user);
  const { data, error } = await supabaseAdmin
    .from('parental_consents')
    .upsert(
      {
        family_id: family.id,
        parent_uid: parentId,
        consent_version: body.consentVersion,
        consent_text: body.consentText,
        consented_at: nowIso(),
      },
      { onConflict: 'family_id,consent_version' }
    )
    .select('*')
    .single();
  if (error) throw ApiError.fromSupabase(error, 'Could not record parental consent.');
  return mapConsent(data as Row);
}

/**
 * Adds a kid under the parent. Requires a parental consent record. If a kid with the same
 * name already exists (case-insensitive) it is updated instead (original de-duplication rule).
 */
export async function createKid(
  parentId: string,
  body: CreateKidBody
): Promise<{ child: ChildProfileDto; created: boolean }> {
  const user = await loadUser(parentId);
  const family = await ensureFamilyRow(user);
  const familyId = String(family.id);

  if (!(await loadLatestConsent(familyId))) {
    throw ApiError.forbidden('Parental consent record is required before saving any child profile.');
  }

  const payload = {
    name: body.name,
    age_years: clampKidAge(body.ageYears),
    date_of_birth: body.dateOfBirth,
    current_class_level: body.currentClassLevel,
    starting_pathway: body.startingPathway || 'direct_start',
    target_nios_year: clampTargetYear(body.targetNiosYear),
    family_id: familyId,
    pincode: user.pincode ?? null,
    neighbourhood: user.neighbourhood ?? null,
    city: (user.city as string) || DEFAULT_CITY,
    state: (user.state as string) || DEFAULT_STATE,
    updated_at: nowIso(),
  };

  const { data: sameName, error: findErr } = await supabaseAdmin
    .from('kids')
    .select('id, name')
    .eq('parent_id', parentId)
    .ilike('name', escapeIlikePattern(body.name))
    .limit(5);
  if (findErr) throw ApiError.fromSupabase(findErr, 'Could not check existing child profiles.');
  const match = (sameName ?? []).find(
    (k) => String(k.name).trim().toLowerCase() === body.name.trim().toLowerCase()
  );

  if (match) {
    const { data, error } = await supabaseAdmin
      .from('kids')
      .update(payload)
      .eq('id', match.id)
      .eq('parent_id', parentId)
      .select('*')
      .single();
    if (error) throw ApiError.fromSupabase(error, 'Could not save child profile.');
    return { child: mapKid(data as Row, familyId), created: false };
  }

  const { count, error: countErr } = await supabaseAdmin
    .from('kids')
    .select('id', { count: 'exact', head: true })
    .eq('parent_id', parentId);
  if (countErr) throw ApiError.fromSupabase(countErr, 'Could not check existing child profiles.');
  if ((count ?? 0) >= MAX_KIDS_PER_PARENT) {
    throw ApiError.badRequest(`A family can have at most ${MAX_KIDS_PER_PARENT} child profiles.`);
  }

  const { data, error } = await supabaseAdmin
    .from('kids')
    .insert({ parent_id: parentId, ...payload })
    .select('*')
    .single();
  if (error) throw ApiError.fromSupabase(error, 'Could not save child profile.');
  return { child: mapKid(data as Row, familyId), created: true };
}

// ---------------------------------------------------------------------------
// Assessments (quiz input + readiness evaluation -> families / guardian / timetable)
// ---------------------------------------------------------------------------

export async function getKidAssessment(
  parentId: string,
  kidId: string
): Promise<{ timetable: TimetableDto | null; guardians: GuardianDto[] }> {
  await assertKidOwnedByParent(kidId, parentId);
  const [{ data: tt, error }, guardians] = await Promise.all([
    supabaseAdmin.from('timetable').select('*').eq('parent_id', parentId).eq('kid_id', kidId).maybeSingle(),
    listGuardianRows(parentId),
  ]);
  if (error) throw ApiError.fromSupabase(error, 'Could not load the timetable.');
  return { timetable: tt ? mapTimetable(tt as Row) : null, guardians: guardians.map(mapGuardian) };
}

/** Port of the original `buildGuardianRecordsFromQuizInput` producing `public.guardian` rows. */
function buildGuardianRows(
  parentId: string,
  familyId: string,
  kidId: string,
  quiz: QuizInputPayload
): Row[] {
  const updatedAt = nowIso();
  const base = { parent_id: parentId, family_id: familyId, kid_id: kidId, updated_at: updatedAt };

  const adult = (
    slot: 'parent_a' | 'parent_b',
    p: QuizInputPayload['parentA'],
    defaults: { label: string; isAccountUser: boolean }
  ): Row => ({
    ...base,
    member_slot: slot,
    name: p.label || defaults.label,
    role_type: slot,
    is_parent: p.isParent ?? true,
    is_relative: p.isRelative ?? false,
    is_guardian: p.isGuardian ?? true,
    is_account_user: p.isAccountUser ?? defaults.isAccountUser,
    enabled: p.enabled ?? true,
    job_type: p.jobType || null,
    days: p.workDays ?? [],
    start_time: p.workStart || null,
    end_time: p.workEnd || null,
    commute_minutes: Math.round(p.commuteMinutes ?? 0),
    sleep_start: p.sleepStart || null,
    sleep_end: p.sleepEnd || null,
    subjects_supported: p.subjectsComfortable ?? [],
  });

  const rows: Row[] = [
    adult('parent_a', quiz.parentA, { label: 'Parent A (Mother / Guardian 1)', isAccountUser: true }),
    adult('parent_b', quiz.parentB, { label: 'Parent B (Father / Guardian 2)', isAccountUser: false }),
  ];

  quiz.helpers.forEach((h, idx) => {
    const role = h.role || 'grandparent';
    rows.push({
      ...base,
      member_slot: `helper_${idx + 1}`,
      name: h.label || `Helper ${idx + 1}`,
      role_type: role,
      is_parent: h.isParent ?? false,
      is_relative: h.isRelative ?? (role === 'grandparent' || role === 'relative'),
      is_guardian: h.isGuardian ?? role === 'guardian',
      is_account_user: false,
      enabled: true,
      job_type: 'helper_support',
      days: h.days ?? [],
      start_time: h.startTime || null,
      end_time: h.endTime || null,
      commute_minutes: 0,
      sleep_start: null,
      sleep_end: null,
      subjects_supported: h.subjectsSupported ?? [],
    });
  });

  return rows;
}

/**
 * Persists a kid's quiz input + readiness evaluation: updates the kid row, the household hub
 * (`families`: parent A/B, helpers, kids, guardians summary), the `guardian` rows (removing
 * stale helpers) and upserts the kid's `timetable` row.
 */
export async function saveKidAssessment(
  parentId: string,
  kidId: string,
  body: SaveAssessmentBody
): Promise<{
  assessmentId: string;
  familyId: string;
  child: ChildProfileDto;
  timetable: TimetableDto;
  guardians: GuardianDto[];
}> {
  const kid = await assertKidOwnedByParent(kidId, parentId);
  const user = await loadUser(parentId);
  const family = await ensureFamilyRow(user);
  const familyId = String(family.id);
  const { quizInput, evaluation, child } = body;

  // 1. Kid details captured by the quiz
  const { data: updatedKid, error: kidErr } = await supabaseAdmin
    .from('kids')
    .update({
      name: child?.name ?? kid.name,
      date_of_birth: child?.dateOfBirth ?? kid.date_of_birth,
      current_class_level: child?.currentClassLevel ?? kid.current_class_level,
      age_years: clampKidAge(evaluation.childAgeYears),
      starting_pathway: quizInput.startingPathway ?? kid.starting_pathway ?? 'direct_start',
      target_nios_year: clampTargetYear(quizInput.targetNiosYear ?? (kid.target_nios_year as number | undefined)),
      desired_activities: quizInput.childActivities,
      family_id: familyId,
      updated_at: nowIso(),
    })
    .eq('id', kidId)
    .eq('parent_id', parentId)
    .select('*')
    .single();
  if (kidErr) throw ApiError.fromSupabase(kidErr, 'Could not update the child profile.');

  // 2. Link every kid of this parent to the household
  const { error: linkErr } = await supabaseAdmin
    .from('kids')
    .update({ family_id: familyId })
    .eq('parent_id', parentId)
    .is('family_id', null);
  if (linkErr) throw ApiError.fromSupabase(linkErr, 'Could not link child profiles to your family.');

  const allKids = await listKidRows(parentId);
  const guardianRows = buildGuardianRows(parentId, familyId, kidId, quizInput);

  // 3. Whole-family hub
  const { error: famErr } = await supabaseAdmin
    .from('families')
    .update({
      family_name: `${String(user.full_name || 'Parent')} Household`,
      ...familyAddressColumns(user),
      parent_a: quizInput.parentA,
      parent_b: quizInput.parentB,
      helpers: quizInput.helpers,
      kids: allKids.map((k) => ({
        id: k.id,
        parent_id: parentId,
        name: k.name,
        age_years: k.age_years,
        date_of_birth: k.date_of_birth,
        current_class_level: k.current_class_level,
        starting_pathway: k.starting_pathway,
        target_nios_year: k.target_nios_year,
        pincode: k.pincode,
        neighbourhood: k.neighbourhood,
        city: k.city,
        state: k.state,
      })),
      guardians: guardianRows.map((g) => ({
        member_slot: g.member_slot,
        name: g.name,
        role_type: g.role_type,
        is_parent: g.is_parent,
        is_relative: g.is_relative,
        is_guardian: g.is_guardian,
        is_account_user: g.is_account_user,
        days: g.days,
        start_time: g.start_time,
        end_time: g.end_time,
        subjects_supported: g.subjects_supported,
      })),
      updated_at: nowIso(),
    })
    .eq('id', familyId);
  if (famErr) throw ApiError.fromSupabase(famErr, 'Could not save your family details.');

  // 4. Guardian rows: drop helpers the parent removed, then upsert the current set
  const activeHelperSlots = new Set(
    guardianRows.map((g) => String(g.member_slot)).filter((s) => s.startsWith('helper_'))
  );
  const { data: existingHelpers, error: helpersErr } = await supabaseAdmin
    .from('guardian')
    .select('id, member_slot')
    .eq('parent_id', parentId)
    .like('member_slot', 'helper_%');
  if (helpersErr) throw ApiError.fromSupabase(helpersErr, 'Could not load family members.');
  const staleIds = (existingHelpers ?? [])
    .filter((r) => !activeHelperSlots.has(String(r.member_slot)))
    .map((r) => r.id);
  if (staleIds.length > 0) {
    const { error: delErr } = await supabaseAdmin
      .from('guardian')
      .delete()
      .eq('parent_id', parentId)
      .in('id', staleIds);
    if (delErr) throw ApiError.fromSupabase(delErr, 'Could not remove old family members.');
  }
  const { data: savedGuardians, error: grdErr } = await supabaseAdmin
    .from('guardian')
    .upsert(guardianRows, { onConflict: 'parent_id,member_slot' })
    .select('*');
  if (grdErr) throw ApiError.fromSupabase(grdErr, 'Could not save family members.');

  // 5. Kid timetable
  const childAge = clampKidAge(evaluation.childAgeYears);
  const { data: savedTt, error: ttErr } = await supabaseAdmin
    .from('timetable')
    .upsert(
      {
        kid_id: kidId,
        parent_id: parentId,
        family_id: familyId,
        child_name: String((updatedKid as Row).name || 'Your Child'),
        child_age_years: childAge,
        obe_stage_code: evaluation.obeStageCode,
        age_band: ageBandFor(evaluation.childAgeYears),
        readiness_score: clamp(evaluation.readinessScore, 0, 100),
        delivery_model: evaluation.deliveryModelTitle,
        one_line_summary: evaluation.oneLineSummary,
        weekly_timetable: evaluation.weeklyTimetable,
        weekly_stats: evaluation.weeklyStats ?? {},
        non_interlock_audit: evaluation.nonInterlockAudit ?? {},
        rule_violations: evaluation.ruleViolations,
        quiz_input: quizInput,
        updated_at: nowIso(),
      },
      { onConflict: 'parent_id,kid_id' }
    )
    .select('*')
    .single();
  if (ttErr) throw ApiError.fromSupabase(ttErr, 'Could not save the weekly timetable.');

  return {
    assessmentId: String((savedTt as Row).id),
    familyId,
    child: mapKid(updatedKid as Row, familyId),
    timetable: mapTimetable(savedTt as Row),
    guardians: ((savedGuardians ?? []) as Row[]).map(mapGuardian),
  };
}

/** Persists edited timetable blocks (e.g. drag-to-move) for an existing kid timetable. */
export async function saveKidTimetable(
  parentId: string,
  kidId: string,
  body: SaveTimetableBody
): Promise<TimetableDto> {
  await assertKidOwnedByParent(kidId, parentId);
  const { data, error } = await supabaseAdmin
    .from('timetable')
    .update({
      weekly_timetable: body.weeklyTimetable,
      rule_violations: body.ruleViolations,
      updated_at: nowIso(),
    })
    .eq('parent_id', parentId)
    .eq('kid_id', kidId)
    .select('*')
    .maybeSingle();
  if (error) throw ApiError.fromSupabase(error, 'Could not save the weekly timetable.');
  if (!data) throw ApiError.notFound('No saved timetable found for this child. Complete the 10-Q quiz first.');
  return mapTimetable(data as Row);
}
