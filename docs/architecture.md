# EduConnect Backend Architecture

This document describes the system architecture, technology stack, module organization, and component interactions of `educonnect-backend`. It reflects the **current codebase** on branch `feat/phase-3-course-communities` and clearly separates implemented components from planned MVP and post-MVP work.

For target system design models and full subsystem specifications, see [SDS.pdf](./SDS.pdf). For phased delivery scope and current task completion, see [implementation_plan.md](./implementation_plan.md) and [progress.md](./progress.md).

---

## 1. System Overview & Repository Scope

EduConnect follows a **five-layer client-server modular monolith** architecture (SDS Section 3.1). There are no microservices, Redis instances, or external message brokers.

- **Presentation Layer (External Repository):** Next.js (App Router), React, TypeScript (hosted on Vercel). Out of scope in this repository; communicates solely over the backend REST API (and Socket.IO post-MVP).
- **This Repository (`educonnect-backend`):** Owns the **Application**, **Services**, **Data**, and **Integration** layers:
  - **Application Layer:** Express 5 HTTP server, security/logging/CORS middleware, Better Auth HTTP handler, Zod request validation, RBAC/membership guards, centralized error handler, and (planned) in-process job runner.
  - **Services Layer:** Feature subsystems (`src/modules/`) organized procedurally into stateless route handlers (`*.routes.ts`), business-logic services (`*.service.ts`), focused repositories (`*.repository.ts`), and Zod schemas (`*.schemas.ts`).
  - **Data Layer:** Single PostgreSQL 15+ database with `pgvector`, accessed through Drizzle ORM (`src/db/`).
  - **Integration Layer:** Replaceable adapters in `src/integrations/` wrapping external providers so credentials stay server-side and failures degrade gracefully.

---

## 2. Technology Stack

### Implemented

| Category           | Technology & Version                                                                            | Source / Purpose                                                                           |
| :----------------- | :---------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------- |
| Runtime & Language | Node.js `>= 22.0.0`, TypeScript `^6.0.3` (ESM, `NodeNext`)                                      | `package.json`, `tsconfig.json`                                                            |
| Web Framework      | Express `^5.3.0`                                                                                | `src/app.ts`, `src/server.ts`                                                              |
| Security & HTTP    | Helmet `^8.3.0`, CORS `^2.8.6` (`credentials: true`)                                            | `src/app.ts`                                                                               |
| Logging            | Pino `^10.4.0`, `pino-http ^11.0.0`, `pino-pretty ^13.2.0`                                      | `src/config/logger.ts` (redacts auth headers, cookies, passwords, tokens)                  |
| Validation         | Zod `^4.6.7`                                                                                    | `src/config/env.ts`, `src/middleware/validate.middleware.ts`, `src/modules/*/*.schemas.ts` |
| Database & ORM     | PostgreSQL 15+ with `pgvector`, Drizzle ORM `^0.45.4`, `pg ^8.23.1`, `drizzle-kit ^0.31.11`     | `src/db/`, `drizzle.config.ts`                                                             |
| Authentication     | Better Auth `^1.7.30` (Drizzle/PostgreSQL adapter)                                              | `src/modules/auth/auth.config.ts`                                                          |
| Object Storage     | `@supabase/supabase-js ^2.120.0` (private bucket)                                               | `src/integrations/storage.ts`                                                              |
| Testing & Quality  | Vitest `^5.1.2` (`@vitest/coverage-v8`), Supertest `^7.3.2`, ESLint `^10.16.0`, `oxfmt ^0.82.0` | `vitest.config.ts`, `eslint.config.mjs`, `.oxfmtrc.json`                                   |

### Planned (Not Yet Installed / Implemented)

