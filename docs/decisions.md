# Architectural & Technical Decisions

This log records the key architectural and implementation decisions made in `educonnect-backend`, along with concise reasoning and traceability to [SRS.pdf](./SRS.pdf), [SDS.pdf](./SDS.pdf), [implementation_plan.md](./implementation_plan.md), and the codebase.

---

### DEC-01: Modular Monolith Over Microservices (No Redis or External Broker)

- **Status:** Accepted & Implemented
- **Decision:** Run the backend as a single modular Express 5 + TypeScript process (`src/modules/`), using PostgreSQL for relational data, sessions, vector search, full-text search, and the planned background job queue.
- **Reasoning:** Fits the 200 concurrent user target (NFR-6), free-tier cloud hosting (Render + Supabase), and a two-member team without distributed deployment overhead or extra infrastructure (SDS Table 3.1).

---

### DEC-02: Procedural & Functional Design with Repository Layering

- **Status:** Accepted & Implemented (`src/modules/communities/`, `src/db/index.ts`)
- **Decision:** Use stateless route handlers (`*.routes.ts`), plain business-logic functions (`*.service.ts`), and focused Drizzle query modules (`*.repository.ts`) accepting `DbOrTx` for transactional composition. Avoid OOP class hierarchies outside `AppError`.
- **Reasoning:** Maps directly to HTTP request-to-database workflows, keeps modules simple to unit test (NFR-25), and prevents over-engineered abstractions while keeping SQL and domain logic cleanly separated.

---

### DEC-03: Better Auth with PostgreSQL Sessions Replacing Custom JWTs

- **Status:** Accepted & Implemented (`src/modules/auth/auth.config.ts`, `src/db/schema/auth.ts`)
- **Decision:** Adopt **Better Auth** with the Drizzle/PostgreSQL adapter (`app_user`, `auth_session`, `auth_account`, `auth_verification`) and UUID primary keys (`crypto.randomUUID()`), deviating from the SDS custom JWT + `user_session` + `auth_token` design.
- **Reasoning:** Eliminates boilerplate authentication security code while preserving all SRS security requirements: 30-minute inactivity timeout (`expiresIn: 1800`, `updateAge: 60`), immediate database-backed session revocation on logout or suspension, generic `401` errors, and custom hooks enforcing the 5-attempt / 15-minute lockout (`lockout.service.ts`).

---

### DEC-04: Exclusion of Email Verification and Email Sending in MVP

- **Status:** Accepted & Implemented (MVP Deviation)
- **Decision:** Configure Better Auth with `requireEmailVerification: false` (deviating from FR-003/BR-1) so accounts activate immediately on registration, and defer Resend / transactional email sending (including password reset emails, FR-009) to post-MVP. `RESEND_API_KEY` remains optional even in production (`src/config/env.ts`), and `src/integrations/email.ts` is not implemented in MVP.
- **Reasoning:** Unblocks end-to-end registration, login, and RBAC testing in the ~30% MVP without requiring domain verification or email provider setup.

---

### DEC-05: Direct Publishing in MVP with Preserved `post.status` Lifecycle

- **Status:** Accepted & Implemented (Phases 4 & 6)
- **Decision:** Because AI content screening and the Admin moderation queue (`SS-9`) are deferred to post-MVP, new questions, answers, comments, and completed resource uploads will transition directly to `status = 'published'`.
- **Reasoning:** Preserving the SDS `post.status` column (`awaiting_file`, `published`, `removed`) allows `SS-9` (`pending_screening`, `held`) to be introduced post-MVP without breaking schema migrations or search index predicates.

---

### DEC-06: Single PostgreSQL 15+ & `pgvector` Store (Local Dev -> Supabase Prod)

- **Status:** Accepted & Implemented (`src/db/migrations/0000_enable_pgvector.sql`, `src/db/index.ts`)
- **Decision:** Develop and run integration tests against local PostgreSQL 15+ with `pgvector`, switching to managed Supabase PostgreSQL via `DATABASE_URL` for deployment.
- **Reasoning:** Keeps local development fast, offline-capable, and isolated from cloud quotas while maintaining identical SQL, Drizzle migrations, and `pgvector`/GIN behavior across environments.

---

### DEC-07: Private Supabase Storage Behind Replaceable Adapter

