import { z } from 'zod';

export const listLessonVideosQuery = z.object({
  stageCode: z.enum(['LEVEL_A', 'LEVEL_B', 'LEVEL_C', 'SECONDARY_10']),
  language: z.string().regex(/^[a-z]{2}$/).default('en'),
});

export const lessonVideoParams = z.object({ videoId: z.uuid({ error: 'Video not found.' }) });

export type ListLessonVideosQuery = z.infer<typeof listLessonVideosQuery>;
