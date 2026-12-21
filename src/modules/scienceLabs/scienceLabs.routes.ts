/**
 * Science Lab experiments:
 *   GET  /api/v1/science-labs?stageCode=LEVEL_C          -> { data: { labs: [...] } }  public; parents also see members-only
 *   GET  /api/v1/science-labs/progress?kidId=<uuid>      -> { data: { progress: [...] } }  parent only
 *   GET  /api/v1/science-labs/:slug/how-to/:language/play -> { data: { embedUrl, expiresAt, ... } }  signed Bunny link
 *   POST /api/v1/science-labs/:slug/attempts             -> { data: { id, createdAt } }  parent only
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { authenticate, optionalAuthenticate } from '../../middleware/authenticate';
import { validate } from '../../middleware/validate';
import * as controller from './scienceLabs.controller';
import { createAttemptBody, howToParams, labParams, listLabsQuery, progressQuery } from './scienceLabs.schemas';

const limited = (limit: number, message: string) =>
  rateLimit({
    windowMs: 60 * 1000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message } },
  });

/** Signed video links are handed out to anyone for public experiments, so keep them rate-limited. */
const playLimiter = limited(30, 'Too many video requests. Please wait a minute and try again.');
const attemptLimiter = limited(120, 'Too many results saved at once. Please wait a minute.');

const router = Router();
const parent = authenticate('parent');
const maybeParent = optionalAuthenticate('parent');

router.get('/', maybeParent, validate({ query: listLabsQuery }), controller.listLabs);
router.get('/progress', parent, validate({ query: progressQuery }), controller.getProgress);
router.get('/:slug/how-to/:language/play', playLimiter, maybeParent, validate({ params: howToParams }), controller.playHowTo);
router.post('/:slug/attempts', parent, attemptLimiter, validate({ params: labParams, body: createAttemptBody }), controller.createAttempt);

export default router;
