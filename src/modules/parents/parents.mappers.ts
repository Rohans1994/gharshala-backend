/**
 * DB row -> API DTO mappers for the parents module. DTO shapes match the UI types in
 * `gharshala-ui/src/lib/api/types.ts` (FamilyProfile, ChildProfile, ParentalConsentRecord,
 * GuardianRecord, TimetableDbRecord). Password hashes are NEVER mapped.
 */
export type Row = Record<string, unknown>;

const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() !== '' ? v : undefined;
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const strArray = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x)) : []);
const isNonEmptyObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 0;

export interface ParentUserDto {
  id: string;
  authUserId?: string;
  fullName: string;
  email: string;
  phone?: string;
  addressLine?: string;
  pincode?: string;
  neighbourhood?: string;
  city: string;
  state?: string;
  preferredLanguage: string;
  createdAt: string;
}

export interface FamilyProfileDto {
  id: string;
  ownerId: string;
  userId: string;
  fullName?: string;
  phone?: string;
  addressLine?: string;
  pincode?: string;
  neighbourhood?: string;
  cityName?: string;
  stateName?: string;
  email: string;
  city: 'Mumbai';
  board: 'NIOS';
  preferredLanguage: string;
  parentA?: Record<string, unknown>;
  parentB?: Record<string, unknown>;
  helpers?: unknown[];
  createdAt: string;
}

export interface ChildProfileDto {
  id: string;
  parentId: string;
  familyId: string;
  name: string;
  ageYears?: number;
  dateOfBirth: string;
  currentClassLevel: string;
  startingPathway?: 'direct_start' | 'school_transition';
  targetNiosYear?: number;
  pincode?: string;
  neighbourhood?: string;
  city?: string;
  state?: string;
  photoStoragePath?: string;
  createdAt: string;
}

export interface ParentalConsentDto {
  id: string;
  familyId: string;
  parentUid: string;
  consentVersion: string;
  consentText: string;
  consentedAt: string;
}

export interface GuardianDto {
  id: string;
  parentId: string;
  familyId?: string;
  kidId?: string;
  memberSlot: string;
  name: string;
  roleType: string;
  isParent: boolean;
  isRelative: boolean;
  isGuardian: boolean;
  isAccountUser: boolean;
  enabled: boolean;
  jobType?: string;
  days: string[];
  startTime?: string;
  endTime?: string;
  commuteMinutes?: number;
  sleepStart?: string;
  sleepEnd?: string;
  subjectsSupported: string[];
  createdAt: string;
}

