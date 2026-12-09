/**
 * Launch waitlist (public):
 *   POST /api/v1/waitlist   { email, pincode, childStage?, interestedFeatures?, website? }  -> 201 { data: { joined: true } }
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { env } from '../../config/env';
import { validate } from '../../middleware/validate';
import * as controller from './waitlist.controller';
import { joinWaitlistBody } from './waitlist.schemas';

/** A handful of sign-ups per IP per window is plenty; blocks scripted list-stuffing. */
const waitlistRateLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many sign-ups from here. Please try again later.' } },
});

const router = Router();

router.post('/', waitlistRateLimiter, validate({ body: joinWaitlistBody }), controller.joinWaitlist);

export default router;
