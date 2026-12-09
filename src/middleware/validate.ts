/**
 * Request validation middleware backed by zod.
 *
 *   router.post('/kids', authenticate('parent'), validate({ body: createKidSchema }), controller.createKid);
 *
 * Parsed (and coerced/defaulted) values replace `req.body` / `req.params`; parsed query
 * values are exposed on `res.locals.query` because `req.query` is a read-only getter in Express 5.
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { z, type ZodType } from 'zod';
import { ApiError } from '../utils/ApiError';

interface ValidationSchemas {
  body?: ZodType;
  params?: ZodType;
  query?: ZodType;
}

function formatIssues(error: z.ZodError) {
  return error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }));
}

export function validate(schemas: ValidationSchemas): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const parts = ['params', 'query', 'body'] as const;
    for (const part of parts) {
      const schema = schemas[part];
      if (!schema) continue;
      const result = schema.safeParse(part === 'body' ? (req.body ?? {}) : req[part]);
      if (!result.success) {
        const details = formatIssues(result.error);
        return next(
          new ApiError(400, 'VALIDATION_ERROR', details[0]?.message || 'Invalid request.', {
            details,
          })
        );
      }
      if (part === 'query') {
        res.locals.query = result.data;
      } else {
        (req as unknown as Record<string, unknown>)[part] = result.data;
      }
    }
    next();
  };
}

/** Typed accessor for validated query params set by `validate({ query })`. */
export function validatedQuery<T>(res: Response): T {
  return res.locals.query as T;
}
