# EduConnect Backend MVP Implementation Plan (~30% Scope)

This plan defines a concise, practical roadmap for implementing the **EduConnect Backend Minimum Viable Product (MVP)** in `educonnect-backend`—approximately **30%** of the full EduConnect v1.0 platform specified in [SRS.pdf](./SRS.pdf) and [SDS.pdf](./SDS.pdf). It covers the REST API, PostgreSQL + `pgvector` database, external integration adapters, and automated tests across six dependency-ordered phases. Frontend UI development is out of scope in this repository.

---

## 1. Architecture & Technology Overview

Consistent with the SDS five-layer client-server architecture, the backend MVP covers the Backend, Database, and External Integrations layers (the Next.js frontend is maintained separately outside this repository):

- **Backend (Application & Services Layers):** A single modular **Express 5 + TypeScript** monolith (extending the existing `educonnect-backend` scaffold with Drizzle ORM, Zod validation, Pino logging, and Vitest). No microservices, Redis, or external message brokers.
- **Database (Data Layer):** **PostgreSQL 15+** with the **`pgvector`** extension (**local PostgreSQL** during development; **Supabase PostgreSQL** after implementation via `DATABASE_URL`) storing relational entities, Better Auth sessions, 768-dimensional semantic embeddings (HNSW index), English `tsvector` full-text indexes (GIN index), and an in-database `job` queue for async work.
- **External Integrations (behind replaceable adapters):**
  - **Supabase Storage:** Private bucket for academic resource files (up to 25 MB).
  - **Gemini API:** 768-dimensional text embeddings for semantic search.
  - _Post-MVP:_ **Resend** (email verification and password reset emails), **Jitsi Meet**, and **Socket.IO**.

### Explicit MVP Deviations from SRS/SDS

1. **Better Auth without Email Verification or Email Sending:** Replaces the SDS custom JWT + `user_session` + `auth_token` design with **Better Auth** using PostgreSQL-backed sessions. **Email verification and transactional emails (including Resend password reset) are deferred to post-MVP** (`requireEmailVerification: false`, deviating from FR-003/FR-009/BR-1): accounts activate immediately on registration, and university affiliation confirmation (FR-004/TBD-1) is deferred to post-MVP.
2. **Direct Publishing (Moderation Deferred):** Because AI content screening and the Admin moderation queue (SS-9) are post-MVP, new questions, answers, comments, and completed resource uploads transition directly to `status = 'published'`. The SDS `post.status` column (`awaiting_file`, `published`, `removed`) is preserved so SS-9 can be added later without schema rework.

---

## 2. MVP vs. Post-MVP Scope Boundary

| Area                                   | MVP Scope (~30% — Covered Here)                                                                                                                                | Post-MVP Scope (~70% — Deferred)                                                                                                                                                                                                                       |
| :------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Foundation**                         | Express TS + Drizzle scaffold, PostgreSQL + `pgvector`, private Supabase Storage adapter                                                                       | Production CI/CD hardening, load testing (200 concurrent users), full deployment runbooks                                                                                                                                                              |
| **Auth & RBAC (SS-1)**                 | Better Auth registration, login, logout, 30-min idle sessions, 5-attempt lockout, server-side RBAC (`student`, `peer_mentor`, `admin`)                         | Email verification (FR-003), password reset emails via Resend (FR-009), university affiliation checks (FR-004), full profiles, field privacy toggles, onboarding flow, account deletion (FR-012–FR-017)                                                |
| **Communities (SS-2)**                 | Admin create/edit/archive courses, browse/search courses, join/leave, "My Courses", membership posting guard                                                   | Student community requests & Admin approval notifications (FR-023)                                                                                                                                                                                     |
| **Academic Q&A (SS-2)**                | Questions, answers, comments, answer voting (no self-vote), single accepted answer, author edit/delete, sort/filter                                            | Peer Mentor / Admin answer verification badges (FR-028), question file attachments                                                                                                                                                                     |
| **Search & AI (SS-6)**                 | Async Gemini embeddings, `pgvector` semantic search (course/type filters), 50/day AI limit, PostgreSQL `tsvector` keyword fallback                             | Duplicate-question check while composing (FR-033), AI summaries (FR-034), auto-tagging & topic collections (FR-038, FR-049), fallback peer/group suggestions (FR-036), AI output reporting (FR-041)                                                    |
| **Resources (SS-3)**                   | Two-step upload (<= 25 MB; PDF, DOCX, PPTX, TXT, PNG, JPEG, MP4), retry keeping metadata, private Supabase Storage, preview & signed download, edit/delete own | Upload similarity warnings (FR-047), AI topic collections (FR-049), resource status notifications (FR-052)                                                                                                                                             |
| **Collaboration, Safety & Engagement** | _None_                                                                                                                                                         | Study Groups & Jitsi Meet sessions (SS-4), Peer Mentorship & verification (SS-5), Socket.IO chat & notifications (SS-7), Reputation & point ledger (SS-8), AI Moderation, appeals, reports, blocking & Audit Logs (SS-9), OWASP ZAP & WCAG/SUS testing |

