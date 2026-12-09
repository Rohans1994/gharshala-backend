import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { authRateLimiter } from '../../middleware/rateLimit';
import { validate } from '../../middleware/validate';
import * as controller from './auth.controller';
import { resetPasswordBody, sendOtpBody, verifyOtpBody } from './auth.schemas';

const router = Router();

router.get('/otp/config', controller.getOtpConfig);
router.post('/otp/send', authRateLimiter, validate({ body: sendOtpBody }), controller.sendOtp);
router.post('/otp/verify', authRateLimiter, validate({ body: verifyOtpBody }), controller.verifyOtp);
router.post('/password/reset', authRateLimiter, validate({ body: resetPasswordBody }), controller.resetPassword);

/** Any authenticated role: returns the verified token claims. */
router.get('/session', authenticate(), controller.getSession);

export default router;
