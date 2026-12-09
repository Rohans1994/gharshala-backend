import type { Response } from 'express';

/**
 * Standard success envelope: `{ "data": <payload> }`.
 * Keep controllers thin: call the service, then `sendData(res, result)`.
 */
export function sendData<T>(res: Response, data: T, status = 200): Response {
  return res.status(status).json({ data });
}

export function sendCreated<T>(res: Response, data: T): Response {
  return sendData(res, data, 201);
}

export function sendNoContent(res: Response): Response {
  return res.status(204).end();
}
