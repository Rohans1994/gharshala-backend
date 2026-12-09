import { z } from 'zod';
import { emailSchema } from '../auth/auth.schemas';

export const WAITLIST_CHILD_STAGES = ['LEVEL_A', 'LEVEL_B', 'LEVEL_C', 'SECONDARY_10', 'NOT_SURE'] as const;

/**
 * Features a parent can say they want to explore. Keep in sync with
 * gharshala-ui/src/lib/api/waitlist.ts (WAITLIST_FEATURES).
 */
export const WAITLIST_FEATURES = [
  'weekly_timetable',
  'nios_lessons',
  'weekend_projects',
  'create_tests',
  'progress_reports',
  'parent_videos',
  'kid_videos',
  'community',
  'study_material_exchange',
  'book_tutors',
  'book_activities',
  'readiness_check',
  'curriculum_map',
  'nios_admission_guidance',
  'nios_centres',
] as const;

/** Indian PIN code: 6 digits, first digit 1-9. Spaces are ignored ("400 053"). */
export const pincodeSchema = z
  .string({ error: 'PIN code is required.' })
  .transform((v) => v.replace(/\s+/g, ''))
  .pipe(z.string().regex(/^[1-9][0-9]{5}$/, { error: 'Please enter a valid 6-digit PIN code.' }));

export const joinWaitlistBody = z.object({
  email: emailSchema,
  pincode: pincodeSchema,
  childStage: z.enum(WAITLIST_CHILD_STAGES, { error: 'Please choose a valid stage.' }).optional(),
  interestedFeatures: z
    .array(z.enum(WAITLIST_FEATURES, { error: 'Please choose features from the list.' }))
    .max(WAITLIST_FEATURES.length)
    .transform((features) => [...new Set(features)])
    .optional(),
  /** Honeypot: hidden from people, filled in by bots. Must stay empty. */
  website: z.string().max(200).optional(),
});

export type JoinWaitlistBody = z.infer<typeof joinWaitlistBody>;
