import { z } from 'zod';
import { emailSchema, passwordSchema } from '../auth/auth.schemas';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : undefined));

const nullableInt = (min: number, max: number) =>
  z
    .union([z.number(), z.null()])
    .optional()
    .transform((v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null))
    .pipe(z.number().int().min(min).max(max).nullable());

export const ACTIVITY_SECTIONS = ['Class', 'Workshop'] as const;
export const ACTIVITY_DELIVERY_FORMATS = ['In-Person Studio', 'Outdoor Ground', 'Online', 'Hybrid'] as const;
export const ACTIVITY_BOOKING_TYPES = [
  'Trial Session',
  'Single Session',
  'Monthly Enrollment',
  'Workshop Seat',
] as const;

// ---------------------------------------------------------------------------
// Public
// ---------------------------------------------------------------------------

export const providerKeyParams = z.object({
  providerKey: z.string().trim().min(1, 'Provider key is required.').max(120),
});
export type ProviderKeyParams = z.infer<typeof providerKeyParams>;

// ---------------------------------------------------------------------------
// Parent bookings
// ---------------------------------------------------------------------------

export const kidBookingsQuery = z.object({
  kidId: z.string().trim().min(1, 'kidId is required.').max(64),
});
export type KidBookingsQuery = z.infer<typeof kidBookingsQuery>;

export const createBookingBody = z.object({
  /** provider_key of the listing (falls back to `activityId` when absent). */
  providerKey: z.string().trim().max(120).optional(),
  activityId: z.string().trim().max(120).optional(),
  slotId: z.string().trim().min(1, 'Please select a timing slot.').max(160),
  kidId: z.string().trim().min(1, 'kidId is required.').max(64),
  bookedDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'bookedDate must be YYYY-MM-DD.')
    .optional()
    .nullable()
    .or(z.literal('').transform(() => null)),
  seatsBooked: z.coerce.number().int().min(1).max(10).default(1),
  /** Standard booking type, or the label of the chosen provider fee option. */
  bookingType: z.string().trim().min(1).max(80).default('Trial Session'),
  /** Id of the provider fee option chosen by the parent (required when the listing defines fee options). */
  feeStructureId: z.string().trim().max(80).optional(),
  parentNotes: optionalText(1000),
}).refine((b) => Boolean(b.providerKey || b.activityId), {
  message: 'providerKey or activityId is required.',
  path: ['providerKey'],
});
export type CreateBookingBody = z.infer<typeof createBookingBody>;

// ---------------------------------------------------------------------------
// Provider portal auth
// ---------------------------------------------------------------------------

export const registerProviderBody = z.object({
  ownerName: z.string().trim().min(1, 'Please enter the owner / contact person name.').max(120),
  businessName: z.string().trim().max(160).optional().default(''),
  email: emailSchema,
  phone: optionalText(32),
  password: passwordSchema,
  otpCode: z.string().max(16).optional(),
  otpVerificationToken: z.string().max(256).optional(),
});
export type RegisterProviderBody = z.infer<typeof registerProviderBody>;

export const loginProviderBody = z.object({
  email: emailSchema,
  password: passwordSchema,
});
export type LoginProviderBody = z.infer<typeof loginProviderBody>;

// ---------------------------------------------------------------------------
// Provider portal profile & bookings
// ---------------------------------------------------------------------------

const slotSchema = z.object({
  id: z.string().trim().max(160).optional().default(''),
  label: z.string().trim().max(200).optional().default(''),
  days: z.string().trim().max(120).default(''),
  timeRange: z.string().trim().max(120).default(''),
  seatCapacity: z.coerce.number().optional().default(0),
});

const feeStructureSchema = z.object({
  id: z.string().trim().max(80).optional().default(''),
  label: z.string().trim().min(1, 'Each fee option needs a booking type name.').max(80),
  amountInr: z.coerce.number().int().min(0, 'Fee amount cannot be negative.').max(10_000_000),
  unit: z.string().trim().max(40).default('per_session'),
});

export const saveProfileBody = z.object({
  ownerName: z.string().trim().max(120).default(''),
  businessName: z.string().trim().max(160).default(''),
  section: z.enum(ACTIVITY_SECTIONS, { error: 'Section must be Class or Workshop.' }),
  category: z.string().trim().min(1).max(60),
  categoryName: z.string().trim().max(120).default(''),
  offeringTitle: z.string().trim().max(200).default(''),
  specialities: z.string().trim().max(1000).default(''),
  addressLine1: optionalText(200),
  addressLine2: optionalText(200),
  landmark: optionalText(160),
  area: z.string().trim().max(120).default(''),
  pincode: z.string().trim().max(12).default(''),
  city: z.string().trim().max(100).default(''),
  state: optionalText(100),
  phone: optionalText(32),
  phoneAlt: optionalText(32),
  website: optionalText(300),
  instagram: optionalText(200),
  ageMin: nullableInt(0, 99),
  ageMax: nullableInt(0, 99),
  priceMinInr: nullableInt(0, 10_000_000),
  priceMaxInr: nullableInt(0, 10_000_000),
  priceUnit: z.string().trim().max(40).default('per_month'),
  priceNote: optionalText(500),
  schedule: z.string().trim().max(1000).default(''),
  totalSeats: z.coerce.number().default(12),
  availableSlots: z.array(slotSchema).max(30, 'At most 30 timing slots are allowed.').default([]),
  feeStructures: z
    .array(feeStructureSchema)
    .max(20, 'At most 20 fee options are allowed.')
    .default([])
    .refine(
      (items) => new Set(items.map((f) => f.label.toLowerCase())).size === items.length,
      'Fee option names must be unique.'
    ),
  bookingEnabled: z.boolean().default(true),
  trialAvailable: z.boolean().default(true),
  deliveryFormat: z.enum(ACTIVITY_DELIVERY_FORMATS).default('In-Person Studio'),
  isActive: z.boolean().default(true),
});
export type SaveProfileBody = z.infer<typeof saveProfileBody>;

export const bookingKeyParams = z.object({
  bookingKey: z.string().trim().min(1).max(160),
});
export type BookingKeyParams = z.infer<typeof bookingKeyParams>;

export const bookingStatusBody = z.object({
  status: z.enum(['Confirmed', 'Cancelled'], { error: 'Status must be Confirmed or Cancelled.' }),
});
export type BookingStatusBody = z.infer<typeof bookingStatusBody>;

// ---------------------------------------------------------------------------
// Provider portal: identity verification documents
// ---------------------------------------------------------------------------

export const PROVIDER_DOCUMENT_CATEGORIES = ['id_proof'] as const;
export type ProviderDocumentCategory = (typeof PROVIDER_DOCUMENT_CATEGORIES)[number];

export const providerDocumentCategoryParams = z.object({
  category: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.enum(PROVIDER_DOCUMENT_CATEGORIES, { error: 'Invalid document category. Allowed: id_proof.' })),
});
export type ProviderDocumentCategoryParams = z.infer<typeof providerDocumentCategoryParams>;

export const providerUploadDocumentQuery = z.object({
  category: z
    .string()
    .default('id_proof')
    .transform((v) => v.trim().toLowerCase())
    .pipe(z.enum(PROVIDER_DOCUMENT_CATEGORIES, { error: 'Invalid document category. Allowed: id_proof.' })),
  documentType: z
    .string()
    .default('')
    .transform((v) => v.trim().slice(0, 160)),
  fileName: z
    .string()
    .default('')
    .transform((v) => v.trim().slice(0, 400)),
});
export type ProviderUploadDocumentQuery = z.infer<typeof providerUploadDocumentQuery>;
