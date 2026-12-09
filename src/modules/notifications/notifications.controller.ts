import type { Request, Response } from 'express';
import { requireAuth } from '../../middleware/authenticate';
import { sendData, sendNoContent } from '../../utils/http';
import type { NotificationIdParams } from './notifications.schemas';
import * as notificationsService from './notifications.service';

export async function listMine(req: Request, res: Response) {
  sendData(res, await notificationsService.listMyNotifications(requireAuth(req)));
}

export async function markRead(req: Request<NotificationIdParams>, res: Response) {
  await notificationsService.markNotificationRead(requireAuth(req), req.params.notificationId);
  sendNoContent(res);
}
