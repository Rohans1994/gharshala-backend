/**
 * Parent / family routes, mounted at `/api/v1/parents`.
 *
 *   POST /register                         public (rate limited)  Create a parent account. Requires a verified sign-up
 *                                                                 email OTP (`otpVerificationToken` or `otpCode`).
 *                                                                 Returns `{ token, expiresAt, user, session }` (201).
 *   POST /login                            public (rate limited)  Email + password login (verified in Postgres via
 *                                                                 `verify_parent_user_login`). 401 on bad credentials,
 *                                                                 403 if blocked / deactivated. Same payload as register.
 *   POST /logout                           parent                 Drops the cached session for this token (204).
 *   GET  /me                               parent                 Family session bundle:
 *                                                                 `{ family, consent, children, guardians, timetables }`.
 *   PATCH /me                              parent                 Update name / phone / structured address (also
 *                                                                 re-clusters kids by pincode + neighbourhood).
 *   POST /me/consents                      parent                 Record mandatory parental consent (201).
 *   POST /me/kids                          parent                 Add a kid (requires consent). 201 when created; 200 when a
 *                                                                 kid with the same name already existed and was updated.
 *   GET  /me/kids/:kidId/assessment        parent (owns kid)      Saved timetable row + guardian rows for the kid.
 *   PUT  /me/kids/:kidId/assessment        parent (owns kid)      Persist quiz input + UI-computed readiness evaluation
 *                                                                 (kids, families, guardian, timetable tables).
 *   PUT  /me/kids/:kidId/timetable         parent (owns kid)      Persist edited weekly timetable blocks + rule violations.
 *   GET  /me/circles                       parent                 Active neighbourhood circles near the profile PIN code,
 *                                                                 with this parent's membership.
 *   POST /me/circles/:circleId/join        parent (verified ID)   Join an open circle / ask to join an on-request one.
 *   POST /me/circles/:circleId/leave       parent                 Leave a circle or cancel a pending request.
 *   ...  /me/circles/:circleId/feed|posts|photos|reports, /me/community-guidelines/accept
 *                                          parent                 Circle feed + safety tools (see communities/feed.routes.ts).
 *   GET  /me/verification                  parent                 ID verification status + uploaded Government ID document.
 *   POST /me/verification/documents?category&documentType&fileName
 *                                          parent                 Upload/replace the Government ID (raw JPEG/PNG/WebP/PDF
 *                                                                 body, max 5 MB). Status becomes 'pending' for admin review (201).
 *   DELETE /me/verification/documents/:category  parent           Remove the document; status becomes 'unverified' (204).
 */
import express, { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { requireCommunityEnabled } from '../../middleware/featureFlags';
import { authRateLimiter } from '../../middleware/rateLimit';
import { validate } from '../../middleware/validate';
import { ALLOWED_DOCUMENT_MIME_TYPES, TUTOR_DOC_MAX_BYTES } from '../tutors/tutor-documents.service';
import { joinCircle, leaveCircle, myCircles } from '../communities/communities.controller';
import { circleIdParams } from '../communities/communities.schemas';
import feedRoutes from '../communities/feed.routes';
import * as controller from './parents.controller';
import {
  consentBody,
  createKidBody,
  kidParams,
  loginBody,
  parentDocumentCategoryParams,
  parentUploadDocumentQuery,
  registerBody,
  saveAssessmentBody,
  saveTimetableBody,
  updateProfileBody,
} from './parents.schemas';

const router = Router();

router.post('/register', authRateLimiter, validate({ body: registerBody }), controller.register);
router.post('/login', authRateLimiter, validate({ body: loginBody }), controller.login);
router.post('/logout', authenticate('parent'), controller.logout);

router.get('/me', authenticate('parent'), controller.getMe);
router.patch('/me', authenticate('parent'), validate({ body: updateProfileBody }), controller.updateMe);
router.post('/me/consents', authenticate('parent'), validate({ body: consentBody }), controller.createConsent);
router.post('/me/kids', authenticate('parent'), validate({ body: createKidBody }), controller.createKid);

router.get(
  '/me/kids/:kidId/assessment',
  authenticate('parent'),
  validate({ params: kidParams }),
  controller.getKidAssessment
);
router.put(
  '/me/kids/:kidId/assessment',
  authenticate('parent'),
  validate({ params: kidParams, body: saveAssessmentBody }),
  controller.saveKidAssessment
);
router.put(
  '/me/kids/:kidId/timetable',
  authenticate('parent'),
  validate({ params: kidParams, body: saveTimetableBody }),
  controller.saveKidTimetable
);

// Neighbourhood circles near the parent's profile PIN code (active circles only)
// Neighbourhood circles, their feed, meetups and notifications: 503 while COMMUNITY_ENABLED=false.
router.use(['/me/circles', '/me/meetups', '/me/notifications', '/me/community-guidelines'], requireCommunityEnabled);
router.get('/me/circles', authenticate('parent'), myCircles);
router.post('/me/circles/:circleId/join', authenticate('parent'), validate({ params: circleIdParams }), joinCircle);
router.post('/me/circles/:circleId/leave', authenticate('parent'), validate({ params: circleIdParams }), leaveCircle);

// Identity verification (Government ID reviewed by an admin)
router.get('/me/verification', authenticate('parent'), controller.getVerification);
router.post(
  '/me/verification/documents',
  authenticate('parent'),
  express.raw({ type: ALLOWED_DOCUMENT_MIME_TYPES, limit: TUTOR_DOC_MAX_BYTES }),
  validate({ query: parentUploadDocumentQuery }),
  controller.uploadVerificationDocument
);
router.delete(
  '/me/verification/documents/:category',
  authenticate('parent'),
  validate({ params: parentDocumentCategoryParams }),
  controller.removeVerificationDocument
);

// Circle feed (posts, comments, photos), reports, blocks and community guidelines
router.use(feedRoutes);

export default router;
