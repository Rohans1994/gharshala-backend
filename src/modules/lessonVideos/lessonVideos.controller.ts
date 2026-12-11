import type { Request, Response } from 'express';
import { validatedQuery } from '../../middleware/validate';
import { sendData } from '../../utils/http';
import type { ListLessonVideosQuery } from './lessonVideos.schemas';
import * as service from './lessonVideos.service';

export async function listVideos(_req: Request, res: Response) {
  sendData(res, await service.listLessonVideos(validatedQuery<ListLessonVideosQuery>(res)));
}

export async function playVideo(req: Request<{ videoId: string }>, res: Response) {
  // Signed links are personal and short-lived: never cache them.
  res.setHeader('Cache-Control', 'no-store');
  sendData(res, await service.getLessonVideoPlayback(req.params.videoId));
}
