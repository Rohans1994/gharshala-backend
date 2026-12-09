import { z } from 'zod';
import { REPORT_REASONS } from './feedRules';

const uuid = (label: string) => z.uuid({ error: `A valid ${label} ID is required.` });

export const circleParams = z.object({ circleId: uuid('circle') });
export const postParams = z.object({ circleId: uuid('circle'), postId: uuid('post') });
export const commentParams = z.object({ circleId: uuid('circle'), postId: uuid('post'), commentId: uuid('comment') });

export const feedQuery = z.object({
  before: z.iso.datetime({ offset: true, error: 'Invalid page cursor.' }).optional(),
});

// Lengths are checked precisely (after cleaning) by the service; these only cap payload size.
const text = (max: number) => z.string({ error: 'Text is required.' }).max(max * 2, { error: 'This is too long.' });

export const createPostBody = z.object({
  body: text(4000),
  photoPath: z.string().max(200).optional(),
});
export const updateTextBody = z.object({ body: text(4000) });
export const createCommentBody = z.object({ body: text(2000) });
export const pinBody = z.object({ pinned: z.boolean({ error: 'pinned must be true or false.' }) });
export const moderateBody = z.object({
  action: z.enum(['remove', 'restore'], { error: 'Invalid moderation action.' }),
  reason: z.string().trim().max(300).optional(),
});

export const reportBody = z.object({
  targetType: z.enum(['post', 'comment', 'member', 'meetup'], { error: 'Invalid report target.' }),
  targetId: uuid('target'),
  reason: z.enum(REPORT_REASONS, { error: 'Please choose a reason.' }),
  details: z.string().max(2000).optional(),
});

export const adminReportsQuery = z.object({
  status: z.enum(['open', 'resolved']).default('open'),
});
export const adminReportActionBody = z.object({
  targetType: z.enum(['post', 'comment', 'member', 'meetup']),
  targetId: uuid('target'),
  action: z.enum(['dismiss', 'remove_content', 'restore_content', 'remove_member'], { error: 'Invalid action.' }),
  note: z
    .string()
    .trim()
    .max(500)
    .transform((v) => (v === '' ? undefined : v))
    .optional(),
});

// ---- Meetups ------------------------------------------------------------------------------
export const meetupParams = z.object({ circleId: uuid('circle'), meetupId: uuid('meetup') });
export const meetupListQuery = z.object({ scope: z.enum(['upcoming', 'past']).default('upcoming') });

const meetupFields = {
  title: z.string().max(240),
  description: z.string().max(4000).nullable().optional(),
  startsAt: z.iso.datetime({ offset: true, error: 'Please choose a valid date and time.' }),
  durationMinutes: z.coerce.number().int(),
  venueType: z.string().max(40),
  venueName: z.string().max(240),
  venueArea: z.string().max(240),
  venueAddress: z.string().max(600).nullable().optional(),
  publicPlaceConfirmed: z.boolean(),
  stages: z.array(z.string().max(20)).max(5).optional(),
  maxFamilies: z.coerce.number().int(),
  whatToBring: z.string().max(1000).nullable().optional(),
};
export const createMeetupBody = z.object({
  ...meetupFields,
  organiserChildren: z.coerce.number().int().min(0).max(10).optional(),
});
export const updateMeetupBody = z.object(meetupFields);
export const cancelMeetupBody = z.object({ reason: z.string().trim().max(300).optional() });
export const rsvpBody = z.object({
  status: z.enum(['going', 'not_going'], { error: 'Invalid RSVP.' }),
  childrenCount: z.coerce.number().int().min(0, { error: 'Children must be 0 to 10.' }).max(10, { error: 'Children must be 0 to 10.' }),
});

// ---- Host tools ---------------------------------------------------------------------------
export const hostRequestParams = z.object({ circleId: uuid('circle'), memberId: uuid('member') });
export const hostDecisionBody = z.object({ action: z.enum(['approve', 'reject'], { error: 'Invalid action.' }) });
export const hostDescriptionBody = z.object({ description: z.string().max(4000) });

export type MeetupParams = z.infer<typeof meetupParams>;
export type MeetupListQuery = z.infer<typeof meetupListQuery>;
export type CreateMeetupBody = z.infer<typeof createMeetupBody>;
export type UpdateMeetupBody = z.infer<typeof updateMeetupBody>;
export type CancelMeetupBody = z.infer<typeof cancelMeetupBody>;
export type RsvpBody = z.infer<typeof rsvpBody>;
export type HostRequestParams = z.infer<typeof hostRequestParams>;
export type HostDecisionBody = z.infer<typeof hostDecisionBody>;
export type HostDescriptionBody = z.infer<typeof hostDescriptionBody>;

// ---- Notifications --------------------------------------------------------------------------
export const notificationsQuery = z.object({
  before: z.iso.datetime({ offset: true, error: 'Invalid page cursor.' }).optional(),
});
export const markReadBody = z
  .object({
    ids: z.array(uuid('notification')).max(100).optional(),
    all: z.boolean().optional(),
  })
  .refine((b) => b.all === true || (b.ids && b.ids.length > 0), { error: 'Nothing to mark as read.' });

// ---- Admin: circle content -------------------------------------------------------------------
export const adminPostParams = z.object({ circleId: uuid('circle'), postId: uuid('post') });
export const adminCommentParams = z.object({ circleId: uuid('circle'), postId: uuid('post'), commentId: uuid('comment') });
export const adminMeetupParams = z.object({ circleId: uuid('circle'), meetupId: uuid('meetup') });
export const adminContentQuery = z.object({
  before: z.iso.datetime({ offset: true, error: 'Invalid page cursor.' }).optional(),
});
const adminNote = z
  .string()
  .trim()
  .max(300)
  .transform((v) => (v === '' ? undefined : v))
  .optional();
export const adminModerateBody = z.object({ action: z.enum(['remove', 'restore'], { error: 'Invalid action.' }), note: adminNote });
export const adminMeetupStatusBody = z.object({ action: z.enum(['cancel', 'reinstate'], { error: 'Invalid action.' }), reason: adminNote });

export type NotificationsQuery = z.infer<typeof notificationsQuery>;
export type MarkReadBody = z.infer<typeof markReadBody>;
export type AdminPostParams = z.infer<typeof adminPostParams>;
export type AdminCommentParams = z.infer<typeof adminCommentParams>;
export type AdminMeetupParams = z.infer<typeof adminMeetupParams>;
export type AdminContentQuery = z.infer<typeof adminContentQuery>;
export type AdminModerateBody = z.infer<typeof adminModerateBody>;
export type AdminMeetupStatusBody = z.infer<typeof adminMeetupStatusBody>;

export type CircleParams = z.infer<typeof circleParams>;
export type PostParams = z.infer<typeof postParams>;
export type CommentParams = z.infer<typeof commentParams>;
export type FeedQuery = z.infer<typeof feedQuery>;
export type CreatePostBody = z.infer<typeof createPostBody>;
export type UpdateTextBody = z.infer<typeof updateTextBody>;
export type CreateCommentBody = z.infer<typeof createCommentBody>;
export type PinBody = z.infer<typeof pinBody>;
export type ModerateBody = z.infer<typeof moderateBody>;
export type ReportBody = z.infer<typeof reportBody>;
export type AdminReportsQuery = z.infer<typeof adminReportsQuery>;
export type AdminReportActionBody = z.infer<typeof adminReportActionBody>;
