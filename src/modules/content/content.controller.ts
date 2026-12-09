import type { Request, Response } from 'express';
import { validatedQuery } from '../../middleware/validate';
import { sendData } from '../../utils/http';
import type { PincodeParams, SubjectProjectsQuery } from './content.schemas';
import * as contentService from './content.service';
import { lookupPincode } from './pincode.service';

const PUBLIC_CACHE_1H = 'public, max-age=3600, stale-while-revalidate=86400';
const PUBLIC_CACHE_10M = 'public, max-age=600, stale-while-revalidate=3600';

export async function getResearchFacts(_req: Request, res: Response) {
  const facts = await contentService.listResearchFacts();
  res.set('Cache-Control', PUBLIC_CACHE_1H);
  sendData(res, facts);
}

export async function getNiosSubjectProjects(_req: Request, res: Response) {
  const { stageCode } = validatedQuery<SubjectProjectsQuery>(res);
  const result = await contentService.listNiosSubjectProjects(stageCode);
  res.set('Cache-Control', PUBLIC_CACHE_1H);
  sendData(res, result);
}

export async function getNiosCentres(_req: Request, res: Response) {
  const result = await contentService.listNiosCentres();
  res.set('Cache-Control', PUBLIC_CACHE_10M);
  sendData(res, result);
}

export async function getPincode(req: Request<PincodeParams>, res: Response) {
  const { result, cacheable } = await lookupPincode(req.params.pincode);
  res.set('Cache-Control', cacheable ? 'public, max-age=86400' : 'no-store');
  sendData(res, result);
}
