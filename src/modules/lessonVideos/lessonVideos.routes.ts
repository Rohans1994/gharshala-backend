/**
 * Lesson explainer videos (signed-in parents only):
 *   GET /api/v1/lesson-videos?stageCode=LEVEL_A&language=hi  -> { data: { videos: [...] } } (published only)
 *   GET /api/v1/lesson-videos/:videoId/play                  -> { data: { id, title, embedUrl, expiresAt } }
 * The player link is signed with BUNNY_STREAM_TOKEN_KEY and expires (BUNNY_STREAM_EMBED_TTL_SECONDS).
 */
import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { validate } from '../../middleware/validate';
import * as controller from './lessonVideos.controller';
import { lessonVideoParams, listLessonVideosQuery } from './lessonVideos.schemas';

const router = Router();
const parent = authenticate('parent');

router.get('/', parent, validate({ query: listLessonVideosQuery }), controller.listVideos);
router.get('/:videoId/play', parent, validate({ params: lessonVideoParams }), controller.playVideo);

export default router;
