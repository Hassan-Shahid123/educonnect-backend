# EduConnect Backend MVP Progress

Tracks completion of the backend MVP defined in [implementation_plan.md](./implementation_plan.md). Checkboxes are marked (`[x]`) once each task is implemented and verified with `npm run check`.

---

## Phase 1: Project Foundation

### Task 1 — Environment, Database (`pgvector`) & Health Check

- [x] Extend `src/config/env.ts` to validate `BETTER_AUTH_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`, `GEMINI_API_KEY`, and `RESEND_API_KEY` (with `.env.example` and `tests/setup.ts` updated)
- [x] Add custom Drizzle migration enabling `pgvector` (`CREATE EXTENSION IF NOT EXISTS vector`) and verify `npm run db:migrate` against local PostgreSQL
- [x] Update `src/db/index.ts` and `GET /api/v1/health` to verify PostgreSQL connectivity and `pgvector` availability
- [x] Add unit and integration tests for environment validation (`tests/unit/env.test.ts`) and health check responses (`tests/integration/health.test.ts`)

### Task 2 — Private Supabase Storage Adapter

- [x] Provision private Supabase Storage bucket `educonnect-resources` (`public = false`, 25 MB limit, allowed MIME types)
- [x] Install `@supabase/supabase-js` and implement `src/integrations/storage.ts` (`uploadFile`, `deleteFile`, `deleteFiles`, `createSignedUrl`)
- [x] Add unit tests (`tests/unit/storage.test.ts`) and verify live private bucket upload, blocked public access, signed URL download, and cleanup

---

## Phase 2: Authentication & Server-Side RBAC (Better Auth — No Email Verification / No Emails in MVP)

### Task 1 — Dependencies, Environment, Auth Constants & Drizzle Auth Schema

- [x] Install `better-auth` and add `db:seed` script to `package.json` (Resend / email sending excluded from MVP)
- [x] Update `src/config/env.ts` (`BETTER_AUTH_URL`, optional `RESEND_API_KEY`), `.env.example`, `tests/setup.ts`, `tests/unit/env.test.ts`, `src/constants/limits.ts`, and `src/constants/messages.ts`
- [x] Define Drizzle auth schema (`app_user`, `auth_session`, `auth_account`, `auth_verification`) in `src/db/schema/auth.ts` with `uuid` PKs, `timestamptz`, `CHECK` constraints, and FK indexes
- [x] Generate and apply migration `0001_create_auth_tables.sql` via `drizzle-kit generate` and `npm run db:migrate`

### Task 2 — Better Auth Configuration, Registration Guard, Lockout & Sessions

- [x] Implement `src/modules/auth/lockout.service.ts` (5 consecutive failures -> 15-minute lockout, expiry reset) and `src/modules/auth/auth.service.ts` (`revokeUserSessions`, `setAccountStatus`, `changeUserRole`)
- [x] Configure Better Auth (`src/modules/auth/auth.config.ts`) with Drizzle/PostgreSQL adapter, `requireEmailVerification: false`, registration role validation (`student` | `peer_mentor` only, password >= 8 chars, duplicate email rejection), 30-minute session inactivity timeout, immediate logout invalidation, and suspended-account login blocking
- [x] Mount Better Auth handler at `/api/v1/auth/*splat` before `express.json()` in `src/app.ts`

### Task 3 — Server-Side RBAC Middleware, Protected SS-1 Endpoints & Admin Seed

- [x] Implement `requireAuth` and `requireRole(...roles)` middleware in `src/middleware/auth.middleware.ts` and augment `src/types/express.d.ts`
- [x] Expose `GET /api/v1/users/me` (`requireAuth`) and `PATCH /api/v1/admin/users/:userId/status` (`requireAuth`, `requireRole('admin')`)
- [x] Add idempotent dev/test Administrator seed script (`src/db/seed.ts`)

### Task 4 — Unit & Integration Tests, Clean Migration & Verification