---

## 3. Phase Dependency Order

```mermaid
flowchart LR
    P1["Phase 1: Project Foundation"] --> P2["Phase 2: Authentication & RBAC"]
    P2 --> P3["Phase 3: Course Communities"]
    P3 --> P4["Phase 4: Academic Q&A"]
    P3 --> P6["Phase 6: Resources"]
    P4 --> P5["Phase 5: Search (pgvector + Fallback)"]
    P6 -.->|"Enqueues resource embeddings"| P5
```

---

## 4. Implementation Phases

### Phase 1: Project Foundation

**Dependencies:** None.

**Tasks:**

- **Backend & Environment:**
  - Extend `src/config/env.ts` in `educonnect-backend` to validate `BETTER_AUTH_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`, `GEMINI_API_KEY`, and optional `RESEND_API_KEY` (not required in production since Resend is post-MVP).
  - Verify existing Express 5 middleware (`helmet`, `cors`, JSON limits, Pino logger, centralized error handler) and Vitest test setup (`npm run check`).
- **Database (`PostgreSQL + pgvector`):**
  - Set up a **local PostgreSQL 15+** database with the `pgvector` extension enabled (`CREATE EXTENSION IF NOT EXISTS vector`) for development, keeping `DATABASE_URL` environment-driven so it switches cleanly to **Supabase PostgreSQL** after implementation.
  - Confirm `drizzle-kit migrate` runs cleanly and `GET /api/v1/health` verifies database connectivity.
- **Storage Adapter (`Supabase Storage`):**
  - Provision a private Supabase Storage bucket (public access disabled).
  - Create `src/integrations/storage.ts` wrapping upload, delete, and short-lived signed URL generation.

**Acceptance Criteria:**

- `npm run check` (typecheck, lint, format, tests) passes and `GET /api/v1/health` reports healthy PostgreSQL + `pgvector` connectivity.
- Files uploaded via the storage adapter are inaccessible via unauthenticated public URLs and downloadable via backend-generated signed URLs.

---

### Phase 2: Authentication & Server-Side RBAC (Better Auth — No Email Verification / No Emails in MVP)

**Dependencies:** Phase 1.

**Tasks:**

- **Better Auth Setup (`SS-1`):**
  - Install and configure Better Auth on Express using the Drizzle/PostgreSQL adapter with email/password authentication and **`requireEmailVerification: false`** (email verification and transactional emails excluded from MVP).
  - Extend the Better Auth user table with `role` (`student` | `peer_mentor` | `admin`, default `student`) and `status` (`active` | `suspended`, default `active`).
  - Enforce registration input validation (FR-001, FR-002): allow self-registration only as `student` or `peer_mentor`, require passwords >= 8 characters (NFR-14), and reject duplicate emails.
- **Sessions & Lockout:**
  - Configure PostgreSQL-backed sessions with a **30-minute inactivity timeout** and immediate invalidation on logout (FR-008, NFR-15).
  - Enforce login brute-force protection (**5 consecutive failed attempts -> 15-minute lockout**, generic error messages; FR-006, NFR-15) and block suspended accounts with a suspension message (FR-007).
  - _(Deferred to Post-MVP)_ Forgot-password and 1-hour password reset emails via Resend (FR-009, NFR-15).
- **Server-Side RBAC & Seed:**
  - Implement Express middleware (`requireAuth`, `requireRole(...roles)`) checking active session, non-suspended status, and role permissions on 100% of protected routes (FR-011, NFR-16).
  - Add a dev/test seed script to create an initial Administrator account.

**Acceptance Criteria:**

