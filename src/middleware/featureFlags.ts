/**
 * Feature guards. While a feature is switched off its API answers 503 SERVICE_UNAVAILABLE
 * ("coming soon"), so hiding it in the UI cannot be bypassed by calling the API directly.
 */
import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { ApiError } from '../utils/ApiError';

/** Parent neighbourhood-circle routes (COMMUNITY_ENABLED). Admin circle tools are not guarded. */
export function requireCommunityEnabled(_req: Request, _res: Response, next: NextFunction): void {
  if (env.features.community) return next();
  next(ApiError.serviceUnavailable('Neighbourhood circles are coming soon.', { feature: 'community' }));
}
