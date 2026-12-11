import { z } from 'zod';
import { emailSchema } from '../auth/auth.schemas';

const dateSchema = z
  .string({ error: 'Please choose a date.' })
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Please choose a valid date.' });

/**
 * Indian mobile number. Spaces, dashes, dots and brackets are ignored, and a +91 / 91 / 0
 * prefix is accepted. Stored as +91XXXXXXXXXX.
 */
export const indianMobileSchema = z
  .string({ error: 'Phone number is required.' })
  .transform((v) => v.replace(/[\s\-().]/g, ''))
  .transform((v) => v.replace(/^(\+91|0091|91(?=\d{10}$)|0(?=\d{10}$))/, ''))
  .pipe(z.string().regex(/^[6-9]\d{9}$/, { error: 'Please enter a valid 10-digit Indian mobile number.' }))
  .transform((v) => `+91${v}`);

export const slotsQuery = z.object({ date: dateSchema });

export const createDemoBookingBody = z.object({
  name: z
    .string({ error: 'Name is required.' })
    .trim()
    .min(2, { error: 'Please enter your name.' })
    .max(100, { error: 'Name is too long.' }),
  email: emailSchema,
  phone: indianMobileSchema,
  date: dateSchema,
  time: z.string({ error: 'Please choose a time slot.' }).regex(/^\d{2}:\d{2}$/, { error: 'Please choose a time slot.' }),
  /** Honeypot: hidden from people, filled in by bots. Must stay empty. */
  website: z.string().max(200).optional(),
});

export type SlotsQuery = z.infer<typeof slotsQuery>;
export type CreateDemoBookingBody = z.infer<typeof createDemoBookingBody>;
