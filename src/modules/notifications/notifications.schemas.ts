import { z } from 'zod';

export const notificationIdParams = z.object({
  notificationId: z.uuid({ error: 'Valid notification ID is required.' }),
});

export type NotificationIdParams = z.infer<typeof notificationIdParams>;
