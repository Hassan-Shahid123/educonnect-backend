# EduConnect Backend Demo Guide

This guide documents how to prepare, reset, seed, and demonstrate every implemented feature in `educonnect-backend` (Phases 1–6 MVP).

> **Repository Scope:** This repository contains **only the backend REST API** (Express 5 + TypeScript + PostgreSQL/`pgvector` + Better Auth + Gemini + Supabase Storage). The Next.js frontend lives in a separate repository and connects to this backend API (default `http://localhost:4000`, with `CORS_ORIGIN` matching the frontend URL).

---

## 1. Prerequisites & Setup Requirements

### Required Software

- **Node.js `>= 22.0.0`** and **npm**
- **PostgreSQL 15+** with the **`pgvector`** extension installed locally
- **EduConnect Frontend** running locally (default `http://localhost:3000`, matching `CORS_ORIGIN`) to walk through the UI demo steps below

### Environment Configuration (`.env`)

Copy `.env.example` to `.env` and configure:

| Variable                                                               | Required for Demo?                     | Notes                                                                                                                                                                                             |
| :--------------------------------------------------------------------- | :------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                                                         | **Yes**                                | Local PostgreSQL URL (e.g., `postgresql://postgres:postgres@localhost:5432/educonnect`)                                                                                                           |
| `PORT`                                                                 | Optional (`4000`)                      | API server port (`http://localhost:4000`)                                                                                                                                                         |
| `CORS_ORIGIN`                                                          | Optional (`http://localhost:3000`)     | Allowed frontend origin and Better Auth `trustedOrigins`                                                                                                                                          |
| `BETTER_AUTH_SECRET`                                                   | **Recommended**                        | Min 32 chars; replace the placeholder string with a random secret before shared/deployed demos                                                                                                    |
| `BETTER_AUTH_URL`                                                      | Optional (`http://localhost:4000`)     | Better Auth base URL                                                                                                                                                                              |
| `GEMINI_API_KEY`                                                       | **For Semantic Search**                | Required for 768-dim Gemini embeddings (`gemini-embedding-001`). If unset or unavailable, search transparently falls back to PostgreSQL `tsvector` keyword search                                 |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET` | **For Live File Upload / Signed URLs** | Required for Step 2 resource file upload (`POST /resources/:id/file`) and signed `preview`/`download` URLs against an **active** private Supabase Storage bucket (default `educonnect-resources`) |

### First-Time Database Setup & Server Start

```bash
npm install
npm run db:migrate
npm run db:demo:fresh
npm run dev
```

Verify the server is running:

```bash
curl -s http://localhost:4000/api/v1/health
```

---

## 2. Database Reset & Seed Commands

| Command                 | Script                      | Behavior                                                                                                                                                                                                                                                                                                                                |
| :---------------------- | :-------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run db:reset`      | `src/db/reset.ts`           | Safely truncates all 10 application tables (`RESTART IDENTITY CASCADE`) while preserving schema, indexes, triggers, `pgvector`, and Drizzle migrations. Best-effort deletes referenced Supabase Storage objects without failing if storage is offline. **Refuses to run when `NODE_ENV=production`.**                                   |
| `npm run db:seed:demo`  | `src/db/seed-demo.ts`       | Idempotently seeds realistic demo accounts (all 3 roles + suspended), active & archived communities, memberships, Q&A threads/answers/comments/votes/accepted answers, published & draft resources, best-effort Supabase Storage sample files, and 768-dim Gemini embeddings. Safe to rerun multiple times without creating duplicates. |
| `npm run db:demo:fresh` | `db:reset` + `db:seed:demo` | One-command clean reset and re-seed before a presentation or after testing destructive/lockout flows.                                                                                                                                                                                                                                   |
| `npm run db:seed`       | `src/db/seed.ts`            | Admin-only idempotent seed (creates/promotes `admin@educonnect.edu` without demo data).                                                                                                                                                                                                                                                 |

---

## 3. Demo Accounts & Seeded Data Reference

### Demo Accounts (Created by `npm run db:seed:demo`)

