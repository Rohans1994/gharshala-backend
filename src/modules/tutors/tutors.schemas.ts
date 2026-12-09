import { z } from 'zod';
import { emailSchema, passwordSchema } from '../auth/auth.schemas';

// ---------------------------------------------------------------------------
// Shared primitives
// ---------------------------------------------------------------------------

export const STAGE_CODES = ['LEVEL_A', 'LEVEL_B', 'LEVEL_C', 'SECONDARY_10'] as const;
export const TIMING_BUCKETS = ['Morning', 'Afternoon', 'Evening', 'Weekend'] as const;
export const DELIVERY_MODES = ['Online', 'Offline', 'Online & Offline'] as const;
export const BOOKING_MODES = ['Online', 'Offline'] as const;
export const BOOKING_STATUSES = ['Confirmed', 'Cancelled'] as const;
export const BOOKING_PLANS = [
  'Trial Session (60 min)',
  'Weekly Recurring (2x / wk)',
  'Monthly Recurring (8x / month)',
  'Monthly Pack (8 Sessions)',
] as const;
export const DOCUMENT_CATEGORIES = ['degree_certificate', 'id_proof'] as const;

const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) => z.string().trim().max(max).optional();
const money = z.number().finite().min(0).max(10_000_000);
const nullableMoney = money.nullable().optional();
const isoDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}/, 'Dates must be in YYYY-MM-DD format.')
  .transform((v) => v.slice(0, 10));
const stringList = (maxItems: number, maxLen: number) =>
  z.array(z.string().trim().max(maxLen)).max(maxItems);

// ---------------------------------------------------------------------------
// Public directory
// ---------------------------------------------------------------------------

export const tutorKeyParams = z.object({
  tutorKey: z.string().trim().min(1).max(120),
});

// ---------------------------------------------------------------------------
// Parent-side bookings
// ---------------------------------------------------------------------------

export const kidBookingsQuery = z.object({
  kidId: z.string().trim().min(1, 'kidId is required.').max(64),
});

export const createBookingBody = z.object({
  kidId: z.string().trim().min(1).max(64),
  kidName: optionalText(120),
  tutorId: text(120).min(1, 'Please choose a tutor.'),
  tutorName: text(160).min(1),
  tutorHeadline: text(300).default(''),
  levelCode: z.enum(STAGE_CODES),
  subjectLabel: text(200).min(1, 'Please choose a subject.'),
  mode: z.enum(BOOKING_MODES),
  timingSlotLabel: text(200).min(1, 'Please choose a timing slot.'),
  plan: z.enum(BOOKING_PLANS),
  locationNote: text(400).default(''),
  parentNotes: optionalText(2000),
  feeEstimateInr: money.default(0),
  startDate: isoDate.optional(),
  endDate: isoDate.optional(),
});

export const bookingIdParams = z.object({
  bookingId: z.string().trim().min(1).max(120),
});

export const updateBookingBody = z
  .object({
    timingSlotLabel: text(200).min(1).optional(),
    mode: z.enum(BOOKING_MODES).optional(),
    status: z.enum(BOOKING_STATUSES).optional(),
    parentNotes: text(2000).optional(),
    feeEstimateInr: money.optional(),
    plan: z.enum(BOOKING_PLANS).optional(),
    startDate: isoDate.nullable().optional(),
    endDate: isoDate.nullable().optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), {
    message: 'Nothing to update.',
  });

// ---------------------------------------------------------------------------
// Tutor portal: auth
// ---------------------------------------------------------------------------

export const registerTutorBody = z.object({
  fullName: text(120).min(1, 'Please enter your full name.'),
  email: emailSchema,
  phone: optionalText(30),
  password: passwordSchema,
  otpCode: z.string().max(12).optional(),
  otpVerificationToken: z.string().max(200).optional(),
});

export const loginTutorBody = z.object({
  email: emailSchema,
  password: z
    .string({ error: 'Password is required.' })
    .trim()
    .min(6, 'Please enter your password (at least 6 characters).')
    .max(128),
});

// ---------------------------------------------------------------------------
// Tutor portal: profile / address / bookings
// ---------------------------------------------------------------------------

const rateTierSchema = z.object({
  gradeLabel: text(120).default(''),
  classMin: z.number().int().min(0).max(20).nullable().default(null),
  classMax: z.number().int().min(0).max(20).nullable().default(null),
  subjects: stringList(40, 120).default([]),
  mode: text(60).default(''),
  modeLabel: text(120).default(''),
  feeInr: money.default(0),
  feeUnit: z.enum(['per_month', 'per_hour']).optional(),
});

