import type { Request, Response } from 'express';
import { sendCreated } from '../../utils/http';
import type { JoinWaitlistBody } from './waitlist.schemas';
import * as waitlistService from './waitlist.service';

export async function joinWaitlist(req: Request<unknown, unknown, JoinWaitlistBody>, res: Response) {
  sendCreated(res, await waitlistService.joinWaitlist(req.body));
}