| Role                    | Name            | Email                           | Password       | Status      | Demo Purpose                                                                                    |
| :---------------------- | :-------------- | :------------------------------ | :------------- | :---------- | :---------------------------------------------------------------------------------------------- |
| **Admin**               | Dr. Sarah Admin | `admin@educonnect.edu`          | `Admin1234!`   | `active`    | Community CRUD/archiving, locking threads, suspending/reactivating users, admin RBAC            |
| **Peer Mentor**         | Bilal Mentor    | `bilal.mentor@educonnect.edu`   | `Mentor1234!`  | `active`    | Answering questions (`peer_mentor` badge), voting, uploading resources, search                  |
| **Student (Primary)**   | Ayesha Khan     | `ayesha.student@educonnect.edu` | `Student1234!` | `active`    | Course browsing/joining, asking/editing/closing questions, accepting answers, resources, search |
| **Student (Peer)**      | Omar Farooq     | `omar.student@educonnect.edu`   | `Student1234!` | `active`    | Multi-user voting, non-member `403` guard (`CS-301`), draft privacy (`404`), non-author `403`   |
| **Student (Suspended)** | Zara Suspended  | `zara.suspended@educonnect.edu` | `Student1234!` | `suspended` | Immediately demonstrates `403` suspended login block and Admin reactivation                     |

> **Tip:** `npm run db:seed:demo` prints the exact `id` (UUID) for every demo user at the end of its output—useful for `PATCH /api/v1/admin/users/:userId/status`.

### Seeded Communities & Deterministic IDs

| Code       | Name                            | Status     | Seeded Members                      | Deterministic UUID                     |
| :--------- | :------------------------------ | :--------- | :---------------------------------- | :------------------------------------- |
| `CS-201`   | Data Structures & Algorithms    | `active`   | Admin, Bilal, Ayesha, Omar          | `10000000-0000-4000-8000-000000000101` |
| `CS-301`   | Database Management Systems     | `active`   | Bilal, Ayesha _(Omar not a member)_ | `10000000-0000-4000-8000-000000000102` |
| `MATH-204` | Linear Algebra & Applications   | `active`   | Bilal _(Ayesha/Omar not members)_   | `10000000-0000-4000-8000-000000000103` |
| `CS-100`   | Legacy Computing Seminar (2024) | `archived` | Ayesha _(read-only history)_        | `10000000-0000-4000-8000-000000000104` |

### Key Seeded Entity UUIDs

| Entity                           | Description                                                       | Deterministic UUID                     |
| :------------------------------- | :---------------------------------------------------------------- | :------------------------------------- |
| Question (Open, Answered)        | `CS-201`: AVL tree rotations vs Red-Black trees (by Ayesha)       | `20000000-0000-4000-8000-000000000201` |
| Question (Open, Unanswered)      | `CS-201`: Dijkstra with negative edge weights (by Omar)           | `20000000-0000-4000-8000-000000000202` |
| Question (Closed)                | `CS-201`: Big-O sorting summary (by Bilal, `threadState: closed`) | `20000000-0000-4000-8000-000000000203` |
| Question (Locked, Archived)      | `CS-100`: Archive project guidelines (`threadState: locked`)      | `20000000-0000-4000-8000-000000000206` |
| Answer (Accepted, +2)            | Bilal's accepted answer on AVL vs Red-Black                       | `30000000-0000-4000-8000-000000000301` |
| Resource (Published PDF)         | `CS-201`: Balanced Trees & Rotations Study Guide                  | `50000000-0000-4000-8000-000000000501` |
| Resource (Published TXT)         | `CS-201`: Graph Algorithms Quick Revision Cheat Sheet             | `50000000-0000-4000-8000-000000000502` |
| Resource (Published PNG)         | `CS-201`: AVL Left-Right Double Rotation Diagram                  | `50000000-0000-4000-8000-000000000503` |
| Resource (`awaiting_file` Draft) | `CS-201`: Dynamic Programming Worksheet (owned by Ayesha)         | `50000000-0000-4000-8000-000000000505` |

---

## 4. Completed Feature Checklist (User Perspective)

### System Health

- [x] **Verify API, PostgreSQL, and `pgvector` readiness** (`GET /api/v1/health`).