- [x] Add unit tests for lockout service (`tests/unit/lockout.test.ts`) and auth/RBAC middleware (`tests/unit/auth-middleware.test.ts`)
- [x] Add Supertest integration tests (`tests/integration/auth.test.ts`) covering registration, generic login errors, 5-attempt lockout, suspended accounts, logout/30-min timeout, and `401`/`403` RBAC
- [x] Verify clean migrations, idempotent `npm run db:seed`, `npm run check`, and `npm run test:coverage` (>= 70%)

---

## Phase 3: Course Communities

### Task 1 — Branch Setup, Community Constants & Drizzle Schema / Migration

- [x] Add community field/pagination limits (`src/constants/limits.ts`) and plain-language messages (`src/constants/messages.ts`)
- [x] Define Drizzle schema (`community` with partial unique index `uq_community_code`, and `community_membership` with composite PK `pk_community_membership` and FK index `ix_community_membership_community_id`) in `src/db/schema/community.ts` and re-export from `src/db/schema/index.ts`
- [x] Generate and apply migration `0002_create_community_tables.sql` via `drizzle-kit generate` and `npm run db:migrate`
- [x] Harden PostgreSQL error handling (`src/utils/pg-error.ts` and `src/middleware/error.middleware.ts`) to inspect Drizzle-wrapped `err.cause`

### Task 2 — Zod Validation Schemas, Repository Layer & Service Layer

- [x] Implement Zod 4 request/query validation schemas in `src/modules/communities/community.schemas.ts`
- [x] Implement dedicated repository layer (`src/modules/communities/community.repository.ts`) encapsulating all Drizzle queries, joins, member-count subqueries, and pagination
- [x] Implement stateless community service layer (`src/modules/communities/community.service.ts`) for Admin CRUD, browse/search/detail, join/leave, "My Courses", and membership state lookup

### Task 3 — `requireCommunityMember` Middleware & Community REST Routes

- [x] Implement `requireCommunityMember` and `getCommunityContext` in `src/middleware/community-member.middleware.ts` and augment `src/types/express.d.ts`
- [x] Implement and mount `/api/v1/communities` (browse/search active courses, "My Courses", detail, join/leave) and `/api/v1/admin/communities` (list, create, edit, archive) in `src/modules/communities/community.routes.ts` and `src/routes/index.ts`

### Task 4 — Unit & Integration Tests, Documentation & Coverage Verification

- [x] Add unit tests for `extractPgError` (`tests/unit/pg-error.test.ts`), community Zod schemas (`tests/unit/community-schemas.test.ts`), and `requireCommunityMember` (`tests/unit/community-middleware.test.ts`)
- [x] Add Supertest integration tests (`tests/integration/community.test.ts`) covering Admin CRUD/RBAC, duplicate code conflicts, browse/search/wildcard escaping, pagination, join/leave/"My Courses", archived community rules, and end-to-end `requireCommunityMember` guards
- [x] Update Phase 3 status in documentation (`docs/progress.md`, `docs/api-specification.md`, `docs/architecture.md`, `docs/database.md`) and verify `npm run check` and `npm run test:coverage` (>= 70%)

---

## Phase 4: Academic Q&A

### Task 1 — Branch Setup, Q&A Constants, Shared Pagination & Schema / Migrations

- [x] Create feature branch `feat/phase-4-academic-qa`, add Q&A field limits (`src/constants/limits.ts`) and plain-language messages (`src/constants/messages.ts`)
- [x] Extract shared pagination helpers (`src/utils/pagination.ts`) and refactor `communities` repository/schemas to reuse them
- [x] Define Drizzle schema (`post` with composite FK `fk_post_parent_community`, `ix_post_feed`, `uq_post_one_accepted`, and `answer_vote` with composite PK `pk_answer_vote`) in `src/db/schema/post.ts` and re-export from `src/db/schema/index.ts`
- [x] Generate and apply migrations `0003_create_qa_tables.sql` and `0004_create_answer_vote_trigger.sql` (`trg_answer_vote_guard`) via `drizzle-kit` and `npm run db:migrate`

### Task 2 — Zod Validation Schemas & Q&A Repository Layer

