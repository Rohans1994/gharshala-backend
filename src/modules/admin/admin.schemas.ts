import { z } from 'zod';
import { emailSchema } from '../auth/auth.schemas';

const uuidSchema = (message: string) => z.uuid({ error: message });

/** Optional trimmed text; empty strings become `null`. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

const adminPasswordSchema = z
  .string({ error: 'Admin password is required.' })
  .trim()
  .min(8, 'Admin password must be between 8 and 128 characters.')
  .max(128, 'Admin password must be between 8 and 128 characters.');

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export const bootstrapBody = z.object({
  fullName: z
    .string({ error: 'Admin full name is required.' })
    .trim()
    .min(1, 'Admin full name is required.')
    .max(120),
  email: z
    .string({ error: 'A valid admin email address is required.' })
    .trim()
    .toLowerCase()
    .pipe(z.email({ error: 'A valid admin email address is required.' })),
  password: adminPasswordSchema,
  bootstrapPasscode: z.string().trim().max(256).optional().default(''),
});

export const loginBody = z.object({
  email: z
    .string({ error: 'Please enter both your admin email and password.' })
    .trim()
    .min(1, 'Please enter both your admin email and password.')
    .pipe(emailSchema),
  password: z
    .string({ error: 'Please enter both your admin email and password.' })
    .trim()
    .min(1, 'Please enter both your admin email and password.')
    .max(128),
});

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

export const verifyTutorBody = z
  .object({
    tutorAccountId: uuidSchema('Invalid tutor account ID.').nullish().transform((v) => v ?? null),
    tutorKey: z.string().trim().max(200).optional().default(''),
    verified: z.boolean({ error: '`verified` must be true or false.' }),
    notes: optionalText(2000),
    documentId: uuidSchema('Invalid verification document ID.').nullish().transform((v) => v ?? null),
    documentStatus: z
      .enum(['verified', 'rejected', 'pending'])
      .nullish()
      .transform((v) => v ?? null),
  })
  .refine((b) => Boolean(b.tutorKey) || Boolean(b.tutorAccountId), {
    message: 'Tutor identifier is required.',
    path: ['tutorKey'],
  });

export const providerIdParams = z.object({
  providerId: uuidSchema('Activity provider ID is required.'),
});

export const verifyProviderBody = z.object({
  verified: z.boolean({ error: '`verified` must be true or false.' }),
  notes: optionalText(2000),
});

export const providerDocumentParams = z.object({
  providerId: uuidSchema('Activity provider ID is required.'),
  documentId: uuidSchema('A valid verification document ID is required.'),
});

export const reviewProviderDocumentBody = z.object({
  status: z.enum(['verified', 'rejected'], { error: 'Status must be verified or rejected.' }),
  notes: optionalText(2000),
});

// ---------------------------------------------------------------------------
// Moderation
// ---------------------------------------------------------------------------

export const entityStatusParams = z.object({
  entityType: z.enum(['parent', 'tutor', 'activity_provider'], { error: 'Invalid entity type.' }),
  entityId: z.string().trim().min(1, 'Entity ID is required.').max(200),
});

export const entityStatusBody = z.object({
  action: z.enum(['block', 'unblock', 'soft_delete', 'restore'], {
    error: 'Invalid moderation action.',
  }),
  reason: optionalText(1000),
});

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

export const createNotificationBody = z
  .object({
    recipientRole: z.enum(['parent', 'tutor', 'activity_provider', 'all'], {
      error: 'Invalid recipient role.',
    }),
    targetScope: z.enum(['specific', 'all'], { error: 'Invalid target scope.' }),
    targetEntityId: optionalText(200),
    targetEntityLabel: optionalText(300),
    title: z
      .string({ error: 'Notification title and message are required.' })
      .trim()
      .min(1, 'Notification title and message are required.')
      .max(200),
    message: z
      .string({ error: 'Notification title and message are required.' })
      .trim()
      .min(1, 'Notification title and message are required.')
      .max(5000),
    priority: z
      .string()
      .optional()
      .transform((v) => (v === 'important' || v === 'urgent' ? v : 'info')),
  })
  .refine((b) => b.targetScope !== 'specific' || Boolean(b.targetEntityId), {
    message: 'Please select a specific recipient.',
    path: ['targetEntityId'],
  });

export const notificationIdParams = z.object({
  notificationId: uuidSchema('Valid notification ID is required.'),
});

export const documentIdParams = z.object({
  documentId: uuidSchema('A valid verification document ID is required.'),
});

export const parentIdParams = z.object({
  parentId: uuidSchema('Parent ID is required.'),
});

export const verifyParentBody = z.object({
  verified: z.boolean({ error: '`verified` must be true or false.' }),
  notes: optionalText(2000),
});

export const parentDocumentParams = z.object({
  parentId: uuidSchema('Parent ID is required.'),
  documentId: uuidSchema('A valid verification document ID is required.'),
});

export const reviewParentDocumentBody = z.object({
  status: z.enum(['verified', 'rejected'], { error: 'Status must be verified or rejected.' }),
  notes: optionalText(2000),
});

export type BootstrapBody = z.infer<typeof bootstrapBody>;
export type LoginBody = z.infer<typeof loginBody>;
export type VerifyTutorBody = z.infer<typeof verifyTutorBody>;
export type ProviderIdParams = z.infer<typeof providerIdParams>;
export type VerifyProviderBody = z.infer<typeof verifyProviderBody>;
export type ProviderDocumentParams = z.infer<typeof providerDocumentParams>;
export type ReviewProviderDocumentBody = z.infer<typeof reviewProviderDocumentBody>;
export type EntityStatusParams = z.infer<typeof entityStatusParams>;
export type EntityStatusBody = z.infer<typeof entityStatusBody>;
export type CreateNotificationBody = z.infer<typeof createNotificationBody>;
export type NotificationIdParams = z.infer<typeof notificationIdParams>;
export type DocumentIdParams = z.infer<typeof documentIdParams>;
export type ParentIdParams = z.infer<typeof parentIdParams>;
export type VerifyParentBody = z.infer<typeof verifyParentBody>;
export type ParentDocumentParams = z.infer<typeof parentDocumentParams>;
export type ReviewParentDocumentBody = z.infer<typeof reviewParentDocumentBody>;