| Category            | Technology                                                       | Target Phase                                                                                                                                                     |
| :------------------ | :--------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AI Embeddings       | Gemini API SDK (`src/integrations/gemini.ts`)                    | MVP Phase 5 (Search & AI)                                                                                                                                        |
| Background Jobs     | In-process worker backed by PostgreSQL `job` table (`src/jobs/`) | MVP Phase 5 (currently `.gitkeep`)                                                                                                                               |
| Transactional Email | Resend (`src/integrations/email.ts`)                             | Post-MVP (deferred with email verification & password reset; see [decisions.md](./decisions.md#dec-04-exclusion-of-email-verification-and-email-sending-in-mvp)) |
| Real-Time & Video   | Socket.IO (`src/realtime/`), Jitsi Meet                          | Post-MVP (`SS-4`, `SS-7`; `src/realtime/` is currently `.gitkeep`)                                                                                               |

---

## 3. Layered Architecture & Request Lifecycle

```mermaid
flowchart TD
    Client["Next.js Web Client (External Repo)"] -->|"HTTPS / Cookie Session"| App["Application Layer (src/app.ts)"]

    subgraph Backend["educonnect-backend (Express 5 Modular Monolith)"]
        App --> AuthMount["Better Auth Handler (/api/v1/auth/*splat)"]
        App --> JsonParser["express.json (1mb limit)"]
        JsonParser --> Router["API Router (/api/v1 — src/routes/index.ts)"]
        Router --> Guards["Middleware (requireAuth, requireRole, requireCommunityMember, validate)"]
        Guards --> Services["Services Layer (src/modules/*/*.service.ts)"]
        Services --> Repos["Repository Layer (src/modules/*/*.repository.ts)"]
        Services --> Integrations["Integration Adapters (src/integrations/)"]
        Repos --> DBClient["Drizzle ORM + pg Pool (src/db/index.ts)"]
        AuthMount --> DBClient
        Router --> Errors["notFoundMiddleware -> errorMiddleware"]
    end

    DBClient --> PG[("PostgreSQL 15+ & pgvector")]
    Integrations --> Storage["Supabase Storage (Private Bucket)"]
    Integrations -.->|"Phase 5 (Planned)"| Gemini["Gemini API (768-dim Embeddings)"]
```

### Express Middleware Pipeline (`src/app.ts`)

Order is security- and parsing-sensitive:

1. `app.disable('x-powered-by')`
2. `helmet()` — standard HTTP security headers
3. `cors({ origin: env.CORS_ORIGIN, credentials: true })` — cookie-authenticated cross-origin requests
4. `pinoHttp({ logger, autoLogging: env.NODE_ENV !== 'test' })` — structured request logging with secret redaction
5. `app.all('/api/v1/auth/*splat', toNodeHandler(auth))` — mounted **before** `express.json()` so Better Auth reads the raw request body stream
6. `express.json({ limit: MAX_JSON_BODY_SIZE })` — JSON body parser capped at `1mb` (`src/constants/limits.ts`)
7. `app.use('/api/v1', apiRouter)` — feature and health routes (`src/routes/index.ts`)
8. `notFoundMiddleware` — converts unmatched routes to `404 NOT_FOUND`
9. `errorMiddleware` — normalizes `AppError`, `ZodError`, PostgreSQL errors (`23505`, `23503`, `22P02`), and unexpected errors into the standard JSON error envelope without leaking internals

### Server Bootstrap & Shutdown (`src/server.ts`)

`src/server.ts` builds the app via `createApp()`, listens on `env.PORT`, and handles `SIGINT` and `SIGTERM` by closing the HTTP server and draining the PostgreSQL connection pool (`closeDb()`).

---

## 4. Backend Modules & Subsystem Status

| Subsystem / Area                 | Code Locations                                                                                                                                                                                                           | Responsibilities                                                                                                                                                                                                                                                           | Status                                                                                              |
| :------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------- |
| **Foundation**                   | `src/app.ts`, `src/server.ts`, `src/config/`, `src/constants/`, `src/db/index.ts`, `src/middleware/{validate,error,not-found}.middleware.ts`, `src/routes/health.routes.ts`, `src/utils/`, `src/integrations/storage.ts` | App factory, Zod env validation, Pino logger, shared limits/messages/error codes, DB pool & health check, response/error helpers, private Supabase Storage adapter                                                                                                         | **Implemented & Verified** (Phase 1)                                                                |
| **SS-1: Identity & Access**      | `src/modules/auth/`, `src/middleware/auth.middleware.ts`, `src/db/schema/auth.ts`, `src/db/seed.ts`                                                                                                                      | Better Auth email/password sign-up/sign-in/sign-out (no email verification), 30-min idle sessions, 5-attempt / 15-min brute-force lockout, suspension blocking & session revocation, `requireAuth` & `requireRole`, `/users/me`, `/admin/users/:userId/status`, admin seed | **Implemented & Verified** (Phase 2; emails excluded)                                               |
| **SS-2: Course Communities**     | `src/modules/communities/`, `src/middleware/community-member.middleware.ts`, `src/db/schema/community.ts`                                                                                                                | Admin create/edit/archive/list communities, authenticated browse/search/detail, join/leave, "My Courses", `requireCommunityMember` guard                                                                                                                                   | **Implemented in Code — In Progress** (Phase 3 on `feat/phase-3-course-communities`; tests pending) |
| **SS-2: Academic Q&A**           | _Not yet created_                                                                                                                                                                                                        | Questions, answers, comments, answer voting (no self-vote), single accepted answer, thread state rules                                                                                                                                                                     | **Planned** (MVP Phase 4)                                                                           |
| **SS-6: Search & AI**            | `src/jobs/.gitkeep` (placeholder)                                                                                                                                                                                        | Async `embed_content` job runner, Gemini 768-dim embeddings (PII-stripped), `pgvector` semantic search, 50/day quota, PostgreSQL `tsvector` keyword fallback                                                                                                               | **Planned** (MVP Phase 5)                                                                           |
| **SS-3: Academic Resources**     | _Not yet created_ (uses `src/integrations/storage.ts`)                                                                                                                                                                   | Two-step resource upload (<= 25 MB, allowed MIME types), retry keeping metadata, listing, signed preview/download URLs                                                                                                                                                     | **Planned** (MVP Phase 6)                                                                           |
| **SS-4, SS-5, SS-7, SS-8, SS-9** | `src/realtime/.gitkeep` (placeholder for SS-7)                                                                                                                                                                           | Study Groups & Jitsi Meet, Peer Mentorship, Socket.IO Chat & Notifications, Reputation, AI Moderation & Audit Logs                                                                                                                                                         | **Deferred** (Post-MVP)                                                                             |

---

## 5. Component Interactions & Layer Boundaries

- **Route -> Middleware -> Service -> Repository -> DB:**
  - Route handlers (`*.routes.ts`) stay thin: they compose guards (`requireAuth`, `requireRole`, `requireCommunityMember`) and `validate(...)`, read parsed input from `res.locals.validated` and auth/community context from `res.locals.auth` / `res.locals.community` (typed in `src/types/express.d.ts`), call service functions, and return JSON via `src/utils/api-response.ts`.
  - Services (`*.service.ts`) enforce business rules, orchestrate transactions, and map domain/PostgreSQL errors (using `extractPgError` in `src/utils/pg-error.ts`) to `AppError` factories (`src/utils/app-error.ts`).
  - Repositories (`*.repository.ts`) encapsulate Drizzle SQL queries and accept an optional `executor: DbOrTx = db` parameter (`src/db/index.ts`) so callers can run multi-step operations atomically inside `db.transaction(...)`.
  - Note: `src/modules/auth/` currently queries Drizzle directly inside `auth.service.ts` and `lockout.service.ts`; `src/modules/communities/` introduces the full `*.repository.ts` + `*.service.ts` separation.
- **Strict Integration Boundary:** Only `src/modules/` (services layer) may invoke `src/integrations/`. Route handlers and repositories must not call external SDKs directly.
- **External Adapters & Fallbacks:**
  - **Implemented — Supabase Storage (`src/integrations/storage.ts`):** Lazily initializes a server-side `@supabase/supabase-js` client (`persistSession: false`, `autoRefreshToken: false`) targeting the private bucket `env.SUPABASE_STORAGE_BUCKET` (`educonnect-resources`). Exports `uploadFile`, `deleteFile`, `deleteFiles`, and `createSignedUrl` (default expiry `300s`). Missing config or upstream failures log internally and throw `503 SERVICE_UNAVAILABLE`.
  - **Planned — Gemini API & Job Queue (Phase 5):** Embedding generation runs asynchronously via the in-DB `job` table so write endpoints stay under 2 seconds; search falls back to PostgreSQL `tsvector` keyword search when Gemini is unavailable or a user hits the 50 requests/day limit (`DAILY_AI_REQUEST_LIMIT`).

---

## Related Documentation

- [database.md](./database.md) — Schema, entities, constraints, indexes, and ERD references
- [api-specification.md](./api-specification.md) — Implemented endpoints, request/response formats, and error handling
- [decisions.md](./decisions.md) — Architectural and technical decision log
- [setup.md](./setup.md) — Local setup, environment variables, migrations, and commands
- [implementation_plan.md](./implementation_plan.md) & [progress.md](./progress.md) — MVP roadmap and task status
