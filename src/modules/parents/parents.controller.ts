import type { Request, Response } from 'express';
import { requireAuth, revokeAccessToken } from '../../middleware/authenticate';
import { sendCreated, sendData, sendNoContent } from '../../utils/http';
import { validatedQuery } from '../../middleware/validate';
import * as parentDocuments from './parent-documents.service';
import type {
  ConsentBody,
  CreateKidBody,
  KidParams,
  LoginBody,
  ParentDocumentCategoryParams,
  ParentUploadDocumentQuery,
  RegisterBody,
  SaveAssessmentBody,
  SaveTimetableBody,
  UpdateProfileBody,
} from './parents.schemas';
import * as parentsService from './parents.service';

type BodyRequest<B> = Request<Record<string, string>, unknown, B>;

export async function register(req: BodyRequest<RegisterBody>, res: Response) {
  sendCreated(res, await parentsService.registerParent(req.body));
}

export async function login(req: BodyRequest<LoginBody>, res: Response) {
  sendData(res, await parentsService.loginParent(req.body));
}

export function logout(req: Request, res: Response) {
  revokeAccessToken(requireAuth(req));
  sendNoContent(res);
}

export async function getMe(req: Request, res: Response) {
  sendData(res, await parentsService.getFamilySession(requireAuth(req).sub));
}

export async function updateMe(req: BodyRequest<UpdateProfileBody>, res: Response) {
  sendData(res, await parentsService.updateParentProfile(requireAuth(req).sub, req.body));
}

export async function createConsent(req: BodyRequest<ConsentBody>, res: Response) {
  sendCreated(res, await parentsService.recordParentalConsent(requireAuth(req).sub, req.body));
}

export async function createKid(req: BodyRequest<CreateKidBody>, res: Response) {
  const result = await parentsService.createKid(requireAuth(req).sub, req.body);
  if (result.created) sendCreated(res, result.child);
  else sendData(res, result.child);
}

export async function getKidAssessment(req: Request<KidParams>, res: Response) {
  sendData(res, await parentsService.getKidAssessment(requireAuth(req).sub, req.params.kidId));
}

export async function saveKidAssessment(req: Request<KidParams, unknown, SaveAssessmentBody>, res: Response) {
  sendData(res, await parentsService.saveKidAssessment(requireAuth(req).sub, req.params.kidId, req.body));
}

export async function saveKidTimetable(req: Request<KidParams, unknown, SaveTimetableBody>, res: Response) {
  sendData(res, await parentsService.saveKidTimetable(requireAuth(req).sub, req.params.kidId, req.body));
}

// ---- Identity verification documents ----------------------------------------------------

export async function getVerification(req: Request, res: Response) {
  sendData(res, await parentDocuments.getVerification(requireAuth(req).sub));
}

export async function uploadVerificationDocument(req: Request, res: Response) {
  const verification = await parentDocuments.uploadDocument(requireAuth(req).sub, {
    query: validatedQuery<ParentUploadDocumentQuery>(res),
    contentType: req.headers['content-type'],
    body: req.body,
  });
  sendCreated(res, verification);
}

export async function removeVerificationDocument(req: Request<ParentDocumentCategoryParams>, res: Response) {
  await parentDocuments.removeDocument(requireAuth(req).sub, req.params.category);
  sendNoContent(res);
}