- [x] Implement Zod 4 request, query, and param validation schemas in `src/modules/qa/qa.schemas.ts`
- [x] Implement dedicated repository layer (`src/modules/qa/questions/questions.repository.ts`, `src/modules/qa/answers/answers.repository.ts`, `src/modules/qa/comments/comments.repository.ts`) for paginated question feeds (`recent`/`votes`, `unanswered`), non-N+1 thread detail, post CRUD/soft-delete, atomic vote upsert/delete, and row-locked accepted-answer selection

### Task 3 — Q&A Service Layer & REST API Routes

- [x] Implement stateless Q&A service layer (`src/modules/qa/questions/questions.service.ts`, `src/modules/qa/answers/answers.service.ts`, `src/modules/qa/comments/comments.service.ts`) enforcing membership, thread states (`open`/`closed`/`locked`), author ownership, self-vote rejection, and single accepted answer selection
- [x] Implement and mount Q&A REST routers (`/api/v1/communities/:communityId/questions`, `/api/v1/questions`, `/api/v1/answers`, `/api/v1/comments`) in `src/modules/qa/{questions,answers,comments}/*.routes.ts` and `src/routes/index.ts`

### Task 4 — Unit & Integration Tests, Documentation & Coverage Verification

- [x] Add unit tests for Q&A Zod schemas (`tests/unit/qa-schemas.test.ts`)
- [x] Add Supertest integration tests (`tests/integration/qa.test.ts`) covering Q&A CRUD, membership/RBAC guards, sort/filter, thread state rules, voting, DB trigger self-vote protection, and accepted answer uniqueness
- [x] Update Phase 4 documentation (`docs/progress.md`, `docs/api-specification.md`, `docs/database.md`, `docs/architecture.md`) and verify `npm run check` and `npm run test:coverage` (>= 70%)

---

## Phase 5: Search (Gemini Embeddings, pgvector Semantic Search & Keyword Fallback)

### Task 1 — Branch Setup, Dependencies, Constants & Database Schema / Migration

- [x] Create feature branch `feat/phase-5-semantic-search` and install `@google/genai`
- [x] Update `src/config/env.ts` (`GEMINI_EMBEDDING_MODEL` default `'gemini-embedding-001'`), `.env.example`, `tests/setup.ts`, `tests/unit/env.test.ts`, `src/constants/limits.ts`, and `src/constants/messages.ts`
- [x] Extend `app_user` (`ai_request_count`, `ai_count_date`, `ck_app_user_ai_request_count`) in `src/db/schema/auth.ts`, extend `post` (`embedding vector(768)`, `embedding_model`, generated `search_text tsvector`, partial HNSW `ix_post_embedding_hnsw`, partial GIN `ix_post_search_gin`) in `src/db/schema/post.ts`, and add `job` (`bigint` identity PK, `ix_job_due`) in `src/db/schema/job.ts`
- [x] Generate and apply migration `0005_add_search_and_jobs.sql` to dev and test databases via `drizzle-kit` and `npm run db:migrate`

### Task 2 — Gemini Embeddings Adapter, Background Job Runner & Q&A Indexing Hooks

- [x] Implement `src/integrations/gemini.ts` (PII stripping, 768-dim `gemini-embedding-001` with L2 normalization, timeouts, error mapping)
- [x] Implement PostgreSQL-backed job queue (`src/jobs/job.repository.ts`, `src/jobs/job.runner.ts`) with `FOR UPDATE SKIP LOCKED`, exponential backoff retries, stale-lock reclamation, and graceful shutdown in `src/server.ts`
- [x] Implement `src/modules/search/embedding.service.ts` (`indexContent`, `handleEmbedContentJob`) and wire `indexContent` into Q&A question/answer create and edit transactions

### Task 3 — Daily AI Quota, Search Repository/Service & `GET /api/v1/search` Endpoint

