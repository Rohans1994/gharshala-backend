/**
 * Recipient notification routes, mounted at /api/v1/notifications.
 *
 *   GET  /me                          parent | tutor | activity_provider   Latest 30 admin notifications addressed to the caller
 *   POST /:notificationId/read        parent | tutor | activity_provider   Mark one of the caller's notifications as read (204)
 *
 * The recipient identity (entity / secondary id) is derived from the verified token only.
 */
import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { validate } from '../../middleware/validate';
import * as controller from './notifications.controller';
import { notificationIdParams } from './notifications.schemas';

const router = Router();
const requireRecipient = authenticate('parent', 'tutor', 'activity_provider');

router.get('/me', requireRecipient, controller.listMine);
router.post(
  '/:notificationId/read',
  requireRecipient,
  validate({ params: notificationIdParams }),
  controller.markRead
);

export default router;
