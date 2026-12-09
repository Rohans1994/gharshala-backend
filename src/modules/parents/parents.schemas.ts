import { z } from 'zod';
import { emailSchema, passwordSchema } from '../auth/auth.schemas';

const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) => text(max).optional();
const shortList = (maxItems: number, maxLen = 200) => z.array(z.string().trim().max(maxLen)).max(maxItems);

/** Blank -> undefined; otherwise must be a 6-digit Indian PIN code. */
const optionalPincode = z
  .string()
  .transform((v) => v.replace(/\D/g, ''))
  .pipe(z.union([z.literal(''), z.string().regex(/^\d{6}$/, 'Please enter a valid 6-digit PIN code.')]))
  .transform((v) => v || undefined)
  .optional();

const addressFields = {
  phone: optionalText(32),
  addressLine: optionalText(300),
  pincode: optionalPincode,
  neighbourhood: optionalText(120),
  city: optionalText(80),
  state: optionalText(80),
};

export const preferredLanguageSchema = z.enum(['en', 'hi', 'mr']);

export const registerBody = z
  .object({
    email: emailSchema,
    password: passwordSchema,
    fullName: text(120).min(1, 'Please enter your full name to create your parent account.'),
    preferredLanguage: preferredLanguageSchema.optional(),
    otpCode: z.string().max(12).optional(),
    otpVerificationToken: z.string().max(200).optional(),
    ...addressFields,
  })
  .refine(
    (b) => Boolean(b.otpVerificationToken) || (b.otpCode ?? '').replace(/\D/g, '').length === 6,
    {
      message: 'Please enter and verify the 6-digit email OTP code before signing up.',
      path: ['otpCode'],
    }
  );

export const loginBody = z.object({
  email: emailSchema,
  password: passwordSchema,
});

export const updateProfileBody = z.object({
  fullName: text(120).min(1, 'Full name cannot be empty.'),
  ...addressFields,
});

export const consentBody = z.object({
  consentVersion: text(40).min(1, 'Consent version is required.'),
  consentText: text(5000).min(1, 'Consent text is required.'),
});

const startingPathwaySchema = z.enum(['direct_start', 'school_transition']);
const dateOfBirthSchema = z.iso.date({ error: 'Please select your child’s date of birth (YYYY-MM-DD).' });

export const createKidBody = z.object({
  name: text(80).min(1, 'Please enter your child’s name.'),
  ageYears: z.number().int().min(0).max(30).optional(),
  dateOfBirth: dateOfBirthSchema,
  currentClassLevel: text(200).min(1, 'Please select your child’s class level.'),
  startingPathway: startingPathwaySchema.optional(),
  targetNiosYear: z.number().int().min(2000).max(2100).optional(),
});

export const kidParams = z.object({
  kidId: z.string().trim().max(64),
});

// ---------------------------------------------------------------------------
// Quiz input / readiness evaluation (computed by the UI timetable engine).
// Validated loosely: only the fields the backend reads are typed; unknown keys pass through.
// The global 2 MB JSON body limit bounds the overall size.
// ---------------------------------------------------------------------------

const adultScheduleSchema = z.looseObject({
  enabled: z.boolean().optional(),
  label: optionalText(200),
  jobType: optionalText(60),
  workDays: shortList(7, 10).optional(),
  workStart: optionalText(10),
  workEnd: optionalText(10),
  commuteMinutes: z.number().min(0).max(1440).optional(),
  sleepStart: optionalText(10),
  sleepEnd: optionalText(10),
  subjectsComfortable: shortList(80).optional(),
  isParent: z.boolean().optional(),
  isRelative: z.boolean().optional(),
  isGuardian: z.boolean().optional(),
  isAccountUser: z.boolean().optional(),
});

