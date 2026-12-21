import type { Request, Response } from 'express';
import { requireAuth } from '../../middleware/authenticate';
import { validatedQuery } from '../../middleware/validate';
import { sendCreated, sendData } from '../../utils/http';
import type { CreateAttemptBody, ListLabsQuery, ProgressQuery } from './scienceLabs.schemas';
import * as service from './scienceLabs.service';

const isParent = (req: Request) => req.auth?.role === 'parent';

export async function listLabs(req: Request, res: Response) {
  // The list differs for signed-in parents (members-only experiments), so never cache it publicly.
  res.setHeader('Cache-Control', 'private, no-store');
  sendData(res, await service.listScienceLabs(validatedQuery<ListLabsQuery>(res), isParent(req)));
}

export async function playHowTo(req: Request<{ slug: string; language: string }>, res: Response) {
  // Signed links are short-lived: never cache them.
  res.setHeader('Cache-Control', 'no-store');
  sendData(res, await service.getHowToPlayback(req.params.slug, req.params.language, isParent(req)));
}

export async function createAttempt(req: Request<{ slug: string }, unknown, CreateAttemptBody>, res: Response) {
  const auth = requireAuth(req);
  sendCreated(res, await service.saveAttempt(auth.sub, req.params.slug, req.body));
}

export async function getProgress(req: Request, res: Response) {
  const auth = requireAuth(req);
  res.setHeader('Cache-Control', 'private, no-store');
  sendData(res, await service.getKidProgress(auth.sub, validatedQuery<ProgressQuery>(res).kidId));
}
