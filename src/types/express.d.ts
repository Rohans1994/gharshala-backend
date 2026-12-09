import type { VerifiedAccessToken } from '../lib/jwt';

declare global {
  namespace Express {
    interface Request {
      /** Populated by the `authenticate` middleware after the bearer token is verified. */
      auth?: VerifiedAccessToken;
      /** Correlation id for logs / error responses. */
      id?: string | number | object;
    }
  }
}

export {};
