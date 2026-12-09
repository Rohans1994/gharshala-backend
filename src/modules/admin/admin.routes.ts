/**
 * Admin portal routes, mounted at /api/v1/admin.
 *
 *   GET    /bootstrap-status                                 public          Whether any admin exists + whether a setup passcode is required
 *   POST   /bootstrap                                        public (rate)   Create the first super_admin (ADMIN_BOOTSTRAP_PASSCODE) -> { session }
 *   POST   /auth/login                                       public (rate)   Admin email/password login -> { session } (sessionToken = JWT)
 *   POST   /auth/logout                                      admin           Revoke the DB admin session (204)
 *   GET    /snapshot                                         admin           Full console snapshot: parents, tutors, providers, notifications
 *   POST   /tutors/verification                              admin           Verify / reject a tutor (optionally a single KYC document)
 *   POST   /activity-providers/:providerId/verification      admin           Verify / un-verify an activity provider
 *   POST   /activity-providers/:providerId/documents/:documentId/review
 *                                                            admin           Approve / reject a provider ID document (sets the Verified tick)
 *   POST   /parents/:parentId/verification                   admin           Verify / revoke a parent account
 *   POST   /parents/:parentId/documents/:documentId/review   admin           Approve / reject a parent ID document (verifies the parent)
 *   GET    /circles                                          admin           Neighbourhood circles with live family counts and localities
 *   POST   /circles/plan                                     admin           Preview new circles { radiusKm, minFamilies } (nothing saved)
 *   POST   /circles/generate                                 admin           Save the suggested circles as 'proposed' (201)
 *   PATCH  /circles/:circleId                                admin           Rename / describe / change radius / activate / pause / archive
 *   GET    /circles/:circleId/members                        admin           Members and join requests of a circle
 *   POST   /circles/:circleId/members/:memberId              admin           { action: approve|reject|remove|restore|make_host|make_member, note? }
 *   GET    /circles/:circleId/posts?before=<iso>             admin           A circle's posts with comments (all statuses)
 *   POST   /circles/:circleId/posts/:postId/moderate         admin           { action: remove|restore, note? }
 *   POST   /circles/:circleId/posts/:postId/comments/:commentId/moderate  admin  { action: remove|restore, note? }
 *   GET    /circles/:circleId/meetups                        admin           A circle's meetups (upcoming, past, cancelled)
 *   POST   /circles/:circleId/meetups/:meetupId/status       admin           { action: cancel|reinstate, reason? }
 *   GET    /circles/:circleId/host-activity?before=<iso>     admin           What the circle's hosts did
 *   GET    /community-reports?status=open|resolved           admin           Circle feed reports grouped by post / comment / member
 *   POST   /community-reports/actions                        admin           { targetType, targetId, action: dismiss|remove_content|restore_content|remove_member, note? }
 *   PATCH  /entities/:entityType/:entityId/status            admin           Block / unblock / soft-delete / restore a parent, tutor or provider
 *   POST   /notifications                                    admin           Publish a broadcast or targeted notification (201)
 *   DELETE /notifications/:notificationId                    admin           Retract (deactivate) a notification (204)
 *   GET    /verification-documents/:documentId/preview-url   admin           Short-lived (120s) signed URL for a tutor / provider / parent KYC document
 *   GET    /verification-documents/:documentId/file          admin           Streams KYC document bytes (Content-Type + X-Document-Filename)
 */
import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { authRateLimiter } from '../../middleware/rateLimit';
import { validate } from '../../middleware/validate';
import * as circles from '../communities/communities.controller';
import * as circleFeed from '../communities/feed.controller';
import {
  adminCommentParams,
  adminContentQuery,
  adminMeetupParams,
  adminMeetupStatusBody,
  adminModerateBody,
  adminPostParams,
  adminReportActionBody,
  adminReportsQuery,
} from '../communities/feed.schemas';
import {
  circleIdParams,
  circleMemberParams,
  memberActionBody,
  planCirclesBody,
  updateCircleBody,
} from '../communities/communities.schemas';
import * as controller from './admin.controller';
import {
  bootstrapBody,
  createNotificationBody,
  documentIdParams,
  entityStatusBody,
  entityStatusParams,
  loginBody,
  notificationIdParams,
  parentDocumentParams,
  parentIdParams,
  providerDocumentParams,
  providerIdParams,
  reviewParentDocumentBody,
  reviewProviderDocumentBody,
  verifyParentBody,
  verifyProviderBody,
  verifyTutorBody,
} from './admin.schemas';

