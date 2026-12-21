/**
 * Lessons module — mounted at /api/v1/lessons. Every route requires a parent token.
 *
 * Lesson tests (family-private question papers incl. answer key)
 *   GET    /tests?stageCode=&kidId=                 parent  List question sets for a stage (kid's, else the parent's)
 *   GET    /tests/:testId                           parent  Load one question set (standalone test window)
 *   POST   /tests                                   parent  Create-or-fetch a set (Gemini generation, deterministic fallback) [AI rate limit]
 *   PATCH  /tests/:testId                           parent  Update the timer duration
 *   DELETE /tests/:testId                           parent  Delete one question set (cascades its attempts)
 *   DELETE /tests?stageCode=&subjectCode=&lessonNumber=&kidId=   parent  Delete all sets of a subject lesson
 *
 * Attempts
 *   GET    /kids/:kidId/attempts                    parent  List a kid's evaluated attempts (newest first)
 *   POST   /kids/:kidId/attempts                    parent  Grade a submission against the stored key (Gemini for written) and save [AI rate limit]
 *   DELETE /attempts/:attemptId                     parent  Delete an attempt of one of the parent's kids
 *
 * Chapter progress
 *   GET    /kids/:kidId/progress?stageCode=         parent  Completed chapters for a stage
 *   PUT    /kids/:kidId/progress                    parent  Mark chapter complete (or delete when isCompleted=false)
 *   DELETE /kids/:kidId/progress?stageCode=&subjectCode=&lessonNumber=   parent  Un-mark a chapter
 *
 * Timetable week
 *   PUT    /kids/:kidId/active-week                 parent  Persist active weekend-rotation week (timetable + kids)
 *   GET    /kids/:kidId/missed-days                 parent  Missed study days and where their lessons went
 *   PUT    /kids/:kidId/missed-days                 parent  Mark a weekday missed { weekNumber, day, choice: weekend | next_week }
 *   DELETE /kids/:kidId/missed-days/:weekNumber/:day parent  Undo a missed day
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { authenticate } from '../../middleware/authenticate';
import { validate } from '../../middleware/validate';
import * as controller from './lessons.controller';
import {
  activeWeekBody,
  missedDayBody,
  missedDayParams,
  attemptParams,
  createAttemptBody,
  createTestBody,
  deleteLessonTestsQuery,
  deleteProgressQuery,
  kidParams,
  listTestsQuery,
  progressQuery,
  testParams,
  updateTestBody,
  upsertProgressBody,
} from './lessons.schemas';

/** Stricter limiter for routes that may call Gemini (cost / abuse protection). */
const aiRateLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many test generation/evaluation requests. Please wait a few minutes and try again.',
    },
  },
});

const router = Router();
const parent = authenticate('parent');

// Lesson tests
router.get('/tests', parent, validate({ query: listTestsQuery }), controller.listTests);
router.delete('/tests', parent, validate({ query: deleteLessonTestsQuery }), controller.deleteTestsForLesson);
router.post('/tests', parent, aiRateLimiter, validate({ body: createTestBody }), controller.createOrFetchTest);
router.get('/tests/:testId', parent, validate({ params: testParams }), controller.getTest);
router.patch('/tests/:testId', parent, validate({ params: testParams, body: updateTestBody }), controller.updateTest);
router.delete('/tests/:testId', parent, validate({ params: testParams }), controller.deleteTest);

// Attempts
router.get('/kids/:kidId/attempts', parent, validate({ params: kidParams }), controller.listAttempts);
router.post(
  '/kids/:kidId/attempts',
  parent,
  aiRateLimiter,
  validate({ params: kidParams, body: createAttemptBody }),
  controller.createAttempt
);
router.delete('/attempts/:attemptId', parent, validate({ params: attemptParams }), controller.deleteAttempt);

// Progress
router.get('/kids/:kidId/progress', parent, validate({ params: kidParams, query: progressQuery }), controller.listProgress);
router.put('/kids/:kidId/progress', parent, validate({ params: kidParams, body: upsertProgressBody }), controller.upsertProgress);
router.delete(
  '/kids/:kidId/progress',
  parent,
  validate({ params: kidParams, query: deleteProgressQuery }),
  controller.deleteProgress
);

// Active week
router.put('/kids/:kidId/active-week', parent, validate({ params: kidParams, body: activeWeekBody }), controller.setActiveWeek);
router.get('/kids/:kidId/missed-days', parent, validate({ params: kidParams }), controller.listMissedDays);
router.put('/kids/:kidId/missed-days', parent, validate({ params: kidParams, body: missedDayBody }), controller.saveMissedDay);
router.delete('/kids/:kidId/missed-days/:weekNumber/:day', parent, validate({ params: missedDayParams }), controller.deleteMissedDay);

export default router;
