# AGENTS.md — EduConnect Project Guidelines

## 1. Project Overview & Objectives

EduConnect is a browser-based peer learning and academic support platform organized around university course communities for four user classes: **Visitor**, **Student**, **Peer Mentor**, and **Administrator**.

- **Repository Scope (Backend Only):** This repository (`educonnect-backend`) covers **only the backend** — Express 5 REST API, PostgreSQL + `pgvector` schema/migrations, external integration adapters, background jobs, and automated tests. Frontend development is out of scope here and lives in a separate repository.
- **Primary Sources of Truth:** [SRS.pdf](./docs/SRS.pdf) (functional/non-functional requirements and business rules BR-1 to BR-10) and [SDS.pdf](./docs/SDS.pdf) (five-layer architecture, subsystems SS-1 to SS-9, 32-table PostgreSQL schema).
- **Delivery Roadmap:** [implementation_plan.md](./docs/implementation_plan.md) defines the ~30% backend MVP across six dependency-ordered phases: Foundation, Better Auth + RBAC (without email verification or email sending), Course Communities, Academic Q&A, Semantic Search + Keyword Fallback, and Resources.
- **Priority:** Deliver clean, working end-to-end backend workflows over non-essential extras.

---

## 2. Technology Stack & Architecture

Follow the SDS five-layer client-server modular monolith. Do **not** introduce microservices, Redis, or external message brokers. Only the Backend, Database, and External Integrations layers live in this repository (the Frontend/Presentation layer is developed separately).

- **Frontend (Presentation — External Repo):** Next.js (App Router), React, TypeScript (Vercel). Calls this backend REST API only; out of scope in `educonnect-backend`.
- **Backend (Application & Services):** Single modular **Express 5 + TypeScript** API (Node >= 22, ESM) using Drizzle ORM, Zod 4, Pino, Helmet, CORS, and Vitest + Supertest (Render).
- **Database (Data):** **PostgreSQL 15+** with **`pgvector`** (**local PostgreSQL** during development; **Supabase PostgreSQL** after implementation via `DATABASE_URL`) — single data store for relational records, Better Auth sessions, 768-dim cosine HNSW vectors, `tsvector` GIN full-text search, and the in-database `job` queue.
- **External Integrations (Integration):** Wrapped behind replaceable adapters in `src/integrations/`:
  - **Supabase Storage** (private bucket, <= 25 MB uploads).
  - **Gemini API** (768-dim embeddings).
  - _Post-MVP:_ **Resend** (email verification and password reset emails), **Jitsi Meet**, and **Socket.IO**.
- **Layer Boundary & Fallbacks:** Only `src/modules/` (services layer) may invoke `src/integrations/`. External failures must degrade gracefully (e.g., Gemini unavailable or daily quota reached -> PostgreSQL `tsvector` keyword search).

---

## 3. Coding Conventions & Project Structure

- **Design Style:** Procedural and functional modular design (stateless route handlers, plain service functions, and focused repository functions; avoid OOP class hierarchies outside `AppError`). Prefer simple, readable, maintainable code.
- **File Size & Modularity:** Split files into smaller, logically separated modules (e.g., by sub-resource such as `qa`, `answers`, `comments`) whenever a file becomes overly long (roughly > 300–400 lines) or mixes multiple distinct responsibilities. Keep shared helpers minimal, preserve acyclic imports, and avoid unnecessary wrapper abstractions.
- **DRY & Repository Layering:**
  - Keep database queries (`SELECT`, `INSERT`, `UPDATE`, `DELETE`, joins, counts, pagination) in dedicated `*.repository.ts` files and keep business rules, validation, orchestration, and domain error mapping in `*.service.ts` files.
  - Eliminate repeated code proactively: extract small, focused helpers for repeated column projections, joins, subqueries, filter predicates, pagination metadata/offset calculations, row mappers, and shared utilities (e.g., `extractPgError` in `src/utils/pg-error.ts`).
  - Keep helpers local and focused—do **not** introduce over-engineered generic query builders, base repository classes, or speculative abstractions for one-off queries.