### Authentication, Sessions & Account Security

- [x] **Register an account** as a `student` or `peer_mentor` with immediate activation and auto sign-in (`POST /api/v1/auth/sign-up/email`); self-registering as `admin` is blocked (`400`).
- [x] **Log in and log out** with HTTP-only PostgreSQL-backed sessions (`POST /api/v1/auth/sign-in/email`, `POST /api/v1/auth/sign-out`, `GET /api/v1/auth/get-session`).
- [x] **Brute-force login protection**: generic `401` error on bad credentials; 5 consecutive failures trigger a 15-minute lockout (`429`).
- [x] **View own profile** (`GET /api/v1/users/me`) with 30-minute sliding session inactivity timeout.
- [x] **Admin account suspension & reactivation** (`PATCH /api/v1/admin/users/:userId/status`): suspending immediately revokes all active sessions and blocks sign-in with the suspension reason (`403`); self-suspension is rejected (`400`).

### Course Communities

- [x] **Browse and search active course communities** with member counts, membership flags, and pagination (`GET /api/v1/communities`).
- [x] **View single community details** (`GET /api/v1/communities/:communityId`).
- [x] **Join and leave communities** (`POST`/`DELETE /api/v1/communities/:communityId/membership`); joining archived communities is blocked (`409`); leaving retains prior posts.
- [x] **View "My Courses"** filtered by `active`, `archived`, or `all` (`GET /api/v1/communities/me`).
- [x] **Admin community management**: list all communities across statuses (`GET /api/v1/admin/communities`), create (`POST`), edit (`PATCH`), and idempotently archive (`PATCH .../archive`).

### Academic Q&A

- [x] **Browse community questions** sorted by `recent` or aggregate answer `votes`, with `?unanswered=true` filtering and pagination (`GET /api/v1/communities/:communityId/questions`).
- [x] **View complete question threads** with comments, answers ordered by accepted -> votes -> oldest, and caller's vote state (`GET /api/v1/questions/:questionId`).
- [x] **Ask, edit, and soft-delete questions** (`POST /communities/:id/questions`, `PATCH`/`DELETE /questions/:id`); posting requires active membership in an active community (`403` otherwise).
- [x] **Post, edit, and soft-delete answers** on open questions (`POST /questions/:id/answers`, `PATCH`/`DELETE /answers/:id`); blocked on `closed` or `locked` threads (`409`).
- [x] **Post, edit, and soft-delete comments** on questions or answers (`POST /questions/:id/comments`, `POST /answers/:id/comments`, `PATCH`/`DELETE /comments/:id`); allowed on `closed`, blocked on `locked` (`409`).
- [x] **Vote on answers** (`PUT`/`DELETE /answers/:id/vote` with `1` or `-1`); self-voting is blocked at both service and PostgreSQL trigger layers (`403`).
- [x] **Accept, atomically switch, or clear one accepted answer** (`PUT`/`DELETE /questions/:id/accepted-answer`, question author only).
- [x] **Manage thread states** (`PATCH /questions/:id/state`): authors toggle `open`/`closed` (unless locked); Admins can set `open`, `closed`, or `locked`.

### Semantic Search & Keyword Fallback

- [x] **Automatic background embeddings**: creating or editing questions, answers, or published resources enqueues `embed_content` jobs in PostgreSQL, strips PII (emails/phone numbers), and stores 768-dim Gemini vectors in `pgvector` HNSW.
- [x] **Semantic search across questions, answers, and resources** (`GET /api/v1/search?q=...`) with optional `communityId`, `type` (`question | answer | resource`), and pagination; always excludes comments, removed posts, orphaned answers, and `awaiting_file` drafts.
- [x] **Per-user 50/day AI quota & transparent keyword fallback**: tracks daily UTC usage in `aiQuota` and transparently falls back to PostgreSQL `tsvector` GIN search (`mode: "keyword_fallback"`) with a plain-language notice if Gemini is unavailable (without burning quota) or the 50/day limit is reached.

### Academic Resources