export interface TimetableDto {
  id: string;
  kidId: string;
  parentId: string;
  familyId?: string;
  childName: string;
  childAgeYears: number;
  obeStageCode: string;
  ageBand: string;
  readinessScore: number;
  deliveryModel: string;
  oneLineSummary: string;
  weeklyTimetable: unknown[];
  weeklyStats: Record<string, unknown>;
  nonInterlockAudit?: Record<string, unknown>;
  ruleViolations: string[];
  quizInput: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export function mapParentUser(row: Row): ParentUserDto {
  return {
    id: String(row.id),
    authUserId: str(row.auth_user_id),
    fullName: String(row.full_name ?? ''),
    email: String(row.email ?? ''),
    phone: str(row.phone),
    addressLine: str(row.address_line),
    pincode: str(row.pincode),
    neighbourhood: str(row.neighbourhood),
    city: str(row.city) ?? 'Mumbai',
    state: str(row.state),
    preferredLanguage: str(row.preferred_language) ?? 'en',
    createdAt: String(row.created_at ?? new Date().toISOString()),
  };
}

/** Combines the `public.users` row (personal details) with the `public.families` row (household data). */
export function mapFamilyProfile(user: Row, family: Row): FamilyProfileDto {
  return {
    id: String(family.id),
    ownerId: String(user.id),
    userId: String(user.id),
    fullName: str(user.full_name),
    phone: str(user.phone),
    addressLine: str(user.address_line),
    pincode: str(user.pincode),
    neighbourhood: str(user.neighbourhood),
    cityName: str(user.city) ?? 'Mumbai',
    stateName: str(user.state) ?? 'Maharashtra',
    email: String(user.email ?? ''),
    city: 'Mumbai',
    board: 'NIOS',
    preferredLanguage: str(user.preferred_language) ?? 'en',
    parentA: isNonEmptyObject(family.parent_a) ? family.parent_a : undefined,
    parentB: isNonEmptyObject(family.parent_b) ? family.parent_b : undefined,
    helpers: Array.isArray(family.helpers) ? family.helpers : undefined,
    createdAt: String(family.created_at ?? user.created_at ?? new Date().toISOString()),
  };
}

export function mapKid(row: Row, fallbackFamilyId: string): ChildProfileDto {
  const pathway = row.starting_pathway;
  return {
    id: String(row.id),
    parentId: String(row.parent_id),
    familyId: str(row.family_id) ?? fallbackFamilyId,
    name: String(row.name ?? '').trim(),
    ageYears: num(row.age_years),
    dateOfBirth: String(row.date_of_birth ?? ''),
    currentClassLevel: String(row.current_class_level ?? ''),
    startingPathway:
      pathway === 'direct_start' || pathway === 'school_transition' ? pathway : undefined,
    targetNiosYear: num(row.target_nios_year),
    pincode: str(row.pincode),
    neighbourhood: str(row.neighbourhood),
    city: str(row.city),
    state: str(row.state),
    photoStoragePath: str(row.photo_storage_path),
    createdAt: String(row.created_at ?? new Date().toISOString()),
  };
}

export function mapConsent(row: Row): ParentalConsentDto {
  return {
    id: String(row.id),
    familyId: String(row.family_id),
    parentUid: String(row.parent_uid),
    consentVersion: String(row.consent_version ?? ''),
    consentText: String(row.consent_text ?? ''),
    consentedAt: String(row.consented_at ?? new Date().toISOString()),
  };
}

export function mapGuardian(row: Row): GuardianDto {
  return {
    id: String(row.id),
    parentId: String(row.parent_id),
    familyId: str(row.family_id),
    kidId: str(row.kid_id),
    memberSlot: String(row.member_slot ?? ''),
    name: String(row.name ?? ''),
    roleType: String(row.role_type ?? ''),
    isParent: bool(row.is_parent, false),
    isRelative: bool(row.is_relative, false),
    isGuardian: bool(row.is_guardian, false),
    isAccountUser: bool(row.is_account_user, false),
    enabled: bool(row.enabled, true),
    jobType: str(row.job_type),
    days: strArray(row.days),
    startTime: str(row.start_time),
    endTime: str(row.end_time),
    commuteMinutes: num(row.commute_minutes),
    sleepStart: str(row.sleep_start),
    sleepEnd: str(row.sleep_end),
    subjectsSupported: strArray(row.subjects_supported),
    createdAt: String(row.created_at ?? new Date().toISOString()),
  };
}

export function mapTimetable(row: Row): TimetableDto {
  return {
    id: String(row.id),
    kidId: String(row.kid_id),
    parentId: String(row.parent_id),
    familyId: str(row.family_id),
    childName: String(row.child_name ?? ''),
    childAgeYears: num(row.child_age_years) ?? 8,
    obeStageCode: String(row.obe_stage_code ?? ''),
    ageBand: String(row.age_band ?? ''),
    readinessScore: num(row.readiness_score) ?? 0,
    deliveryModel: String(row.delivery_model ?? ''),
    oneLineSummary: String(row.one_line_summary ?? ''),
    weeklyTimetable: Array.isArray(row.weekly_timetable) ? row.weekly_timetable : [],
    weeklyStats: isNonEmptyObject(row.weekly_stats) ? row.weekly_stats : {},
    nonInterlockAudit: isNonEmptyObject(row.non_interlock_audit) ? row.non_interlock_audit : undefined,
    ruleViolations: strArray(row.rule_violations),
    quizInput: isNonEmptyObject(row.quiz_input) ? row.quiz_input : {},
    createdAt: String(row.created_at ?? new Date().toISOString()),
    updatedAt: String(row.updated_at ?? new Date().toISOString()),
  };
}
