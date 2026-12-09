import type { Request, Response } from 'express';
import { requireAuth, revokeAccessToken } from '../../middleware/authenticate';
import { validatedQuery } from '../../middleware/validate';
import { sendCreated, sendData, sendNoContent } from '../../utils/http';
import * as bookings from './tutor-bookings.service';
import * as documents from './tutor-documents.service';
import * as portal from './tutor-portal.service';
import * as directory from './tutors-directory.service';
import type {
  BookingIdParams,
  BookingKeyParams,
  BookingStatusBody,
  CreateBookingBody,
  DocumentCategoryParams,
  KidBookingsQuery,
  LoginTutorBody,
  RegisterTutorBody,
  TutorAddressBody,
  TutorKeyParams,
  TutorProfileBody,
  UpdateBookingBody,
  UploadDocumentQuery,
} from './tutors.schemas';

const PUBLIC_CACHE_1M = 'public, max-age=60, stale-while-revalidate=300';

// --- Public directory -------------------------------------------------------

export async function listTutors(_req: Request, res: Response) {
  const tutors = await directory.listPublicTutors();
  res.set('Cache-Control', PUBLIC_CACHE_1M);
  sendData(res, { tutors });
}

export async function getTutor(req: Request<TutorKeyParams>, res: Response) {
  const tutor = await directory.getPublicTutor(req.params.tutorKey);
  res.set('Cache-Control', PUBLIC_CACHE_1M);
  sendData(res, tutor);
}

// --- Parent bookings --------------------------------------------------------

export async function listKidBookings(req: Request, res: Response) {
  const auth = requireAuth(req);
  const { kidId } = validatedQuery<KidBookingsQuery>(res);
  sendData(res, await bookings.listBookingsForKid(auth.sub, kidId));
}

export async function createBooking(req: Request<Record<string, string>, unknown, CreateBookingBody>, res: Response) {
  const auth = requireAuth(req);
  sendCreated(res, await bookings.createBooking(auth.sub, req.body));
}

export async function updateBooking(req: Request<BookingIdParams, unknown, UpdateBookingBody>, res: Response) {
  const auth = requireAuth(req);
  sendData(res, await bookings.updateBooking(auth.sub, req.params.bookingId, req.body));
}

export async function deleteBooking(req: Request<BookingIdParams>, res: Response) {
  const auth = requireAuth(req);
  await bookings.deleteBooking(auth.sub, req.params.bookingId);
  sendNoContent(res);
}

// --- Tutor portal: auth -----------------------------------------------------

export async function register(req: Request<Record<string, string>, unknown, RegisterTutorBody>, res: Response) {
  sendCreated(res, await portal.registerTutor(req.body));
}

export async function login(req: Request<Record<string, string>, unknown, LoginTutorBody>, res: Response) {
  sendData(res, await portal.loginTutor(req.body));
}

export async function logout(req: Request, res: Response) {
  const auth = requireAuth(req);
  await portal.signOutTutor(auth);
  revokeAccessToken(auth);
  sendNoContent(res);
}

// --- Tutor portal: profile / address / bookings ---------------------------------

export async function getMyProfile(req: Request, res: Response) {
  sendData(res, await portal.getOwnProfile(requireAuth(req)));
}

export async function saveMyProfile(req: Request<Record<string, string>, unknown, TutorProfileBody>, res: Response) {
  sendData(res, await portal.saveOwnProfile(requireAuth(req), req.body));
}

export async function getMyAddress(req: Request, res: Response) {
  sendData(res, await portal.getOwnAddress(requireAuth(req)));
}

export async function saveMyAddress(req: Request<Record<string, string>, unknown, TutorAddressBody>, res: Response) {
  sendData(res, await portal.saveOwnAddress(requireAuth(req), req.body));
}

export async function listMyBookings(req: Request, res: Response) {
  sendData(res, await portal.listOwnBookings(requireAuth(req)));
}

export async function updateMyBookingStatus(
  req: Request<BookingKeyParams, unknown, BookingStatusBody>,
  res: Response
) {
  sendData(res, await portal.updateOwnBookingStatus(requireAuth(req), req.params.bookingKey, req.body.status));
}

// --- Tutor portal: verification documents ------------------------------------

export async function listMyDocuments(req: Request, res: Response) {
  sendData(res, await documents.listDocuments(requireAuth(req)));
}

export async function uploadMyDocument(req: Request, res: Response) {
  const document = await documents.uploadDocument(requireAuth(req), {
    query: validatedQuery<UploadDocumentQuery>(res),
    contentType: req.headers['content-type'],
    body: req.body,
  });
  sendCreated(res, document);
}

export async function removeMyDocument(req: Request<DocumentCategoryParams>, res: Response) {
  await documents.removeDocument(requireAuth(req), req.params.category);
  sendNoContent(res);
}
