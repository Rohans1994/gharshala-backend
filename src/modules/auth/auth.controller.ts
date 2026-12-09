import type { Request, Response } from 'express';
import { requireAuth } from '../../middleware/authenticate';
import { sendData } from '../../utils/http';
import type { ResetPasswordBody, SendOtpBody, VerifyOtpBody } from './auth.schemas';
import * as authService from './auth.service';

export function getOtpConfig(_req: Request, res: Response) {
  sendData(res, authService.getOtpConfig());
}

export async function sendOtp(req: Request<unknown, unknown, SendOtpBody>, res: Response) {
  sendData(res, await authService.sendOtp(req.body));
}

export function verifyOtp(req: Request<unknown, unknown, VerifyOtpBody>, res: Response) {
  sendData(res, authService.confirmOtp(req.body));
}

export async function resetPassword(req: Request<unknown, unknown, ResetPasswordBody>, res: Response) {
  sendData(res, await authService.resetPassword(req.body));
}

/** Lets the UI confirm a stored token is still valid and learn who it belongs to. */
export function getSession(req: Request, res: Response) {
  const auth = requireAuth(req);
  sendData(res, {
    id: auth.sub,
    role: auth.role,
    email: auth.email,
    name: auth.name,
    key: auth.key,
    expiresAt: new Date(auth.exp * 1000).toISOString(),
  });
}
