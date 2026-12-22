import { z } from 'zod';
import { STAGE_CODES } from '../lessons/lessons.types';

const id = z.guid('Invalid id.');

export const kidParams = z.object({ kidId: id });
export const subjectParams = z.object({ kidId: id, subjectId: id });
export const chapterParams = z.object({ kidId: id, subjectId: id, chapterNumber: z.coerce.number().int().min(1).max(20) });

const generationFields = {
  stageCode: z.enum(STAGE_CODES),
  childAgeYears: z.coerce.number().int().min(3).max(20).nullish(),
  targetWeeks: z.coerce.number().int().min(4).max(80),
  sessionsPerWeek: z.coerce.number().int().min(1).max(10).default(2),
  sessionMinutes: z.coerce.number().int().min(10).max(90).nullish(),
  otherSubjects: z.array(z.string().trim().min(1).max(80)).max(15).optional(),
  budgetBand: z.string().trim().max(40).nullish(),
};

/** Ensure a curriculum exists for a custom subject (starts generation when new). */
export const ensureSubjectBody = z.object({
  name: z.string().trim().min(1).max(80),
  ...generationFields,
});
export type EnsureSubjectBody = z.infer<typeof ensureSubjectBody>;

/** Regenerate: optionally with updated inputs (e.g. the plan's target weeks changed). */
export const regenerateBody = z.object(generationFields).partial().default({});
export type RegenerateBody = z.infer<typeof regenerateBody>;

const projectEdit = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    steps: z.array(z.string().trim().min(1).max(300)).min(1).max(8).optional(),
    materials: z.array(z.string().trim().min(1).max(100)).max(12).optional(),
    outcome: z.string().trim().max(400).optional(),
  })
  .strict();

/** Parent edit of one chapter; at least one field. */
export const editChapterBody = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    summary: z.string().trim().max(500).optional(),
    learningGoals: z.array(z.string().trim().min(1).max(200)).min(1).max(5).optional(),
    project: projectEdit.optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: 'Nothing to change.' });
export type EditChapterBody = z.infer<typeof editChapterBody>;
