# gharshala-backend

REST API for GharShala (Express 5 + TypeScript + Supabase). It is the **only** component that talks to
Supabase; the UI (`../gharshala-ui`) calls this API for every operation.

## Quick start

```bash
cp .env.example .env        # fill in SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, JWT_SECRET, ...
npm install
npm run dev                 # http://localhost:4000  (health: GET /health)
```

Apply the database schema with the Supabase CLI (`supabase db push`) or run the files in
`supabase/migrations/` in order. Seed reference data:

```bash
npm run seed:nios-projects  # NIOS subject projects catalog -> public.nios_subject_projects
npm run seed:nios-centres   # seed/nios_centres_*.csv      -> public.nios_centres
```

| Script | Purpose |
|---|---|
| `npm run dev` | Watch mode via tsx (loads `.env`) |
| `npm run build` / `npm start` | Bundle to `dist/server.js` with esbuild / run it |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Node test runner (`src/**/*.test.ts`) |

## Project structure

```
src/
  server.ts               process bootstrap + graceful shutdown
  app.ts                  express app: logging, helmet, CORS, JSON, rate limit, routes, errors
  config/env.ts           zod-validated environment (fails fast at boot)
  lib/                    supabase (service client), jwt, logger, mailer (Brevo), gemini, ownership, emailLookup
  middleware/             authenticate (token verification), validate (zod), rateLimit, errorHandler
  modules/<domain>/       <domain>.routes.ts -> .controller.ts -> .service.ts (+ .schemas.ts, .mappers.ts)
    auth/                 email OTP, password reset, session introspection
    parents/              parent register/login, profile, consent, kids, assessments, timetables
    content/              research facts, NIOS subject projects, NIOS centres, PIN code lookup
    lessons/              AI lesson tests (Gemini + deterministic fallback), attempts, chapter progress
    tutors/               directory, parent bookings, tutor portal, KYC documents
    activities/           directory, seat counts, parent bookings, provider portal
    admin/                bootstrap, login, dashboard snapshot, verification, moderation, notifications
    notifications/        recipient notifications (parent / tutor / provider)
  routes/index.ts         mounts all modules under /api/v1
  utils/                  ApiError, http response helpers, crypto helpers
scripts/                  seed scripts
seed/                     seed data files
supabase/migrations/      database schema & RPCs (the data contract)
```

Layering rule: **routes** declare middleware (auth, validation, rate limits) → **controllers** are thin
(read request, call service, send response) → **services** own business logic and all Supabase access.

## Authentication & token verification

1. A portal login endpoint (`POST /api/v1/{parents|tutors/auth|activities/auth|admin/auth}/login`) verifies
   credentials via the existing SECURITY DEFINER RPCs and returns an **access token** (HS256 JWT signed with
   `JWT_SECRET`, `iss`/`aud` checked, expiry `JWT_EXPIRES_IN`, admins `JWT_ADMIN_EXPIRES_IN`).
2. The UI sends it on every request: `Authorization: Bearer <token>`.
3. `authenticate(...roles)` (`src/middleware/authenticate.ts`) on each protected route:
   - rejects missing/invalid tokens (`401 UNAUTHORIZED`) and expired/revoked ones (`401 TOKEN_EXPIRED`),
   - enforces the allowed roles (`403 FORBIDDEN`),
   - re-validates the principal in Supabase: account exists, not blocked / soft-deleted, and for tutor /
     provider / admin the DB session (`sid` claim, stored as sha256 in `session_token_hash`) is still live —
     so sign-out, admin blocks and password resets revoke access (results cached `AUTH_SESSION_CACHE_TTL_SECONDS`),
   - attaches the claims to `req.auth` (`sub`, `role`, `email`, `sid`, `key`, ...).
4. Services scope every query to `req.auth` (e.g. kid ownership via `assertKidOwnedByParent`). Ids in the
   request body are never trusted for authorisation.

Roles: `parent`, `tutor`, `activity_provider`, `admin`.

Sign-up flows require email ownership proof: `POST /auth/otp/send` → `POST /auth/otp/verify` →
`verificationToken` passed to the register endpoint (single use).

## API conventions

- Base path `/api/v1`. Success: `{ "data": ... }`. Error: `{ "error": { "code", "message", "details?", "requestId" } }`.
- Status codes: 200/201/204, 400 `VALIDATION_ERROR`/`BAD_REQUEST`, 401, 403, 404, 409, 413, 415, 429, 502, 503.
- Every request has an `X-Request-Id` (echoed in logs and error bodies).
- Input is validated with zod in `<module>.schemas.ts`.

## Security notes

- `SUPABASE_SERVICE_ROLE_KEY` exists only here. It was previously injected into the browser bundle.
- Global rate limit + stricter limiter on credential/OTP endpoints + per-route AI limiter.
- helmet security headers, CORS allow-list (`CORS_ORIGINS`), JSON body limit 2 MB, KYC uploads 5 MB with
  magic-byte verification.
- OTP records and the token revocation list are in process memory — fine for one instance; move them to
  Redis (or a table) before running multiple instances.
- `SUPABASE_TUTOR_DOCS_BUCKET` must stay `tutor-verification-docs` unless the CHECK constraint on
  `tutor_verification_documents.bucket_id` is changed by a migration.
