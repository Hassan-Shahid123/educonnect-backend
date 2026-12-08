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

## Phase 2: Authentication & Server-Side RBAC (Better Auth — No Email Verification)

- [ ] Install and configure Better Auth on Express with Drizzle/PostgreSQL adapter and `requireEmailVerification: false`
- [ ] Extend user schema with `role` (`student` | `peer_mentor` | `admin`, default `student`) and `status` (`active` | `suspended`, default `active`)
- [ ] Enforce registration validation (allow only `student` or `peer_mentor`, password >= 8 chars, reject duplicate emails)
- [ ] Configure 30-minute session inactivity timeout and immediate invalidation on logout
- [ ] Implement brute-force login lockout (5 consecutive failures -> 15-minute lockout, generic errors) and suspended-account blocking
- [ ] Implement forgot-password and 1-hour password reset via Better Auth + Resend adapter (`src/integrations/email.ts`), revoking existing sessions on reset
- [ ] Implement `requireAuth` and `requireRole(...roles)` middleware and add dev/test Administrator seed script
- [ ] Add unit and Supertest integration tests (`401`/`403` RBAC, lockout, timeout, password reset) and verify `npm run check`

---

## Phase 3: Course Communities

- [ ] Add Drizzle schema and migration for `community` (`uq_community_code`) and `community_membership`
- [ ] Implement `requireRole('admin')` endpoints to create, edit, and archive course communities
- [ ] Implement authenticated endpoints to list/search active communities with member counts and fetch single community details
- [ ] Implement join/leave endpoints (prevent duplicate joins, reject archived communities, retain prior posts on leave) and "My Courses" endpoint
- [ ] Implement `requireCommunityMember` middleware restricting posting/uploads to active members
- [ ] Add unit and Supertest integration tests for community management, membership, and `403` guards

---

## Phase 4: Academic Q&A

- [ ] Add Drizzle schema and migration for unified `post` table (`ix_post_feed`, `uq_post_one_accepted`) and `answer_vote`
- [ ] Implement question endpoints: create (`requireCommunityMember`), list per community (sort `recent` | `votes`, filter `unanswered`), thread detail, and author edit/soft-delete
- [ ] Implement answer and comment endpoints under open questions (rejecting answers when `thread_state` is `closed` or `locked`), plus author edit/soft-delete
- [ ] Implement voting (cast/switch/remove, reject self-voting) and single accepted answer selection by question author
- [ ] Add unit and Supertest integration tests covering Q&A workflows, self-vote rejection, thread state rules, and accepted answer uniqueness

---

## Phase 5: Search (Gemini Embeddings, pgvector Semantic Search & Keyword Fallback)

- [ ] Extend `post` schema with `embedding vector(768)`, `embedding_model`, `search_text tsvector`, partial HNSW index (`ix_post_embedding_hnsw`), and partial GIN index (`ix_post_search_gin`)
- [ ] Add `job` table and in-process background job runner (`src/jobs/`) executing `embed_content` jobs with retries
- [ ] Create `src/integrations/gemini.ts` (768-dim embeddings, PII-stripped content) and enqueue `embed_content` on question/answer/resource create or edit
- [ ] Track per-user daily AI requests (`ai_request_count`, `ai_count_date`) enforcing the 50 requests/day limit
- [ ] Implement `GET /api/v1/search` with `pgvector` cosine-similarity ranking, `communityId`/`type` filters, and automatic `tsvector` keyword fallback
- [ ] Add unit and Supertest integration tests covering async embedding jobs, semantic search filters, quota limits, and Gemini failure fallback

---

## Phase 6: Academic Resources

- [ ] Add Drizzle schema and migration for `stored_file` (size <= 25 MB and allowed MIME type `CHECK` constraints)
- [ ] Implement Step 1 resource metadata creation (`post_type = 'resource'`, `status = 'awaiting_file'`)
- [ ] Implement Step 2 multipart upload (`requireCommunityMember`), server-side MIME/size validation, SHA-256 hashing, private Supabase Storage upload, transition to `published`, `embed_content` enqueue, and retry preserving metadata on failure
- [ ] Implement authenticated endpoints to list community resources (type filter), edit/soft-delete own resources, and issue short-lived signed URLs for preview and download
- [ ] Add unit and Supertest integration tests covering file validation, upload retry, `401` unauthenticated access, signed URLs, and search indexing