- [x] Implement `src/modules/search/search.schemas.ts` and atomic UTC-day AI quota tracking (`src/modules/search/ai-quota.repository.ts`, 50 requests/day limit + failure refund)
- [x] Implement `src/modules/search/search.repository.ts` (`pgvector` cosine similarity search and `tsvector` keyword fallback excluding removed posts, orphaned answers, and comments)
- [x] Implement `src/modules/search/search.service.ts` and mount `GET /api/v1/search` (`src/modules/search/search.routes.ts`, `src/routes/index.ts`)

### Task 4 — Unit & Integration Tests, Documentation & Coverage Verification

- [x] Add unit tests for Gemini adapter (`tests/unit/gemini.test.ts`), job runner (`tests/unit/job-runner.test.ts`), and search schemas (`tests/unit/search-schemas.test.ts`)
- [x] Add Supertest integration tests (`tests/integration/search.test.ts`) covering async embeddings, semantic ranking/filters, `FR-039` exclusions, 50/day quota enforcement, and automatic keyword fallback
- [x] Update Phase 5 documentation (`docs/progress.md`, `docs/database.md`, `docs/api-specification.md`, `docs/architecture.md`, `docs/decisions.md`, `docs/setup.md`) and verify `npm run check` and `npm run test:coverage` (>= 70%)

---

## Phase 6: Academic Resources

### Task 1 — Branch Setup, Dependencies, Constants & `stored_file` Schema / Migration

- [x] Create feature branch `feat/phase-6-academic-resources` and install `multer` + `@types/multer`
- [x] Add `413 PAYLOAD_TOO_LARGE` (`src/constants/error-codes.ts`, `src/utils/app-error.ts`), resource limits (`src/constants/limits.ts`), and plain-language upload/resource messages (`src/constants/messages.ts`)
- [x] Define Drizzle schema (`stored_file` with 7 allowed MIME types, `<= 25 MB` size, 64-hex `sha256`, unique `storage_path`, and FK indexes) in `src/db/schema/stored-file.ts` and re-export from `src/db/schema/index.ts`
- [x] Generate and apply migration `0006_create_stored_file_table.sql` to dev and test databases via `drizzle-kit` and `npm run db:migrate`

### Task 2 — File Validation, Upload Middleware, Zod Schemas & Resource Repository Layer

- [x] Implement `src/modules/resources/resource.types.ts` and `src/modules/resources/file-validation.ts` (MIME allowlist, magic-byte/UTF-8 inspection, filename sanitization, SHA-256 hashing, storage path builder)
- [x] Implement `src/middleware/upload.middleware.ts` (`multer.memoryStorage()`, 25 MB limit, `MulterError` -> `AppError` mapping)
- [x] Implement Zod 4 schemas (`src/modules/resources/resource.schemas.ts`) and `DbOrTx`-aware Drizzle repository (`src/modules/resources/resource.repository.ts`)

### Task 3 — Resource Service Layer & REST API Routes

- [ ] Implement `src/modules/resources/resource.service.ts` (Step 1 `awaiting_file` draft, Step 2 `storeFile` upload/retry/publish/`embed_content` enqueue with compensating cleanup, listing/filtering, detail, edit/soft-delete, and `createSignedLink` preview/download URLs)
- [ ] Implement and mount `/api/v1/communities/:communityId/resources` and `/api/v1/resources` in `src/modules/resources/` and `src/routes/index.ts`

### Task 4 — Unit & Integration Tests, Documentation & Coverage Verification

- [ ] Add unit tests for file validation (`tests/unit/file-validation.test.ts`), resource schemas (`tests/unit/resource-schemas.test.ts`), and upload middleware (`tests/unit/upload-middleware.test.ts`)
- [ ] Add Supertest integration tests (`tests/integration/resources.test.ts`) covering auth/RBAC, two-step upload across all 7 formats, validation errors, upload failure/retry, listing/filtering, signed preview/download URLs, edit/soft-delete, DB constraints, and Phase 5 search indexing
- [ ] Update Phase 6 documentation (`docs/progress.md`, `docs/database.md`, `docs/api-specification.md`, `docs/architecture.md`, `docs/decisions.md`) and verify `npm run check` and `npm run test:coverage` (>= 70%)
