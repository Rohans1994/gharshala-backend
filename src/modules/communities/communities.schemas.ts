import { z } from 'zod';

export const circleIdParams = z.object({
  circleId: z.uuid({ error: 'A valid circle ID is required.' }),
});

const radiusKm = z.coerce
  .number({ error: 'Radius must be a number of kilometres.' })
  .min(1, { error: 'Radius must be at least 1 km.' })
  .max(50, { error: 'Radius can be at most 50 km.' })
  .transform((v) => Math.round(v * 10) / 10);

/** POST /admin/circles/plan and /admin/circles/generate */
export const planCirclesBody = z.object({
  radiusKm: radiusKm.default(10),
  minFamilies: z.coerce
    .number()
    .int()
    .min(1, { error: 'At least 1 family is needed for a circle.' })
    .max(500)
    .default(3),
});

/** PATCH /admin/circles/:circleId */
export const updateCircleBody = z
  .object({
    name: z.string().trim().min(3, { error: 'Name must be at least 3 characters.' }).max(120).optional(),
    description: z
      .string()
      .trim()
      .max(2000)
      .transform((v) => (v === '' ? null : v))
      .nullable()
      .optional(),
    status: z.enum(['proposed', 'active', 'paused', 'archived'], { error: 'Invalid circle status.' }).optional(),
    joinPolicy: z.enum(['open_nearby', 'request'], { error: 'Invalid join policy.' }).optional(),
    radiusKm: radiusKm.optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), { error: 'Nothing to update.' });

/** /admin/circles/:circleId/members/:memberId */
export const circleMemberParams = z.object({
  circleId: z.uuid({ error: 'A valid circle ID is required.' }),
  memberId: z.uuid({ error: 'A valid member ID is required.' }),
});

/** POST /admin/circles/:circleId/members/:memberId */
export const memberActionBody = z.object({
  action: z.enum(['approve', 'reject', 'remove', 'restore', 'make_host', 'make_member'], {
    error: 'Invalid member action.',
  }),
  note: z
    .string()
    .trim()
    .max(500)
    .transform((v) => (v === '' ? undefined : v))
    .optional(),
});

export type CircleIdParams = z.infer<typeof circleIdParams>;
export type CircleMemberParams = z.infer<typeof circleMemberParams>;
export type MemberActionBody = z.infer<typeof memberActionBody>;
export type PlanCirclesBody = z.infer<typeof planCirclesBody>;
export type UpdateCircleBody = z.infer<typeof updateCircleBody>;