- Visitors can register as Student or Peer Mentor and log in immediately without any email verification step; self-registering as `admin` or with an existing email fails with clear validation errors.
- Failed logins return generic errors and trigger a 15-minute lockout after 5 consecutive failures; suspended accounts cannot log in.
- Logout invalidates the session immediately and idle sessions expire after 30 minutes.
- Supertest integration tests confirm `401` for unauthenticated requests and `403` for unauthorized roles across protected endpoints.

---

### Phase 3: Course Communities

**Dependencies:** Phase 2.

**Tasks:**

- **Database Schema (`SS-2`):**
  - Add Drizzle schema and migration for `community` (`id`, `code`, `name`, `description`, `status`: `active` | `archived`, timestamps, partial unique index `uq_community_code` across active/archived) and `community_membership` (composite PK `(user_id, community_id)`, `joined_at`).
- **Admin Community Management:**
  - Implement `requireRole('admin')` endpoints to create, edit, and archive course communities, rejecting duplicate course codes (FR-024).
- **Browsing, Membership & Access Guard:**
  - Implement authenticated endpoints to list/search active communities by course name or code with description and member count (FR-018), and fetch single community details.
  - Implement join/leave endpoints (prevent duplicate memberships, reject joining archived communities, retain user's earlier posts on leave; FR-019) and a "My Courses" endpoint listing joined communities (FR-020).
  - Implement `requireCommunityMember` middleware restricting community posting and uploads to active members (FR-022, BR-2).

**Acceptance Criteria:**

- Admins can create, edit, and archive communities; duplicate course codes return a conflict error; non-admins receive `403`.
- Students and Peer Mentors can search/browse courses, see descriptions and member counts before joining, join/leave communities, and view joined courses under "My Courses".
- Joining an archived community is rejected; leaving removes membership while keeping prior contributions; non-members receive `403` when attempting to post in a community.

---

### Phase 4: Academic Q&A

**Dependencies:** Phase 3.

**Tasks:**

- **Database Schema (`SS-2`):**
  - Add Drizzle schema and migration for the unified `post` table (`id`, `post_type`: `question` | `answer` | `comment` | `resource`, `community_id`, `author_id`, `parent_id`, `title` 5–200 chars, `body` <= 20,000 chars, `status` defaulting to `published`, `thread_state`: `open` | `closed` | `locked`, `accepted_at`, `edited_at`, `created_at`) with composite FK `(parent_id, community_id)`, feed index `ix_post_feed`, and partial unique index `uq_post_one_accepted`.
  - Add Drizzle schema for `answer_vote` (composite PK `(post_id, user_id)`, `value` in `{-1, 1}`, `created_at`).
- **Q&A Endpoints:**
  - Questions: create (`requireCommunityMember`, FR-025), list per community with sort (`recent` | `votes`) and filter (`unanswered`, FR-030), get thread detail (question, answers with vote totals, comments), and author edit (sets `edited_at`) / soft-delete (`status = 'removed'`, FR-030).
  - Answers & Comments: create under open questions (reject new answers when `thread_state` is `closed` or `locked`, FR-026), plus author edit/delete.
  - Voting & Acceptance: cast/switch/remove vote on an answer (one vote per member per answer; reject self-voting per FR-029/BR-3), and allow only the question author to mark or change the single accepted answer (FR-027).

**Acceptance Criteria:**

- Joined members can ask questions, post answers and comments, edit/delete their own posts (showing an edited badge), and sort/filter questions.
- Non-members cannot post; closed/locked questions reject new answers.
- Each member can hold at most one vote per answer, self-voting is rejected server-side, and a question author can accept at most one answer at a time.

---

### Phase 5: Search (Gemini Embeddings, pgvector Semantic Search & Keyword Fallback)

**Dependencies:** Phase 4 (and indexes Phase 6 resources once Phase 6 is built).

**Tasks:**

- **Vector & Full-Text Schema (`SS-6`):**
  - Extend `post` with `embedding vector(768)`, `embedding_model`, and generated `search_text tsvector` (weighted `title` + `body`), plus partial HNSW index (`ix_post_embedding_hnsw`) and partial GIN index (`ix_post_search_gin`) scoped to `WHERE status = 'published' AND post_type <> 'comment'` (FR-039).
  - Add the in-DB `job` table (`id`, `job_type`, `payload`, `status`, `attempts`, `max_attempts`, `run_after`, `last_error`, timestamps) and an in-process background job runner (`src/jobs/`) to execute `embed_content` jobs asynchronously with retries (NFR-7).
- **Gemini Adapter & Quota Enforcement:**
  - Create `src/integrations/gemini.ts` to generate 768-dim embeddings sending only minimal content (title + body, stripped of user identifiers per FR-042).
  - Enqueue `embed_content` whenever a question, answer, or published resource is created or edited.
  - Track per-user daily AI requests (`ai_request_count`, `ai_count_date`) on the user record to enforce the **50 AI requests/day** limit (FR-040, BR-10).
- **Search API & Fallback:**
  - Implement `GET /api/v1/search` supporting global and per-community search, optional `communityId` and `type` (`question` | `answer` | `resource`) filters, `pgvector` cosine-similarity ranking, and automatic fallback to PostgreSQL `tsvector` keyword search when Gemini fails or the daily AI quota is exceeded (FR-032, FR-040).

**Acceptance Criteria:**

- Creating or editing a question, answer, or resource returns within normal API latency (< 2 s) and populates its 768-dim embedding asynchronously.
- Semantic search returns relevant published questions, answers, and resources ranked by similarity and respects course/type filters while excluding removed/unpublished posts.
- When Gemini is unavailable or a user exceeds 50 AI searches in a day, search transparently falls back to PostgreSQL keyword search and informs the user.

---

### Phase 6: Academic Resources

**Dependencies:** Phase 3 (and hooks into Phase 5's `embed_content` job queue).

**Tasks:**

- **Database Schema (`SS-3`):**
  - Add Drizzle schema and migration for `stored_file` (`id`, `owner_id`, `post_id`, `storage_path` unique, `original_name`, `mime_type`, `size_bytes <= 26214400`, `sha256`, `created_at`) with CHECK constraint permitting PDF, DOCX, PPTX, TXT, PNG, JPEG, and MP4 (`video/mp4`) (FR-044, SDS Section 5).
- **Two-Step Upload Flow & Validation:**
  - Step 1: Create resource metadata (`post` with `post_type = 'resource'`, `status = 'awaiting_file'`, title, course, optional description; FR-043).
  - Step 2: Accept multipart file upload (`requireCommunityMember`), validate MIME type and <= 25 MB size server-side (FR-044, NFR-18), compute SHA-256, stream to private Supabase Storage, insert `stored_file`, transition `post.status` to `'published'`, and enqueue `embed_content` for Phase 5 search. If file upload fails, keep the `awaiting_file` record so the user can retry without re-entering metadata (FR-045).
- **Listing, Preview, Download & Management:**
  - Implement authenticated endpoints to list community resources (filterable by file type, FR-048), edit metadata or soft-delete own resources (FR-051), and generate short-lived Supabase Storage signed URLs for preview and download—denying unauthenticated requests (FR-050, NFR-18).

**Acceptance Criteria:**

- Community members can upload supported files (PDF, DOCX, PPTX, TXT, PNG, JPEG, MP4 up to 25 MB); unsupported formats or files > 25 MB are rejected with clear validation errors.
- Simulated upload failures preserve entered metadata and allow successful retry.
- Unauthenticated preview/download requests return `401`; authenticated users can preview and download via short-lived signed URLs from private storage.
- Uploaders can edit or delete their own resources, and published resources are indexed and discoverable via Phase 5 search.

---

## 5. Verification & Definition of Done

Each phase is complete only when all of the following pass:

1. **Automated Checks:** Unit tests for service rules and Supertest integration tests for endpoint auth, RBAC, validation, and fallback paths pass via `npm run check`.
2. **Clean Migration Check:** All Drizzle migrations apply cleanly on an empty local PostgreSQL + `pgvector` database during development, and on Supabase PostgreSQL after implementation.
3. **End-to-End Smoke Flow:** Verified against the Express REST API (via HTTP client / Supertest):
   - Visitor registers (no email verification) -> logs in -> logs out.
   - Admin creates a course community -> Student searches and joins it.
   - Student asks a question, posts/votes on answers, adds a comment, and accepts an answer.
   - Student uploads a resource (<= 25 MB), retries a failed upload, previews, and downloads it.
   - Student runs semantic search across Q&A and resources, and verifies automatic keyword fallback when Gemini is disabled or quota-limited.
