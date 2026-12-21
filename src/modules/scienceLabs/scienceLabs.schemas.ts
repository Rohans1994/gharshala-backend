import { z } from 'zod';

export const LAB_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const listLabsQuery = z.object({
  stageCode: z.enum(['LEVEL_A', 'LEVEL_B', 'LEVEL_C', 'SECONDARY_10']).optional(),
});

export const labParams = z.object({
  slug: z.string().max(60).regex(LAB_SLUG, { error: 'Experiment not found.' }),
});

export const howToParams = labParams.extend({
  language: z.string().regex(/^[a-z]{2}$/, { error: 'Language must be a 2-letter code such as en or hi.' }),
});

/** Small flat objects only: what the child chose and what happened. */
const smallRecord = z
  .record(z.string().max(40), z.union([z.string().max(80), z.number().finite(), z.boolean(), z.null()]))
  .refine((r) => Object.keys(r).length <= 12, { error: 'Too many fields.' });

export const createAttemptBody = z.object({
  kidId: z.uuid({ error: 'Child profile not found.' }),
  mode: z.enum(['test', 'challenge']),
  input: smallRecord.default({}),
  outcome: smallRecord.default({}),
  correct: z.boolean().nullable().optional(),
});

export const progressQuery = z.object({
  kidId: z.uuid({ error: 'Child profile not found.' }),
});

export type ListLabsQuery = z.infer<typeof listLabsQuery>;
export type CreateAttemptBody = z.infer<typeof createAttemptBody>;
export type ProgressQuery = z.infer<typeof progressQuery>;
