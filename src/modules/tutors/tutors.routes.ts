/**
 * Tutors module — mounted at /api/v1/tutors
 *
 * Public
 *   GET    /                                   (public)   Active tutor directory (`{ tutors: TutorProfile[] }`)
 *   GET    /:tutorKey                          (public)   One active tutor's public profile
 *
 * Parent bookings
 *   GET    /bookings?kidId=…                   (parent)   Bookings for one of the parent's kids
 *   POST   /bookings                           (parent)   Create a booking for one of the parent's kids (201)
 *   PATCH  /bookings/:bookingId                (parent)   Reschedule / update a booking owned via kid (booking_key)
 *   DELETE /bookings/:bookingId                (parent)   Delete a booking owned via kid (204)
 *
 * Tutor portal — auth
 *   POST   /auth/register                      (public, rate limited)  Sign up (email OTP proof required) -> session (201)
 *   POST   /auth/login                         (public, rate limited)  Email + password login -> session
 *   POST   /auth/logout                        (tutor)    Revoke the DB session (204)
 *
 * Tutor portal — self service
 *   GET    /me/profile                         (tutor)    Own listing (including inactive)
 *   PUT    /me/profile                         (tutor)    Save & publish listing (+ structured address sync)
 *   GET    /me/address                         (tutor)    Structured address (or null)
 *   PUT    /me/address                         (tutor)    Save structured address
 *   GET    /me/bookings                        (tutor)    Bookings made with this tutor (incl. parent contact)
 *   PATCH  /me/bookings/:bookingKey/status     (tutor)    Confirm / cancel a booking
 *   GET    /me/documents                       (tutor)    KYC verification documents metadata
 *   POST   /me/documents?category&documentType&fileName
 *                                              (tutor)    Upload/replace a document; raw body (JPEG/PNG/WebP/PDF ≤ 5 MB) (201)
 *   DELETE /me/documents/:category             (tutor)    Remove a document (204)
 */
import express, { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { authRateLimiter } from '../../middleware/rateLimit';
import { validate } from '../../middleware/validate';
import * as controller from './tutors.controller';
import { ALLOWED_DOCUMENT_MIME_TYPES, TUTOR_DOC_MAX_BYTES } from './tutor-documents.service';
import {
  bookingIdParams,
  bookingKeyParams,
  bookingStatusBody,
  createBookingBody,
  documentCategoryParams,
  kidBookingsQuery,
  loginTutorBody,
  registerTutorBody,
  tutorAddressBody,
  tutorKeyParams,
  tutorProfileBody,
  updateBookingBody,
  uploadDocumentQuery,
} from './tutors.schemas';

const router = Router();

const parent = authenticate('parent');
const tutor = authenticate('tutor');

// --- Parent bookings (registered before `/:tutorKey`) ---
router.get('/bookings', parent, validate({ query: kidBookingsQuery }), controller.listKidBookings);
router.post('/bookings', parent, validate({ body: createBookingBody }), controller.createBooking);
router.patch(
  '/bookings/:bookingId',
  parent,
  validate({ params: bookingIdParams, body: updateBookingBody }),
  controller.updateBooking
);
router.delete('/bookings/:bookingId', parent, validate({ params: bookingIdParams }), controller.deleteBooking);

// --- Tutor portal auth ---
router.post('/auth/register', authRateLimiter, validate({ body: registerTutorBody }), controller.register);
router.post('/auth/login', authRateLimiter, validate({ body: loginTutorBody }), controller.login);
router.post('/auth/logout', tutor, controller.logout);

// --- Tutor portal self service ---
router.get('/me/profile', tutor, controller.getMyProfile);
router.put('/me/profile', tutor, validate({ body: tutorProfileBody }), controller.saveMyProfile);
router.get('/me/address', tutor, controller.getMyAddress);
router.put('/me/address', tutor, validate({ body: tutorAddressBody }), controller.saveMyAddress);
router.get('/me/bookings', tutor, controller.listMyBookings);
router.patch(
  '/me/bookings/:bookingKey/status',
  tutor,
  validate({ params: bookingKeyParams, body: bookingStatusBody }),
  controller.updateMyBookingStatus
);
router.get('/me/documents', tutor, controller.listMyDocuments);
router.post(
  '/me/documents',
  tutor,
  express.raw({ type: ALLOWED_DOCUMENT_MIME_TYPES, limit: TUTOR_DOC_MAX_BYTES }),
  validate({ query: uploadDocumentQuery }),
  controller.uploadMyDocument
);
router.delete(
  '/me/documents/:category',
  tutor,
  validate({ params: documentCategoryParams }),
  controller.removeMyDocument
);

// --- Public directory ---
router.get('/', controller.listTutors);
router.get('/:tutorKey', validate({ params: tutorKeyParams }), controller.getTutor);

export default router;
