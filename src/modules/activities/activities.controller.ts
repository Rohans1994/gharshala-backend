import type { Request, Response } from 'express';
import { requireAuth, revokeAccessToken } from '../../middleware/authenticate';
import { validatedQuery } from '../../middleware/validate';
import { sendCreated, sendData, sendNoContent } from '../../utils/http';
import type {
  BookingKeyParams,
  BookingStatusBody,
  CreateBookingBody,
  KidBookingsQuery,
  LoginProviderBody,
  ProviderDocumentCategoryParams,
  ProviderKeyParams,
  ProviderUploadDocumentQuery,
  RegisterProviderBody,
  SaveProfileBody,
} from './activities.schemas';
import * as activitiesService from './activities.service';
import * as providerService from './activity-provider.service';
import * as providerDocuments from './provider-documents.service';

// ---- Public ----------------------------------------------------------------

export async function listActivities(_req: Request, res: Response) {
  const items = await activitiesService.listPublicActivities();
  // Never cache: newly published / updated provider listings must appear as soon as parents open the section.
  res.set('Cache-Control', 'no-store');
  sendData(res, items);
}

export async function getSeatCounts(_req: Request, res: Response) {
  const counts = await activitiesService.getSeatCounts();
  res.set('Cache-Control', 'no-store');
  sendData(res, counts);
}

export async function getActivityByKey(req: Request<ProviderKeyParams>, res: Response) {
  sendData(res, await activitiesService.getPublicActivityByKey(req.params.providerKey));
}

// ---- Parent bookings ---------------------------------------------------------

export async function listKidBookings(req: Request, res: Response) {
  const auth = requireAuth(req);
  const { kidId } = validatedQuery<KidBookingsQuery>(res);
  sendData(res, await activitiesService.listBookingsForKid(auth.sub, kidId));
}

export async function createBooking(req: Request, res: Response) {
  const auth = requireAuth(req);
  sendCreated(res, await activitiesService.createBooking(auth.sub, req.body as CreateBookingBody));
}

// ---- Provider auth -------------------------------------------------------------

export async function registerProvider(req: Request<unknown, unknown, RegisterProviderBody>, res: Response) {
  sendCreated(res, await providerService.register(req.body));
}

export async function loginProvider(req: Request<unknown, unknown, LoginProviderBody>, res: Response) {
  sendData(res, await providerService.login(req.body));
}

export async function logoutProvider(req: Request, res: Response) {
  const auth = requireAuth(req);
  await providerService.logout(auth);
  revokeAccessToken(auth);
  sendNoContent(res);
}

// ---- Provider portal -----------------------------------------------------------

export async function getOwnListing(req: Request, res: Response) {
  sendData(res, await providerService.getOwnListing(requireAuth(req)));
}

export async function getOwnAddress(req: Request, res: Response) {
  sendData(res, await providerService.getOwnAddress(requireAuth(req)));
}

export async function saveOwnProfile(req: Request, res: Response) {
  sendData(res, await providerService.saveProfileAndPublish(requireAuth(req), req.body as SaveProfileBody));
}

export async function listOwnBookings(req: Request, res: Response) {
  sendData(res, await providerService.listOwnBookings(requireAuth(req)));
}

export async function updateOwnBookingStatus(req: Request, res: Response) {
  const auth = requireAuth(req);
  const { bookingKey } = req.params as BookingKeyParams;
  const { status } = req.body as BookingStatusBody;
  sendData(res, await providerService.updateBookingStatus(auth, bookingKey, status));
}

// ---- Provider portal: identity verification documents ---------------------------

export async function listOwnDocuments(req: Request, res: Response) {
  sendData(res, await providerDocuments.listDocuments(requireAuth(req)));
}

export async function uploadOwnDocument(req: Request, res: Response) {
  const document = await providerDocuments.uploadDocument(requireAuth(req), {
    query: validatedQuery<ProviderUploadDocumentQuery>(res),
    contentType: req.headers['content-type'],
    body: req.body,
  });
  sendCreated(res, document);
}

export async function removeOwnDocument(req: Request<ProviderDocumentCategoryParams>, res: Response) {
  await providerDocuments.removeDocument(requireAuth(req), req.params.category);
  sendNoContent(res);
}