- [x] **Two-step resource upload**: Step 1 creates an `awaiting_file` metadata draft (`POST /communities/:id/resources`); Step 2 uploads a single file (`POST /resources/:id/file`, `<= 25 MB`, 7 formats: PDF, DOCX, PPTX, TXT, PNG, JPEG, MP4) with server-side MIME + magic-byte/UTF-8 signature validation and SHA-256 checksum, stores in private Supabase Storage, publishes atomically, and enqueues search indexing. Storage failures (`503`) preserve the draft for retry without re-entering metadata.
- [x] **Browse and filter published resources** by file type (`?type=pdf|docx|pptx|txt|png|jpeg|mp4`) without exposing internal `storagePath` (`GET /communities/:id/resources`).
- [x] **Draft privacy**: `awaiting_file` drafts are visible only to their uploader (`GET /resources/:id`, `404` for others).
- [x] **Short-lived (300s) signed preview & download URLs** for authenticated users (`GET /resources/:id/preview`, `GET /resources/:id/download`).
- [x] **Uploader-only metadata edit & soft-delete** (`PATCH`/`DELETE /resources/:id`).

---

## 5. Step-by-Step Demo Flow

Before starting, run `npm run db:demo:fresh`, start the backend (`npm run dev`), and start the EduConnect frontend. Use separate browser profiles or incognito windows when switching between roles (or sign out and sign in between stages).

### Stage 1: Health Check, Registration & Auth Security (Visitor)

1. **Verify backend readiness:** Confirm the backend is running and healthy (`GET /api/v1/health` shows database connected and `pgvector: true`).
2. **Test unauthenticated route protection:** While logged out, open a protected page (such as profile, communities, or search) and confirm access is blocked or redirected to login (`401`).
3. **Register a new Student account:** Open the Sign-Up page and register `Hina Demo` (`hina.demo@educonnect.edu` / `Password123!`, role **Student**). Confirm the account activates immediately (no email verification step) and signs you in automatically. _(Public registration only allows `Student` or `Peer Mentor`; `Admin` self-registration is rejected by the backend.)_
4. **Sign out & demonstrate 5-attempt brute-force lockout:** Sign out of `hina.demo@educonnect.edu`, then attempt to sign in **5 times** with an incorrect password. Confirm each failure shows the generic error `"Invalid email or password."` (`401`), and the **6th attempt** is blocked with a 15-minute lockout message (`429`).
5. **Demonstrate pre-suspended account block:** Attempt to sign in as `zara.suspended@educonnect.edu` (`Student1234!`). Confirm login is blocked (`403`) and displays her suspension reason (`"Repeated academic integrity policy violation."`).

### Stage 2: Course Communities & Membership Guards (Student & Peer)

1. **Sign in as Ayesha (Student):** Log in with `ayesha.student@educonnect.edu` / `Student1234!` and open her profile to confirm her role (`student`) and active status.
2. **Browse and search active communities:** Open the Course Communities directory. Confirm the **3 active communities** (`CS-201`, `CS-301`, `MATH-204`) appear with member counts and membership indicators, while archived `CS-100` is excluded from the active catalog. Search for `"MATH"` to filter down to `MATH-204`.
3. **Join a community & check "My Courses":** Join `MATH-204 — Linear Algebra & Applications`. Open **My Courses** and filter by **Active** (`CS-201`, `CS-301`, `MATH-204`) and **Archived** (`CS-100 — Legacy Computing Seminar (2024)`).
4. **Verify archived community protection:** Open `CS-100` (archived) as Ayesha. Confirm historical posts remain readable, but attempting to post a new question is blocked (`403`).
5. **Verify non-member posting guard:** In a second browser window, sign in as **Omar** (`omar.student@educonnect.edu` / `Student1234!`). Open `CS-301` (where Omar is **not** a member) and confirm attempting to post a question or upload a resource is blocked (`403`) until he joins. Also confirm attempting to join archived `CS-100` is rejected (`409`).

### Stage 3: Academic Q&A Collaboration (Student + Peer Mentor)

