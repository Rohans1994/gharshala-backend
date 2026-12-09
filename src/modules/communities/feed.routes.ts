/**
 * Circle feed + safety routes for parents, mounted inside the parents router at `/api/v1/parents`.
 * All routes need a parent token; reading needs active membership, writing additionally needs a
 * verified ID and accepted community guidelines (see feedRules.ts).
 *
 *   POST   /me/community-guidelines/accept                         Accept the community guidelines
 *   GET    /me/circles/:circleId/feed?before=<iso>                 Posts (pinned first) with comments
 *   POST   /me/circles/:circleId/photos                            Raw JPEG/PNG/WebP (<= 5 MB) -> { photoPath }
 *   POST   /me/circles/:circleId/posts                             { body, photoPath? }            (201)
 *   PATCH  /me/circles/:circleId/posts/:postId                     { body }  (author)
 *   DELETE /me/circles/:circleId/posts/:postId                     (author)
 *   POST   /me/circles/:circleId/posts/:postId/pin                 { pinned }  (host)
 *   POST   /me/circles/:circleId/posts/:postId/moderate            { action: remove|restore, reason? }  (host)
 *   POST   /me/circles/:circleId/posts/:postId/comments            { body }                         (201)
 *   PATCH  /me/circles/:circleId/posts/:postId/comments/:commentId { body }  (author)
 *   DELETE /me/circles/:circleId/posts/:postId/comments/:commentId (author)
 *   POST   /me/circles/:circleId/posts/:postId/comments/:commentId/moderate  (host)
 *   POST   /me/circles/:circleId/reports                           { targetType, targetId, reason, details? } (201)
 *
 *   Meetups (hosts organise at public places; members RSVP with children count, waitlist when full)
 *   GET    /me/meetups                                             Upcoming meetups I'm going to / waiting for
 *   GET    /me/circles/:circleId/meetups?scope=upcoming|past
 *   POST   /me/circles/:circleId/meetups                           (host)                            (201)
 *   PATCH  /me/circles/:circleId/meetups/:meetupId                 (organiser / host)
 *   POST   /me/circles/:circleId/meetups/:meetupId/cancel          { reason? }  (organiser / host)
 *   POST   /me/circles/:circleId/meetups/:meetupId/rsvp            { status: going|not_going, childrenCount }
 *
 *   Members directory + notifications
 *   GET    /me/circles/:circleId/members                           Members (first name, area, levels), any member
 *   GET    /me/notifications?before=<iso>                          { items, unreadCount, nextCursor }
 *   GET    /me/notifications/unread-count                          { unreadCount }
 *   POST   /me/notifications/read                                  { ids?: uuid[], all?: true }
 *
 *   Host tools (no member removal)
 *   GET    /me/circles/:circleId/host                              Members + pending join requests
 *   POST   /me/circles/:circleId/host/requests/:memberId           { action: approve|reject }
 *   PUT    /me/circles/:circleId/host/description                  { description }
 *
 * Post / comment / moderation responses are `{ postId, post }` (post = null when no longer visible).
 */
import express, { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { validate } from '../../middleware/validate';
import * as c from './feed.controller';
import {
  cancelMeetupBody,
  createMeetupBody,
  hostDecisionBody,
  markReadBody,
  notificationsQuery,
  hostDescriptionBody,
  hostRequestParams,
  meetupListQuery,
  meetupParams,
  rsvpBody,
  updateMeetupBody,
  circleParams,
  commentParams,
  createCommentBody,
  createPostBody,
  feedQuery,
  moderateBody,
  pinBody,
  postParams,
  reportBody,
  updateTextBody,
} from './feed.schemas';
import { POST_PHOTO_MAX_BYTES, POST_PHOTO_MIME_TYPES } from './feed.service';

const router = Router();
const parent = authenticate('parent');

router.post('/me/community-guidelines/accept', parent, c.acceptGuidelines);

router.get('/me/circles/:circleId/feed', parent, validate({ params: circleParams, query: feedQuery }), c.getFeed);
router.post(
  '/me/circles/:circleId/photos',
  parent,
  express.raw({ type: POST_PHOTO_MIME_TYPES, limit: POST_PHOTO_MAX_BYTES }),
  validate({ params: circleParams }),
  c.uploadPhoto
);
router.post('/me/circles/:circleId/posts', parent, validate({ params: circleParams, body: createPostBody }), c.createPost);
router.patch('/me/circles/:circleId/posts/:postId', parent, validate({ params: postParams, body: updateTextBody }), c.updatePost);
router.delete('/me/circles/:circleId/posts/:postId', parent, validate({ params: postParams }), c.deletePost);
router.post('/me/circles/:circleId/posts/:postId/pin', parent, validate({ params: postParams, body: pinBody }), c.pinPost);
router.post(
  '/me/circles/:circleId/posts/:postId/moderate',
  parent,
  validate({ params: postParams, body: moderateBody }),
  c.moderatePost
);
router.post(
  '/me/circles/:circleId/posts/:postId/comments',
  parent,
  validate({ params: postParams, body: createCommentBody }),
  c.createComment
);
router.patch(
  '/me/circles/:circleId/posts/:postId/comments/:commentId',
  parent,
  validate({ params: commentParams, body: updateTextBody }),
  c.updateComment
);
router.delete(
  '/me/circles/:circleId/posts/:postId/comments/:commentId',
  parent,
  validate({ params: commentParams }),
  c.deleteComment
);
router.post(
  '/me/circles/:circleId/posts/:postId/comments/:commentId/moderate',
  parent,
  validate({ params: commentParams, body: moderateBody }),
  c.moderateComment
);
router.post('/me/circles/:circleId/reports', parent, validate({ params: circleParams, body: reportBody }), c.report);

router.get('/me/meetups', parent, c.myMeetups);
router.get('/me/circles/:circleId/meetups', parent, validate({ params: circleParams, query: meetupListQuery }), c.listMeetups);
router.post('/me/circles/:circleId/meetups', parent, validate({ params: circleParams, body: createMeetupBody }), c.createMeetup);
router.patch(
  '/me/circles/:circleId/meetups/:meetupId',
  parent,
  validate({ params: meetupParams, body: updateMeetupBody }),
  c.updateMeetup
);
router.post(
  '/me/circles/:circleId/meetups/:meetupId/cancel',
  parent,
  validate({ params: meetupParams, body: cancelMeetupBody }),
  c.cancelMeetup
);
router.post('/me/circles/:circleId/meetups/:meetupId/rsvp', parent, validate({ params: meetupParams, body: rsvpBody }), c.rsvpMeetup);

router.get('/me/circles/:circleId/members', parent, validate({ params: circleParams }), c.circleMembers);
router.get('/me/notifications', parent, validate({ query: notificationsQuery }), c.listNotifications);
router.get('/me/notifications/unread-count', parent, c.unreadNotifications);
router.post('/me/notifications/read', parent, validate({ body: markReadBody }), c.markNotificationsRead);

router.get('/me/circles/:circleId/host', parent, validate({ params: circleParams }), c.hostCircle);
router.post(
  '/me/circles/:circleId/host/requests/:memberId',
  parent,
  validate({ params: hostRequestParams, body: hostDecisionBody }),
  c.hostDecide
);
router.put(
  '/me/circles/:circleId/host/description',
  parent,
  validate({ params: circleParams, body: hostDescriptionBody }),
  c.hostDescription
);


export default router;