const router = Router();
const requireAdmin = authenticate('admin');

// --- Public: first-run setup & login ---
router.get('/bootstrap-status', controller.getBootstrapStatus);
router.post('/bootstrap', authRateLimiter, validate({ body: bootstrapBody }), controller.bootstrap);
router.post('/auth/login', authRateLimiter, validate({ body: loginBody }), controller.login);

// --- Admin only ---
router.post('/auth/logout', requireAdmin, controller.logout);
router.get('/snapshot', requireAdmin, controller.getSnapshot);

router.post(
  '/tutors/verification',
  requireAdmin,
  validate({ body: verifyTutorBody }),
  controller.verifyTutor
);
router.post(
  '/activity-providers/:providerId/verification',
  requireAdmin,
  validate({ params: providerIdParams, body: verifyProviderBody }),
  controller.verifyActivityProvider
);
// --- Neighbourhood circles ---
router.get('/circles', requireAdmin, circles.listCircles);
router.post('/circles/plan', requireAdmin, validate({ body: planCirclesBody }), circles.planCircles);
router.post('/circles/generate', requireAdmin, validate({ body: planCirclesBody }), circles.generateCircles);
router.patch(
  '/circles/:circleId',
  requireAdmin,
  validate({ params: circleIdParams, body: updateCircleBody }),
  circles.updateCircle
);
router.get('/circles/:circleId/members', requireAdmin, validate({ params: circleIdParams }), circles.listMembers);
router.post(
  '/circles/:circleId/members/:memberId',
  requireAdmin,
  validate({ params: circleMemberParams, body: memberActionBody }),
  circles.decideMember
);
router.get('/circles/:circleId/posts', requireAdmin, validate({ params: circleIdParams, query: adminContentQuery }), circleFeed.adminCirclePosts);
router.post(
  '/circles/:circleId/posts/:postId/moderate',
  requireAdmin,
  validate({ params: adminPostParams, body: adminModerateBody }),
  circleFeed.adminModeratePost
);
router.post(
  '/circles/:circleId/posts/:postId/comments/:commentId/moderate',
  requireAdmin,
  validate({ params: adminCommentParams, body: adminModerateBody }),
  circleFeed.adminModerateComment
);
router.get('/circles/:circleId/meetups', requireAdmin, validate({ params: circleIdParams }), circleFeed.adminCircleMeetups);
router.post(
  '/circles/:circleId/meetups/:meetupId/status',
  requireAdmin,
  validate({ params: adminMeetupParams, body: adminMeetupStatusBody }),
  circleFeed.adminMeetupStatus
);
router.get(
  '/circles/:circleId/host-activity',
  requireAdmin,
  validate({ params: circleIdParams, query: adminContentQuery }),
  circleFeed.adminHostActivity
);
router.get('/community-reports', requireAdmin, validate({ query: adminReportsQuery }), circleFeed.adminListReports);
router.post(
  '/community-reports/actions',
  requireAdmin,
  validate({ body: adminReportActionBody }),
  circleFeed.adminActOnReports
);

router.post(
  '/parents/:parentId/verification',
  requireAdmin,
  validate({ params: parentIdParams, body: verifyParentBody }),
  controller.verifyParent
);
router.post(
  '/parents/:parentId/documents/:documentId/review',
  requireAdmin,
  validate({ params: parentDocumentParams, body: reviewParentDocumentBody }),
  controller.reviewParentDocument
);
router.post(
  '/activity-providers/:providerId/documents/:documentId/review',
  requireAdmin,
  validate({ params: providerDocumentParams, body: reviewProviderDocumentBody }),
  controller.reviewActivityProviderDocument
);
router.patch(
  '/entities/:entityType/:entityId/status',
  requireAdmin,
  validate({ params: entityStatusParams, body: entityStatusBody }),
  controller.setEntityStatus
);

router.post(
  '/notifications',
  requireAdmin,
  validate({ body: createNotificationBody }),
  controller.createNotification
);
router.delete(
  '/notifications/:notificationId',
  requireAdmin,
  validate({ params: notificationIdParams }),
  controller.deleteNotification
);

router.get(
  '/verification-documents/:documentId/preview-url',
  requireAdmin,
  validate({ params: documentIdParams }),
  controller.getDocumentPreviewUrl
);
router.get(
  '/verification-documents/:documentId/file',
  requireAdmin,
  validate({ params: documentIdParams }),
  controller.getDocumentFile
);

export default router;