1. **Browse, sort, and filter `CS-201` Q&A:** As Ayesha, open `CS-201 — Data Structures & Algorithms` -> **Questions**. Switch sorting between **Recent** and **Most Voted**, then toggle the **Unanswered** filter to highlight Omar's unanswered Dijkstra question.
2. **Inspect a seeded Q&A thread:** Open `"When should we use AVL tree rotations vs Red-Black trees?"`. Show that Bilal's accepted `Peer Mentor` answer is pinned first with `+2` votes, followed by Omar's answer, along with comments on both the question and the accepted answer.
3. **Post a live Peer Mentor answer:** Sign in as **Bilal Mentor** (`bilal.mentor@educonnect.edu` / `Mentor1234!`), open Omar's unanswered question (`"How does Dijkstra's algorithm handle graphs with negative edge weights?"`), and submit an answer explaining why greedy relaxation fails on negative weights and when Bellman-Ford is needed.
4. **Demonstrate self-vote protection:** While still signed in as Bilal, attempt to upvote his own new answer and confirm it is blocked (`403` — enforced in both the backend service and PostgreSQL trigger).
5. **Upvote & accept the answer:**
   - As **Ayesha**, upvote Bilal's new answer (score becomes `+1`), then demonstrate switching or removing a vote.
   - As **Omar** (the question author), mark Bilal's answer as the **Accepted Answer** and confirm it displays the accepted badge and pins to the top.
6. **Demonstrate `closed` thread rules:** Open Bilal's closed question (`"Big-O complexity summary for midterm sorting algorithms"`). Confirm posting a new **answer** is blocked (`409`), while posting a **comment** is still allowed (`201`).
7. **Demonstrate editing & soft-deleting own content:** Edit a question, answer, or comment as its author and confirm the edited indicator appears; soft-delete a test comment and confirm it disappears from the thread.

### Stage 4: Semantic Search & Keyword Fallback

1. **Run a conceptual semantic search:** As Ayesha, open **Search** and query `"self-balancing binary search tree performance"` (does not match exact titles word-for-word). Confirm:
   - Results include seeded questions, answers, and published resources ranked by `pgvector` cosine similarity (`mode: "semantic"`).
   - The daily AI quota counter updates (out of `50/day`).
   - Comments and Ayesha's unpublished `awaiting_file` draft resource are excluded.
2. **Apply search filters:** Filter results by community (`CS-301`, query `"inverted index"`) and by content type (`Resources`, query `"graphs"`).
3. **Demonstrate transparent keyword fallback (optional):** Temporarily unset `GEMINI_API_KEY` and restart the backend, then search for `"AVL rotations"`. Confirm results still load via PostgreSQL `tsvector` keyword search (`mode: "keyword_fallback"`) with a plain-language fallback notice and without consuming daily AI quota.

### Stage 5: Academic Resources (Listing, Privacy, Two-Step Upload & Signed URLs)

1. **Browse and filter published resources:** In `CS-201` -> **Resources**, view the seeded study materials and filter by file type (`PDF`, `TXT`, `PNG`).
2. **Demonstrate `awaiting_file` draft privacy:**
   - As **Ayesha**, open her seeded draft `"Dynamic Programming Practice Worksheet (Draft)"` — confirm it is visible to her in `awaiting_file` state.
   - As **Omar**, confirm that draft is hidden from the resource list and inaccessible (`404`).
3. **Demonstrate two-step upload & file validation:**
   - As **Ayesha** in `CS-201`, start a new resource upload by submitting title and description (Step 1 creates the `awaiting_file` draft).
   - Attempt to upload an invalid or spoofed file (e.g., a `.txt` renamed to `.pdf` or an unsupported file format) and confirm the backend rejects it (`400`) while **preserving the draft metadata** so Ayesha does not need to re-enter it.
   - Retry Step 2 with a valid file (e.g., a `.txt` or `.pdf` `<= 25 MB`). _(Requires an active Supabase Storage bucket; if storage returns `503`, the draft remains saved for retry.)_
4. **Preview & download via short-lived signed URLs:** As **Omar**, open a published resource (e.g., `"CS-201 Balanced Trees & Rotations Study Guide"`) and trigger **Preview** and **Download** to confirm authenticated short-lived (300s) signed URLs are generated. _(Requires an active Supabase Storage bucket.)_
5. **Edit metadata & soft-delete:** As **Ayesha**, edit the title/description of one of her resources and optionally soft-delete a test resource, confirming it disappears from listings and search.