const helperSchema = z.looseObject({
  id: optionalText(80),
  role: optionalText(40),
  label: optionalText(200),
  days: shortList(7, 10).optional(),
  startTime: optionalText(10),
  endTime: optionalText(10),
  subjectsSupported: shortList(80).optional(),
  isParent: z.boolean().optional(),
  isRelative: z.boolean().optional(),
  isGuardian: z.boolean().optional(),
});

export const quizInputSchema = z.looseObject({
  parentA: adultScheduleSchema,
  parentB: adultScheduleSchema,
  helpers: z.array(helperSchema).max(20).default([]),
  childActivities: z.array(z.looseObject({})).max(50).default([]),
  targetNiosYear: z.number().int().min(2000).max(2100).optional(),
  startingPathway: startingPathwaySchema.optional(),
  childName: optionalText(80),
});

const timetableSlotSchema = z.looseObject({
  id: text(200),
  day: text(10),
  role: optionalText(40),
});

const weeklyTimetableSchema = z.array(timetableSlotSchema).max(1000);
const ruleViolationsSchema = z.array(z.string().max(2000)).max(1000).default([]);

export const evaluationSchema = z.looseObject({
  readinessScore: z.number().min(0).max(100),
  deliveryModelTitle: text(300),
  oneLineSummary: text(2000),
  childAgeYears: z.number().min(0).max(30),
  obeStageCode: text(40),
  weeklyTimetable: weeklyTimetableSchema,
  weeklyStats: z.record(z.string(), z.unknown()).optional(),
  nonInterlockAudit: z.record(z.string(), z.unknown()).optional(),
  ruleViolations: ruleViolationsSchema,
});

export const saveAssessmentBody = z.object({
  quizInput: quizInputSchema,
  evaluation: evaluationSchema,
  /** Optional kid detail changes captured in the quiz (name / DOB / class level). */
  child: z
    .object({
      name: text(80).min(1).optional(),
      dateOfBirth: dateOfBirthSchema.optional(),
      currentClassLevel: text(200).min(1).optional(),
    })
    .optional(),
});

export const saveTimetableBody = z.object({
  weeklyTimetable: weeklyTimetableSchema,
  ruleViolations: ruleViolationsSchema,
});

// ---------------------------------------------------------------------------
// Identity verification documents (Government ID, reviewed by an admin)
// ---------------------------------------------------------------------------

export const PARENT_DOCUMENT_CATEGORIES = ['id_proof'] as const;
export type ParentDocumentCategory = (typeof PARENT_DOCUMENT_CATEGORIES)[number];

export const parentDocumentCategoryParams = z.object({
  category: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.enum(PARENT_DOCUMENT_CATEGORIES, { error: 'Invalid document category. Allowed: id_proof.' })),
});

export const parentUploadDocumentQuery = z.object({
  category: z
    .string()
    .default('id_proof')
    .transform((v) => v.trim().toLowerCase())
    .pipe(z.enum(PARENT_DOCUMENT_CATEGORIES, { error: 'Invalid document category. Allowed: id_proof.' })),
  documentType: z
    .string()
    .default('')
    .transform((v) => v.trim().slice(0, 160)),
  fileName: z
    .string()
    .default('')
    .transform((v) => v.trim().slice(0, 400)),
});

export type ParentDocumentCategoryParams = z.infer<typeof parentDocumentCategoryParams>;
export type ParentUploadDocumentQuery = z.infer<typeof parentUploadDocumentQuery>;
export type RegisterBody = z.infer<typeof registerBody>;
export type LoginBody = z.infer<typeof loginBody>;
export type UpdateProfileBody = z.infer<typeof updateProfileBody>;
export type ConsentBody = z.infer<typeof consentBody>;
export type CreateKidBody = z.infer<typeof createKidBody>;
export type KidParams = z.infer<typeof kidParams>;
export type QuizInputPayload = z.infer<typeof quizInputSchema>;
export type EvaluationPayload = z.infer<typeof evaluationSchema>;
export type SaveAssessmentBody = z.infer<typeof saveAssessmentBody>;
export type SaveTimetableBody = z.infer<typeof saveTimetableBody>;