- **Status:** Accepted & Implemented (`src/integrations/storage.ts`)
- **Decision:** Store academic resource files in a private Supabase Storage bucket (`public = false`, 25 MB limit) accessed exclusively through `src/integrations/storage.ts`, serving downloads via short-lived signed URLs (`300s` default) to authenticated users only.
- **Reasoning:** Satisfies NFR-18 (no unauthenticated public file access), keeps service-role credentials strictly on the server, and isolates the storage SDK behind a small adapter that maps upstream failures to `503 SERVICE_UNAVAILABLE`.

---

### DEC-08: Centralized Zod 4 Validation, Standard Envelopes & Better Auth Mount Order

- **Status:** Accepted & Implemented (`src/app.ts`, `src/middleware/`, `src/utils/`)
- **Decision:**
  - Mount Better Auth (`/api/v1/auth/*splat`) **before** `express.json()` so Better Auth reads the raw body stream.
  - Validate custom route inputs with `validate(...)` storing parsed data on `res.locals.validated`.
  - Return consistent `{ success, data, meta? }` / `{ success: false, error }` envelopes via `api-response.ts`, and normalize `AppError`, `ZodError`, and PostgreSQL errors (`23505`, `23503`, `22P02`) in `errorMiddleware` without exposing stack traces.
- **Reasoning:** Prevents double-parsing bugs with Better Auth, guarantees server-side validation (NFR-17), and keeps client error handling predictable.

---

### DEC-09: Environment-Conditional Secret Validation

- **Status:** Accepted & Implemented (`src/config/env.ts`)
- **Decision:** Validate all environment variables at startup with Zod, always requiring `DATABASE_URL`, while enforcing third-party secrets (`BETTER_AUTH_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`) strictly when `NODE_ENV === 'production'`.
- **Reasoning:** Fails fast in production deployments without blocking local development or unit/integration tests that do not exercise every external integration.

---

### DEC-10: Strict TypeScript ESM (`NodeNext`), `oxfmt` & 70% Coverage Gate

- **Status:** Accepted & Implemented (`tsconfig.json`, `eslint.config.mjs`, `.oxfmtrc.json`, `vitest.config.ts`)
- **Decision:** Enforce `strict: true`, `noUncheckedIndexedAccess: true`, `moduleResolution: "NodeNext"` (requiring `.js` extensions on relative TS imports), `@typescript-eslint/consistent-type-imports`, `oxfmt`, and a 70% V8 coverage threshold across lines, functions, branches, and statements via `npm run check` / `npm run test:coverage`.
- **Reasoning:** Catches indexing and module-resolution defects at compile time, maintains consistent formatting with minimal tooling overhead, and enforces SRS quality target NFR-25.

---

### DEC-11: Gemini `gemini-embedding-001` (768-Dim + L2 Normalization) & In-Process `SKIP LOCKED` Job Queue

- **Status:** Accepted & Implemented (`src/integrations/gemini.ts`, `src/jobs/`, `src/modules/search/`)
- **Decision:** Use `@google/genai` with `gemini-embedding-001` (configurable via `GEMINI_EMBEDDING_MODEL`), `outputDimensionality: 768`, and client-side L2 normalization, paired with an in-process PostgreSQL `job` queue using `FOR UPDATE SKIP LOCKED` and exponential backoff retries.
- **Reasoning:** Google retired `text-embedding-004` (`404`); `gemini-embedding-001` supports Matryoshka truncation to 768 dimensions matching the SDS `vector(768)` HNSW schema, and client-side L2 normalization ensures accurate cosine similarity for truncated vectors. The in-DB `SKIP LOCKED` worker satisfies NFR-7 without introducing Redis or external brokers (DEC-01), while `search.service.ts` preserves availability via transparent `tsvector` fallback and quota refund on provider outage (FR-040, BR-10).

---

### DEC-12: Memory-Buffered Multer Uploads with Magic-Byte Validation & Compensating Cleanup

- **Status:** Accepted & Implemented (`src/middleware/upload.middleware.ts`, `src/modules/resources/`)
- **Decision:** Parse Step 2 resource uploads (`<= 25 MB`) via `multer.memoryStorage()` (returning `413 PAYLOAD_TOO_LARGE` when exceeded), verify both declared MIME type and binary magic bytes / strict UTF-8 signatures in pure TypeScript (`file-validation.ts`), upload to private Supabase Storage before committing the `FOR UPDATE`-locked publish transaction, and execute best-effort compensating `deleteFile(...)` if DB persistence fails.
- **Reasoning:** Satisfies FR-044, FR-045, and NFR-18 without adding external file-type binaries or local disk temp files, prevents Content-Type spoofing, preserves `awaiting_file` metadata for retry on upstream storage outages (`503`), and avoids orphaned objects in private storage on concurrent or transactional DB failures.