- **TypeScript & Tooling:** `strict: true`, `noUncheckedIndexedAccess: true`, `moduleResolution: "NodeNext"` (**use `.js` extensions on relative TS imports**), `@typescript-eslint/consistent-type-imports` (`import type`), ESLint, and `oxfmt`.
- **Directory Layout:**
  - `src/app.ts`, `src/server.ts` — Express app factory and server bootstrap/shutdown.
  - `src/config/` — Zod-validated `env.ts` and Pino `logger.ts`.
  - `src/constants/` — Shared SRS/SDS `limits.ts`, `error-codes.ts`, and `messages.ts`.
  - `src/db/` — Drizzle pool/client (`index.ts` exporting `DbOrTx`/`DbTransaction`), schema files (`schema/index.ts`), and migrations (`migrations/`).
  - `src/middleware/` — `validate.middleware.ts`, `error.middleware.ts`, `not-found.middleware.ts`, and auth/RBAC/membership guards.
  - `src/modules/` — Feature subsystems (`SS-1` to `SS-9`) with routes, handlers, services, repositories, and Zod schemas.
  - `src/integrations/` — External provider adapters (Supabase Storage, Gemini; post-MVP: Resend).
  - `src/jobs/` — In-process background job runner backed by the `job` table.
  - `src/routes/index.ts` — Mounts feature routers under `/api/v1`.
  - `src/utils/` — `api-response.ts`, `app-error.ts`, and shared utilities (`pg-error.ts`).
  - `tests/unit/`, `tests/integration/` — Vitest and Supertest test suites.

---

## 4. Backend API & Database Guidelines

### API Guidelines

- Mount all routes under `/api/v1` and return JSON using helpers in [api-response.ts](./src/utils/api-response.ts) (`sendSuccess`, `sendCreated`, `sendNoContent`, `sendError`).
- Validate all `body`, `query`, and `params` on the server with `validate(...)` ([validate.middleware.ts](./src/middleware/validate.middleware.ts)) and read parsed values from `res.locals.validated`.
- Throw domain errors via factories in [app-error.ts](./src/utils/app-error.ts) (`badRequest`, `unauthorized`, `forbidden`, `notFound`, `conflict`, `tooManyRequests`, `serviceUnavailable`). Never expose stack traces or internal errors to clients.
- Keep standard write requests fast (< 2 s); enqueue slow tasks (e.g., embeddings; transactional emails post-MVP) into the in-DB `job` table.

### Database Guidelines

- Define schemas in `src/db/schema/` (re-exported from `src/db/schema/index.ts`) and manage all changes via Drizzle migrations (`npm run db:generate`, `npm run db:migrate`).
- Follow SDS conventions: `uuid` PKs (`gen_random_uuid()`) for URL-exposed entities, `bigint identity` for append-only logs/queues, composite PKs for associative tables, UTC `timestamptz`, `CHECK` constraints for fixed enums, and status-based retirement/soft-delete instead of hard deletes.
- Preserve core SDS indexes/constraints: unified `post` table (`ix_post_feed`, `uq_post_one_accepted`, partial HNSW `ix_post_embedding_hnsw` and partial GIN `ix_post_search_gin` filtered to `status = 'published' AND post_type <> 'comment'`), `uq_community_code`, and self-vote prevention on `answer_vote`.
- Accept `DbOrTx` in repository and service functions when operations participate in transactions.

---

## 5. Authentication, Authorization & Security Requirements

- **MVP Auth (Better Auth — No Email Verification / No Emails in MVP):** Use **Better Auth** with PostgreSQL-backed sessions. **Email verification and transactional emails (including password reset via Resend) are deferred to post-MVP** (`requireEmailVerification: false`); accounts activate immediately upon registration.
- **Roles & Registration:** Roles are `student`, `peer_mentor`, and `admin`. Public registration allows only `student` or `peer_mentor` (BR-1); passwords must be >= 8 characters (NFR-14).
- **Session & Lockout Rules ([limits.ts](./src/constants/limits.ts)):**
  - 30-minute session inactivity timeout; immediate revocation on logout or suspension (and on password reset post-MVP, NFR-15).
  - 5 consecutive failed login attempts trigger a 15-minute lockout with generic authentication error messages (FR-006, NFR-15).
  - _(Post-MVP)_ Password reset tokens expire after 1 hour (NFR-15).
