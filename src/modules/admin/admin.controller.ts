import type { Request, Response } from 'express';
import { requireAuth } from '../../middleware/authenticate';
import { sendCreated, sendData, sendNoContent } from '../../utils/http';
import { buildAdminDashboardSnapshot } from './admin-snapshot.service';
import type {
  BootstrapBody,
  CreateNotificationBody,
  DocumentIdParams,
  EntityStatusBody,
  EntityStatusParams,
  LoginBody,
  NotificationIdParams,
  ProviderIdParams,
  VerifyProviderBody,
  VerifyTutorBody,
  ProviderDocumentParams,
  ReviewProviderDocumentBody,
  ParentIdParams,
  VerifyParentBody,
  ParentDocumentParams,
  ReviewParentDocumentBody,
} from './admin.schemas';
import * as adminService from './admin.service';

export async function getBootstrapStatus(_req: Request, res: Response) {
  sendData(res, await adminService.getBootstrapStatus());
}

export async function bootstrap(req: Request<unknown, unknown, BootstrapBody>, res: Response) {
  sendCreated(res, { session: await adminService.bootstrapFirstAdmin(req.body) });
}

export async function login(req: Request<unknown, unknown, LoginBody>, res: Response) {
  sendData(res, { session: await adminService.loginAdmin(req.body) });
}

export async function logout(req: Request, res: Response) {
  await adminService.signOutAdmin(requireAuth(req));
  sendNoContent(res);
}

export async function getSnapshot(req: Request, res: Response) {
  requireAuth(req);
  sendData(res, await buildAdminDashboardSnapshot());
}

export async function verifyTutor(req: Request, res: Response) {
  sendData(res, await adminService.verifyTutor(requireAuth(req), req.body as VerifyTutorBody));
}

export async function verifyActivityProvider(
  req: Request<ProviderIdParams, unknown, VerifyProviderBody>,
  res: Response
) {
  sendData(
    res,
    await adminService.verifyActivityProvider(requireAuth(req), req.params.providerId, req.body)
  );
}

export async function verifyParent(req: Request<ParentIdParams, unknown, VerifyParentBody>, res: Response) {
  requireAuth(req);
  sendData(res, await adminService.verifyParent(req.params.parentId, req.body));
}

export async function reviewParentDocument(
  req: Request<ParentDocumentParams, unknown, ReviewParentDocumentBody>,
  res: Response
) {
  requireAuth(req);
  sendData(res, await adminService.reviewParentDocument(req.params, req.body));
}

export async function reviewActivityProviderDocument(
  req: Request<ProviderDocumentParams, unknown, ReviewProviderDocumentBody>,
  res: Response
) {
  sendData(res, await adminService.reviewActivityProviderDocument(requireAuth(req), req.params, req.body));
}

export async function setEntityStatus(
  req: Request<EntityStatusParams, unknown, EntityStatusBody>,
  res: Response
) {
  sendData(res, await adminService.setEntityStatus(requireAuth(req), req.params, req.body));
}

export async function createNotification(req: Request, res: Response) {
  sendCreated(
    res,
    await adminService.createNotification(requireAuth(req), req.body as CreateNotificationBody)
  );
}

export async function deleteNotification(req: Request<NotificationIdParams>, res: Response) {
  await adminService.deleteNotification(requireAuth(req), req.params.notificationId);
  sendNoContent(res);
}

export async function getDocumentPreviewUrl(req: Request<DocumentIdParams>, res: Response) {
  requireAuth(req);
  sendData(res, await adminService.getVerificationDocPreviewUrl(req.params.documentId));
}

export async function getDocumentFile(req: Request<DocumentIdParams>, res: Response) {
  requireAuth(req);
  const file = await adminService.getVerificationDocFile(req.params.documentId);
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Length', String(file.buffer.length));
  res.setHeader('Content-Disposition', `inline; filename="${file.asciiName}"`);
  res.setHeader('X-Document-Filename', encodeURIComponent(file.fileName));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.status(200).send(file.buffer);
}
