/**
 * Custom subject curricula — mounted at /api/v1/custom-subjects. Every route requires a parent token.
 * A parent's own subject gets an AI-drafted chapter plan for the child's age and NIOS level
 * (docs/plans/custom-subject-curriculum-plan.md).
 *
 *   GET   /kids/:kidId                                       parent  The child's custom subjects with chapters
 *   POST  /kids/:kidId                                       parent  Ensure a plan exists { name, stageCode, targetWeeks, sessionsPerWeek, … } (starts generation)
 *   POST  /kids/:kidId/:subjectId/regenerate                 parent  Regenerate the plan (max 2 per subject) [AI rate limit]
 *   PATCH /kids/:kidId/:subjectId/chapters/:chapterNumber    parent  Edit a chapter (title, summary, goals, project)
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { authenticate } from '../../middleware/authenticate';
import { validate } from '../../middleware/validate';
import * as controller from './customSubjects.controller';
import { chapterParams, editChapterBody, ensureSubjectBody, kidParams, regenerateBody, subjectParams } from './customSubjects.schemas';

const limiter = (limit: number) =>
  rateLimit({
    windowMs: 10 * 60 * 1000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many requests for subject plans. Please wait a few minutes and try again.' } },
  });

const router = Router();
const parent = authenticate('parent');

router.get('/kids/:kidId', parent, validate({ params: kidParams }), controller.list);
// Called on every dashboard load (returns the stored plan); creates one only for a new subject.
router.post('/kids/:kidId', parent, limiter(120), validate({ params: kidParams, body: ensureSubjectBody }), controller.ensure);
router.post(
  '/kids/:kidId/:subjectId/regenerate',
  parent,
  limiter(10),
  validate({ params: subjectParams, body: regenerateBody }),
  controller.regenerate
);
router.patch(
  '/kids/:kidId/:subjectId/chapters/:chapterNumber',
  parent,
  validate({ params: chapterParams, body: editChapterBody }),
  controller.editChapter
);

export default router;
