import type { Request, Response } from 'express';
import { requireAuth } from '../../middleware/authenticate';
import { sendData } from '../../utils/http';
import type { EditChapterBody, EnsureSubjectBody, RegenerateBody } from './customSubjects.schemas';
import * as service from './customSubjects.service';

type KidParams = { kidId: string };
type SubjectParams = { kidId: string; subjectId: string };

export async function list(req: Request<KidParams>, res: Response) {
  const auth = requireAuth(req);
  sendData(res, await service.listCustomSubjects(auth.sub, req.params.kidId));
}

export async function ensure(req: Request<KidParams, unknown, EnsureSubjectBody>, res: Response) {
  const auth = requireAuth(req);
  sendData(res, { subject: await service.ensureCustomSubject(auth.sub, req.params.kidId, req.body) });
}

export async function regenerate(req: Request<SubjectParams, unknown, RegenerateBody>, res: Response) {
  const auth = requireAuth(req);
  sendData(res, { subject: await service.regenerateCustomSubject(auth.sub, req.params.kidId, req.params.subjectId, req.body ?? {}) });
}

export async function editChapter(req: Request<Record<string, string>, unknown, EditChapterBody>, res: Response) {
  const auth = requireAuth(req);
  const { kidId, subjectId, chapterNumber } = req.params;
  sendData(res, { subject: await service.editCustomChapter(auth.sub, kidId, subjectId, Number(chapterNumber), req.body) });
}
