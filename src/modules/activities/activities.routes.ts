/**
 * Activities routes, mounted at `/api/v1/activities`.
 *
 * Public
 *   GET    /                               public              Activity directory (active, non-blocked listings via
 *                                                              `fetch_public_activity_providers`). Returns ActivityListing[].
 *   GET    /seat-counts                    public              Confirmed seats per `<activity|provider>::<slotId>` and
 *                                                              `<activity|provider>::label::<label>` (aggregates only).
 *   GET    /:providerKey                   public              Single active public listing.
 *
 * Parent (activity bookings)
 *   GET    /bookings?kidId=                parent              Bookings for one of the caller's kids.
 *   POST   /bookings                       parent              Book seats in a slot (`create_activity_booking_with_seats`).
 *                                                              Kid ownership enforced; parent identity, listing details,
 *                                                              slot capacity and fee resolved server-side. 201.
 *
 * Activity provider portal
 *   POST   /auth/register                  public (rate-ltd)   Sign up after email OTP verification (accountType 'activity').
 *                                                              Returns { session, expiresAt }. 201.
 *   POST   /auth/login                     public (rate-ltd)   Email + password login. Returns { session, expiresAt }.
 *   POST   /auth/logout                    activity_provider   Revoke the DB session. 204.
 *   GET    /me/listing                     activity_provider   Own listing (including paused listings) or null.
 *   GET    /me/address                     activity_provider   Own structured address or null.
 *   PUT    /me/profile                     activity_provider   Save profile + publish listing, seats and slots.
 *   GET    /me/bookings                    activity_provider   Bookings for the provider's listing.
 *   PATCH  /me/bookings/:bookingKey/status activity_provider   Set booking status (Confirmed | Cancelled); seats re-synced.
 *   GET    /me/documents                   activity_provider   Identity verification documents (metadata).
 *   POST   /me/documents?category&documentType&fileName
 *                                          activity_provider   Upload / replace an ID proof (raw JPEG/PNG/WebP/PDF body, 5 MB). 201.
 *   DELETE /me/documents/:category         activity_provider   Remove a document. 204.
 *
 * Static paths are declared before `/:providerKey` to avoid route conflicts.
 */
import express, { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { authRateLimiter } from '../../middleware/rateLimit';
import { validate } from '../../middleware/validate';
import * as controller from './activities.controller';
import { ALLOWED_DOCUMENT_MIME_TYPES, TUTOR_DOC_MAX_BYTES } from '../tutors/tutor-documents.service';
import {
  bookingKeyParams,
  bookingStatusBody,
  createBookingBody,
  kidBookingsQuery,
  loginProviderBody,
  providerDocumentCategoryParams,
  providerKeyParams,
  providerUploadDocumentQuery,
  registerProviderBody,
  saveProfileBody,
} from './activities.schemas';

const router = Router();
const provider = authenticate('activity_provider');
const parent = authenticate('parent');

// Public
router.get('/', controller.listActivities);
router.get('/seat-counts', controller.getSeatCounts);

// Parent bookings
router.get('/bookings', parent, validate({ query: kidBookingsQuery }), controller.listKidBookings);
router.post('/bookings', parent, validate({ body: createBookingBody }), controller.createBooking);

// Provider auth
router.post('/auth/register', authRateLimiter, validate({ body: registerProviderBody }), controller.registerProvider);
router.post('/auth/login', authRateLimiter, validate({ body: loginProviderBody }), controller.loginProvider);
router.post('/auth/logout', provider, controller.logoutProvider);

// Provider portal
router.get('/me/listing', provider, controller.getOwnListing);
router.get('/me/address', provider, controller.getOwnAddress);
router.put('/me/profile', provider, validate({ body: saveProfileBody }), controller.saveOwnProfile);
router.get('/me/bookings', provider, controller.listOwnBookings);
router.patch(
  '/me/bookings/:bookingKey/status',
  provider,
  validate({ params: bookingKeyParams, body: bookingStatusBody }),
  controller.updateOwnBookingStatus
);

// Provider portal: identity verification documents
router.get('/me/documents', provider, controller.listOwnDocuments);
router.post(
  '/me/documents',
  provider,
  express.raw({ type: ALLOWED_DOCUMENT_MIME_TYPES, limit: TUTOR_DOC_MAX_BYTES }),
  validate({ query: providerUploadDocumentQuery }),
  controller.uploadOwnDocument
);
router.delete(
  '/me/documents/:category',
  provider,
  validate({ params: providerDocumentCategoryParams }),
  controller.removeOwnDocument
);

// Public single listing (keep last)
router.get('/:providerKey', validate({ params: providerKeyParams }), controller.getActivityByKey);

export default router;