const slotSchema = z.object({
  id: text(120).min(1),
  label: text(200).min(1),
  bucket: z.enum(TIMING_BUCKETS),
  days: text(120),
  timeRange: text(120),
  supportedModes: z.array(z.enum(BOOKING_MODES)).max(2),
});

export const tutorProfileBody = z.object({
  name: text(120).min(1, 'Please enter your full name.'),
  phone: optionalText(30),
  headline: text(200),
  qualification: text(300),
  experienceYears: z.number().finite().min(0).max(80),
  levels: z.array(z.enum(STAGE_CODES)).max(STAGE_CODES.length),
  subjects: stringList(60, 160),
  subjectDomains: stringList(20, 80),
  niosSubjectCodes: stringList(80, 40),
  languages: stringList(20, 60),
  deliveryMode: z.enum(DELIVERY_MODES),
  offlineFormat: optionalText(300),
  addressLine1: optionalText(200),
  addressLine2: optionalText(200),
  landmark: optionalText(160),
  area: text(120),
  pincode: text(12),
  city: text(100),
  state: optionalText(100),
  travelRadiusKm: z.number().finite().min(0).max(500).nullable().optional(),
  feeUnit: z.enum(['per_month', 'per_hour']),
  feeMinInr: money.nullable(),
  feeMaxInr: money.nullable(),
  monthlyFeeOnlineInr: nullableMoney,
  monthlyFeeOfflineInr: nullableMoney,
  trialSessionFeeInr: nullableMoney,
  weeklyRecurringFeeInr: nullableMoney,
  hourlyFeeOnlineInr: money,
  hourlyFeeOfflineInr: money.nullable().optional(),
  monthlyPack8SessionsInr: money,
  rates: z.array(rateTierSchema).max(60).default([]),
  bio: text(5000),
  tmaSupport: z.boolean(),
  timingBuckets: z.array(z.enum(TIMING_BUCKETS)).max(TIMING_BUCKETS.length),
  availableSlots: z.array(slotSchema).max(60),
  isActive: z.boolean(),
});

export const tutorAddressBody = z.object({
  addressLine1: text(200).default(''),
  addressLine2: text(200).default(''),
  landmark: text(160).default(''),
  area: text(120).default(''),
  pincode: z
    .string()
    .default('')
    .transform((v) => v.replace(/\D/g, '').slice(0, 6)),
  city: text(100).default(''),
  state: text(100).default(''),
});

export const bookingKeyParams = z.object({
  bookingKey: z.string().trim().min(1).max(120),
});

export const bookingStatusBody = z.object({
  status: z.enum(BOOKING_STATUSES),
});

// ---------------------------------------------------------------------------
// Tutor portal: verification documents
// ---------------------------------------------------------------------------

export const documentCategoryParams = z.object({
  category: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.enum(DOCUMENT_CATEGORIES, { error: 'Invalid document category.' })),
});

export const uploadDocumentQuery = z.object({
  category: z
    .string({ error: 'Invalid document category. Allowed: degree_certificate, id_proof.' })
    .trim()
    .toLowerCase()
    .pipe(
      z.enum(DOCUMENT_CATEGORIES, {
        error: 'Invalid document category. Allowed: degree_certificate, id_proof.',
      })
    ),
  documentType: z
    .string()
    .default('')
    .transform((v) => v.trim().slice(0, 160)),
  fileName: z
    .string()
    .default('')
    .transform((v) => v.trim().slice(0, 400)),
});

export type TutorKeyParams = z.infer<typeof tutorKeyParams>;
export type KidBookingsQuery = z.infer<typeof kidBookingsQuery>;
export type CreateBookingBody = z.infer<typeof createBookingBody>;
export type BookingIdParams = z.infer<typeof bookingIdParams>;
export type UpdateBookingBody = z.infer<typeof updateBookingBody>;
export type RegisterTutorBody = z.infer<typeof registerTutorBody>;
export type LoginTutorBody = z.infer<typeof loginTutorBody>;
export type TutorProfileBody = z.infer<typeof tutorProfileBody>;
export type TutorAddressBody = z.infer<typeof tutorAddressBody>;
export type BookingKeyParams = z.infer<typeof bookingKeyParams>;
export type BookingStatusBody = z.infer<typeof bookingStatusBody>;
export type DocumentCategoryParams = z.infer<typeof documentCategoryParams>;
export type UploadDocumentQuery = z.infer<typeof uploadDocumentQuery>;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];