### Stage 6: Admin Governance & RBAC (Administrator)

1. **Verify RBAC enforcement:** While signed in as a Student (`Ayesha`), confirm Admin-only actions (such as managing communities or suspending users) are blocked (`403`).
2. **Sign in as Admin:** Log in with `admin@educonnect.edu` / `Admin1234!`.
3. **Manage course communities:** Open the Admin Communities view (shows both `active` and `archived` communities), create a new course community (e.g., `SE-310 — Software Engineering`), edit its name/description, and archive it. Confirm the archived community no longer appears in the active student catalog.
4. **Lock a question thread:** Open the `CS-201` AVL question thread as Admin and change its state to **Locked**. Switch to a Student window and confirm all new answers, comments, and edits on that thread are now blocked (`409`).
5. **Suspend an active user & verify immediate session revocation:** Suspend **Omar** (`omar.student@educonnect.edu`, using his UUID printed by `npm run db:seed:demo`) with a reason (e.g., `"Demo suspension test."`). Switch to Omar's active browser window and refresh or perform any action — confirm his session is immediately invalidated (`401`) and signing back in is blocked (`403`).
6. **Reactivate a suspended user:** Reactivate **Zara** (`zara.suspended@educonnect.edu`) from Admin controls, then sign in as Zara (`Student1234!`) to confirm access is restored immediately.

---

## 6. Known Limitations & Post-MVP Scope

The following features are **not implemented** in this MVP backend (do not attempt to demo them):

- **No email verification or password reset emails:** Better Auth runs with `requireEmailVerification: false`. Resend email integration is deferred to post-MVP.
- **No `GET /api/v1/admin/users` endpoint:** Admins can suspend/reactivate accounts via `PATCH /api/v1/admin/users/:userId/status`, but must obtain the target user's UUID from registration/post responses or the `npm run db:seed:demo` console output.
- **Author-only content deletion:** Soft-deleting questions, answers, comments, and resources is restricted to the original author; Admins can lock threads and suspend accounts, but content moderation/removal queues (`SS-9`) are post-MVP.
- **Peer Mentor role permissions match Student in MVP:** Dedicated mentorship requests, mentor approval, sessions, and ratings (`SS-5`) are post-MVP. In MVP, `peer_mentor` is surfaced as a role badge (`author.role: "peer_mentor"`) across Q&A, resources, and search.
- **Other deferred post-MVP subsystems:** Study groups & Jitsi Meet sessions (`SS-4`), Socket.IO real-time chat & notifications (`SS-7`), reputation & point rules (`SS-8`), and AI moderation/reports/appeals/blocking/audit logs (`SS-9`).
- **Response envelope difference on `/api/v1/auth/*`:** Better Auth routes return Better Auth's native JSON shape (`{ token, user }` or `{ code, message }`), whereas all custom EduConnect routes return `{ success, data, meta? }` or `{ success: false, error }`.

---

## 7. Troubleshooting & Pre-Demo Readiness

- **Resource upload / preview / download returns `503 SERVICE_UNAVAILABLE`:** Verify your Supabase project is **ACTIVE** (not paused/`INACTIVE`), `SUPABASE_URL` resolves via DNS, `SUPABASE_SERVICE_ROLE_KEY` is valid, and the private bucket `educonnect-resources` exists. Once restored, re-run `npm run db:seed:demo` so seeded sample files are uploaded to the bucket.
- **Search returns `mode: "keyword_fallback"`:** Check that `GEMINI_API_KEY` is set and valid, and that `npm run db:seed:demo` (or the running server's background job runner) has populated `post.embedding`.
- **Browser / frontend requests return `403 Invalid origin`:** Ensure `CORS_ORIGIN` in `.env` exactly matches the frontend origin (e.g., `http://localhost:3000`).
- **Account locked during repeated demos:** Run `npm run db:demo:fresh` to reset all lockouts, sessions, and demo data in seconds.
