import { z } from 'zod';

export const subjectProjectsQuery = z.object({
  stageCode: z.enum(['LEVEL_A', 'LEVEL_B', 'LEVEL_C', 'SECONDARY_10']).optional(),
});
export type SubjectProjectsQuery = z.infer<typeof subjectProjectsQuery>;

export const pincodeParams = z.object({
  pincode: z.string().trim().regex(/^\d{6}$/, 'Please enter a valid 6-digit Indian PIN code.'),
});
export type PincodeParams = z.infer<typeof pincodeParams>;
