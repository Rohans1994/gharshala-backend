import { z } from 'zod';
import { STAGE_CODES } from './lessons.types';

const id = z.guid('Invalid id.');
const stageCode = z.enum(STAGE_CODES);
const subjectCode = z.string().trim().min(1).max(60);
const subjectName = z.string().trim().min(1).max(200);
const lessonTitle = z.string().trim().min(1).max(300);
const lessonNumber = z.coerce.number().int().min(1).max(1000);
const clampedDuration = z.coerce
  .number()
  .finite()
  .transform((v) => Math.max(5, Math.min(180, Math.round(v || 30))));

const MAX_ANSWER_KEYS = 100;
const boundedRecord = <T extends z.ZodType>(value: T) =>
  z
    .record(z.string().max(120), value)
    .refine((r) => Object.keys(r).length <= MAX_ANSWER_KEYS, { message: 'Too many answers.' });

export const kidParams = z.object({ kidId: id });
export const testParams = z.object({ testId: id });
export const attemptParams = z.object({ attemptId: id });

export const listTestsQuery = z.object({
  stageCode,
  kidId: id.optional(),
});
export type ListTestsQuery = z.infer<typeof listTestsQuery>;

export const createTestBody = z.object({
  stageCode,
  subjectCode,
  subjectName,
  lessonNumber,
  lessonTitle,
  durationMinutes: clampedDuration.default(30),
  kidId: id,
  forceNewSet: z.boolean().optional().default(false),
  targetSetNumber: z.coerce.number().int().min(1).max(1000).optional(),
});
export type CreateTestBody = z.infer<typeof createTestBody>;

export const updateTestBody = z.object({ durationMinutes: clampedDuration });
export type UpdateTestBody = z.infer<typeof updateTestBody>;

export const deleteLessonTestsQuery = z.object({
  stageCode,
  subjectCode,
  lessonNumber,
  kidId: id.optional(),
});
export type DeleteLessonTestsQuery = z.infer<typeof deleteLessonTestsQuery>;

export const createAttemptBody = z.object({
  testId: id,
  selectedMcqOptions: boundedRecord(z.number().int().min(0).max(3).nullable()).default({}),
  writtenResponses: boundedRecord(z.string().max(5000)).default({}),
  startedAt: z
    .string()
    .max(64)
    .refine((v) => !Number.isNaN(new Date(v).getTime()), { message: 'Invalid startedAt.' }),
  timeSpentSeconds: z.coerce.number().finite().min(0).max(7 * 24 * 3600),
  endedBy: z.enum(['kid_submitted', 'parent_ended', 'timer_expired']).default('kid_submitted'),
  retestMode: z.enum(['initial', 'same_set', 'new_set']).default('initial'),
  /** Timer actually used for this sitting (the test window may override the stored duration). */
  durationMinutes: clampedDuration.optional(),
});
export type CreateAttemptBody = z.infer<typeof createAttemptBody>;

export const progressQuery = z.object({ stageCode });
export type ProgressQuery = z.infer<typeof progressQuery>;

export const upsertProgressBody = z.object({
  stageCode,
  subjectCode,
  subjectName: z.string().trim().max(200).default(''),
  lessonNumber,
  lessonTitle: z.string().trim().max(300).default(''),
  isCompleted: z.boolean().optional().default(true),
  completedAt: z
    .string()
    .max(64)
    .refine((v) => !Number.isNaN(new Date(v).getTime()), { message: 'Invalid completedAt.' })
    .nullish(),
});
export type UpsertProgressBody = z.infer<typeof upsertProgressBody>;

export const deleteProgressQuery = z.object({ stageCode, subjectCode, lessonNumber });
export type DeleteProgressQuery = z.infer<typeof deleteProgressQuery>;

export const activeWeekBody = z.object({
  weekNumber: z.coerce
    .number()
    .finite()
    // Up to 80: missed days moved to the next study days can extend a 52-week plan.
    .transform((v) => Math.max(1, Math.min(80, Math.round(v || 1)))),
});
export type ActiveWeekBody = z.infer<typeof activeWeekBody>;

export const MISSED_DAY_CHOICES = ['weekend', 'next_week'] as const;
const weekdaySchema = z.enum(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], { error: 'Choose a weekday (Mon–Fri).' });
const planWeekSchema = z.coerce.number().int().min(1).max(80);

export const missedDayBody = z.object({
  weekNumber: planWeekSchema,
  day: weekdaySchema,
  choice: z.enum(MISSED_DAY_CHOICES, { error: 'Choose weekend or next_week.' }),
});
export type MissedDayBody = z.infer<typeof missedDayBody>;

export const missedDayParams = z.object({ kidId: id, weekNumber: planWeekSchema, day: weekdaySchema });
export type MissedDayParams = z.infer<typeof missedDayParams>;