- **Server-Side RBAC & Membership Guards:** Enforce `requireAuth` and `requireRole(...)` on 100% of protected endpoints (NFR-16), and `requireCommunityMember` on community posting/upload routes (BR-2). Never rely on client-side checks.
- **Data, AI & File Security:**
  - Never log passwords, tokens, or secrets.
  - Strip PII before sending text to Gemini (FR-042) and enforce the 50 AI requests/day per-user limit (BR-10).
  - Validate file MIME type (PDF, DOCX, PPTX, TXT, PNG, JPEG, MP4) and <= 25 MB size server-side; store in private Supabase Storage and serve only via short-lived signed URLs to authenticated users (NFR-18).

---

## 6. Testing Expectations

- Write unit tests in `tests/unit/` for business logic and Supertest integration tests in `tests/integration/` for endpoints, auth/RBAC, validation, and fallbacks.
- Maintain **>= 70%** test coverage across lines, functions, branches, and statements (enforced in [vitest.config.ts](./vitest.config.ts), per NFR-25).
- Run `npm run check` (`typecheck`, `lint`, `format:check`, `test`) and ensure all checks pass before completing any task.
- Verify Drizzle migrations apply cleanly and cover both happy paths and failure/fallback paths (`401`/`403` RBAC checks, self-vote rejection, Gemini failure -> keyword fallback, upload validation/retry).

---

## 7. Implementation Workflow & Restrictions

- **Phased Execution:** Implement features strictly in the dependency order of [implementation_plan.md](./docs/implementation_plan.md) (Phases 1–6). Do not build post-MVP features unless explicitly asked.
- **Git & Branching Workflow:**
  - Commit all pending work before starting the next task or phase.
  - Create a new feature branch from `main` for each feature or phase (e.g., `feat/phase-1-foundation`), and merge it into `main` after the feature is complete and verified with `npm run check`.
  - **Always wait for the user's explicit review and approval before creating a commit** (and before pushing or merging).
- **Library Docs via Context7:** Always use Context7 (`resolve-library-id` and `query-docs`) to consult the latest official documentation before writing code for project libraries (Better Auth, Drizzle ORM, Express 5, Zod 4, Supabase JS, Gemini SDK, Resend, Vitest).
- **Strict Restrictions:**
  - Do **not** add unnecessary dependencies, abstractions, or architectural complexity.
  - Do **not** make unapproved architectural or schema changes that diverge from [SRS.pdf](./docs/SRS.pdf), [SDS.pdf](./docs/SDS.pdf), and [implementation_plan.md](./docs/implementation_plan.md); stop and ask if a conflict arises.
  - Clean up unused or dead code promptly whenever it is replaced or no longer needed.
  - Keep every change minimal, scoped to the current phase/task, and verified with `npm run check`.

---

## 8. Documentation Reference

Consult the relevant documentation file before making changes in that area, and **update the corresponding documentation in the same task whenever its implementation changes**:

| Task / Area                                                               | Authoritative Documentation                                  |
| :------------------------------------------------------------------------ | :----------------------------------------------------------- |
| Architecture, layers, modules, or external integration changes            | [docs/architecture.md](./docs/architecture.md)               |
| Database schema, migrations, indexes, or constraint changes               | [docs/database.md](./docs/database.md)                       |
| API endpoints, validation schemas, response formats, or error handling    | [docs/api-specification.md](./docs/api-specification.md)     |
| Architectural or technical decisions & trade-offs                         | [docs/decisions.md](./docs/decisions.md)                     |
| Environment variables, local setup, migrations, or CLI commands           | [docs/setup.md](./docs/setup.md)                             |
| Project phases, MVP scope, and implementation tasks                       | [docs/implementation_plan.md](./docs/implementation_plan.md) |
| Current implementation status and completed tasks                         | [docs/progress.md](./docs/progress.md)                       |
| Functional/non-functional requirements and business rules (BR-1 to BR-10) | [docs/SRS.pdf](./docs/SRS.pdf)                               |
| Target system design, subsystem interfaces, and full 32-table ERDs        | [docs/SDS.pdf](./docs/SDS.pdf)                               |

- Keep **implemented** vs. **planned** sections accurate whenever features move from planned to in-progress or verified.
- Never modify `docs/SRS.pdf` or `docs/SDS.pdf`, and do not alter roadmap scope in `docs/implementation_plan.md` without explicit approval.
