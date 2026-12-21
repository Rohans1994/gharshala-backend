import type { Request, Response } from 'express';
import { requireAuth } from '../../middleware/authenticate';
import { validatedQuery } from '../../middleware/validate';
import { sendCreated, sendData, sendNoContent } from '../../utils/http';
import type {
  ActiveWeekBody,
  CreateAttemptBody,
  CreateTestBody,
  DeleteLessonTestsQuery,
  DeleteProgressQuery,
  ListTestsQuery,
  ProgressQuery,
  UpdateTestBody,
  UpsertProgressBody,
  MissedDayBody,
  MissedDayParams,
} from './lessons.schemas';
import * as service from './lessons.service';

type KidParams = { kidId: string };
type TestParams = { testId: string };
type AttemptParams = { attemptId: string };

// --- Lesson tests ---

export async function listTests(req: Request, res: Response) {
  const auth = requireAuth(req);
  sendData(res, await service.listLessonTests(auth.sub, validatedQuery<ListTestsQuery>(res)));
}

export async function getTest(req: Request<TestParams>, res: Response) {
  const auth = requireAuth(req);
  sendData(res, await service.getLessonTest(auth.sub, req.params.testId));
}

export async function createOrFetchTest(req: Request<Record<string, string>, unknown, CreateTestBody>, res: Response) {
  const auth = requireAuth(req);
  // Create-or-fetch: may return an existing set, so 200 rather than 201.
  sendData(res, await service.createOrFetchLessonTest(auth.sub, req.body));
}

export async function updateTest(req: Request<TestParams, unknown, UpdateTestBody>, res: Response) {
  const auth = requireAuth(req);
  sendData(res, await service.updateLessonTestDuration(auth.sub, req.params.testId, req.body.durationMinutes));
}

export async function deleteTest(req: Request<TestParams>, res: Response) {
  const auth = requireAuth(req);
  await service.deleteLessonTest(auth.sub, req.params.testId);
  sendNoContent(res);
}

export async function deleteTestsForLesson(req: Request, res: Response) {
  const auth = requireAuth(req);
  await service.deleteLessonTestsForLesson(auth.sub, validatedQuery<DeleteLessonTestsQuery>(res));
  sendNoContent(res);
}

// --- Attempts ---

export async function listAttempts(req: Request<KidParams>, res: Response) {
  const auth = requireAuth(req);
  sendData(res, await service.listKidTestAttempts(auth.sub, req.params.kidId));
}

export async function createAttempt(req: Request<KidParams, unknown, CreateAttemptBody>, res: Response) {
  const auth = requireAuth(req);
  sendCreated(res, await service.evaluateAndSaveAttempt(auth.sub, req.params.kidId, req.body));
}

export async function deleteAttempt(req: Request<AttemptParams>, res: Response) {
  const auth = requireAuth(req);
  await service.deleteKidTestAttempt(auth.sub, req.params.attemptId);
  sendNoContent(res);
}

// --- Progress ---

export async function listProgress(req: Request<KidParams>, res: Response) {
  const auth = requireAuth(req);
  const { stageCode } = validatedQuery<ProgressQuery>(res);
  sendData(res, await service.listKidLessonProgress(auth.sub, req.params.kidId, stageCode));
}

export async function upsertProgress(req: Request<KidParams, unknown, UpsertProgressBody>, res: Response) {
  const auth = requireAuth(req);
  sendData(res, await service.upsertKidLessonProgress(auth.sub, req.params.kidId, req.body));
}

export async function deleteProgress(req: Request<KidParams>, res: Response) {
  const auth = requireAuth(req);
  await service.deleteKidLessonProgress(auth.sub, req.params.kidId, validatedQuery<DeleteProgressQuery>(res));
  sendNoContent(res);
}

// --- Active week ---

export async function setActiveWeek(req: Request<KidParams, unknown, ActiveWeekBody>, res: Response) {
  const auth = requireAuth(req);
  sendData(res, await service.setKidActiveWeekNumber(auth.sub, req.params.kidId, req.body));
}

// --- Missed study days ---

export async function listMissedDays(req: Request<KidParams>, res: Response) {
  const auth = requireAuth(req);
  sendData(res, await service.listKidMissedDays(auth.sub, req.params.kidId));
}

export async function saveMissedDay(req: Request<KidParams, unknown, MissedDayBody>, res: Response) {
  const auth = requireAuth(req);
  sendData(res, await service.saveKidMissedDay(auth.sub, req.params.kidId, req.body));
}

export async function deleteMissedDay(req: Request<Record<string, string>>, res: Response) {
  const auth = requireAuth(req);
  const params = req.params as unknown as MissedDayParams;
  sendData(res, await service.deleteKidMissedDay(auth.sub, params.kidId, params.weekNumber, params.day));
}
