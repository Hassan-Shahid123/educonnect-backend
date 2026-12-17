# EduConnect API Specification

This document specifies all **implemented** REST API endpoints, authentication requirements, request validation rules, response envelopes, and error handling in `educonnect-backend`, followed by a concise summary of planned endpoints.

All routes are mounted under `/api/v1` (`src/app.ts`, `src/routes/index.ts`).

---

## 1. General Conventions

- **Base Path:** `/api/v1`
- **Content Type:** `application/json` (request body limit: `1mb`, `MAX_JSON_BODY_SIZE` in `src/constants/limits.ts`).
- **CORS:** Configured with `origin: env.CORS_ORIGIN` and `credentials: true` (`src/app.ts`).
- **Authentication Mechanism:** Better Auth PostgreSQL-backed HTTP-only session cookie (`better-auth.session_token`).
  - Inactivity timeout: **30 minutes** (`SESSION_INACTIVITY_TIMEOUT_MINUTES = 30`).
  - Sliding session refresh interval: **60 seconds** (`SESSION_UPDATE_AGE_SECONDS = 60`).
  - Protected routes run `requireAuth` (`src/middleware/auth.middleware.ts`), which validates the session, checks `status !== 'suspended'` (revoking all sessions and returning `403` if suspended), and attaches `{ user, session }` to `res.locals.auth`.
- **Server-Side Validation:** All custom endpoints validate `params`, `query`, and `body` via `validate(...)` (`src/middleware/validate.middleware.ts`) using Zod 4 schemas.

### Standard Response Envelopes (`src/utils/api-response.ts`)

All custom EduConnect routes return one of the following shapes:

- **Success (`200` / `201`):**
  ```json
  {
    "success": true,
    "data": {},
    "meta": { "page": 1, "limit": 20, "total": 42 }
  }
  ```
  (`meta` is included only on paginated endpoints.)
- **No Content (`204`):** Empty response body (`sendNoContent`).
- **Error (`4xx` / `5xx`):**
  ```json
  {
    "success": false,
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "Please check the highlighted fields and try again.",
      "details": [{ "field": "code", "message": "Course code must be at least 2 characters." }]
    }
  }
  ```
  (`details` is omitted when empty.)

> **Note on Better Auth Routes (`/api/v1/auth/*`):** Routes handled directly by Better Auth (`toNodeHandler(auth)`) return Better Auth's native JSON format (e.g., `{ user, session, token }` on success and `{ code, message }` on error) rather than the `sendSuccess`/`sendError` envelope.

---

## 2. Error Handling (`src/middleware/error.middleware.ts`)

| Error Code (`src/constants/error-codes.ts`) | HTTP Status | Trigger / Normalization                                                                                           |
| :------------------------------------------ | :---------- | :---------------------------------------------------------------------------------------------------------------- |
| `VALIDATION_ERROR`                          | `400`       | Zod schema failure (`ZodError`), includes field-level `details`                                                   |
| `BAD_REQUEST`                               | `400`       | `badRequest(...)`, PostgreSQL `23503` (FK violation) or `22P02` (invalid syntax/UUID)                             |
| `UNAUTHORIZED`                              | `401`       | Missing, invalid, or expired session (`requireAuth`)                                                              |
| `FORBIDDEN`                                 | `403`       | Insufficient role (`requireRole`), suspended account, non-member or archived community (`requireCommunityMember`) |
| `NOT_FOUND`                                 | `404`       | Unmatched route (`notFoundMiddleware`) or missing entity (`notFound(...)`)                                        |
| `CONFLICT`                                  | `409`       | Domain conflict (`conflict(...)`) or PostgreSQL `23505` (unique constraint violation)                             |
| `PAYLOAD_TOO_LARGE`                         | `413`       | Resource file upload exceeds the 25 MB limit (`payloadTooLarge(...)` / Multer `LIMIT_FILE_SIZE`)                  |
| `TOO_MANY_REQUESTS`                         | `429`       | Rate limit / lockout (`tooManyRequests(...)`)                                                                     |
| `SERVICE_UNAVAILABLE`                       | `503`       | DB/extension health failure or upstream storage failure (`serviceUnavailable(...)`)                               |
| `INTERNAL_ERROR`                            | `500`       | Unhandled server errors (logged internally via Pino; stack traces/details never exposed)                          |

---

## 3. Implemented Endpoints (Verified — Phases 1 & 2)

### 3.1 Health (`src/routes/health.routes.ts`)

#### `GET /api/v1/health`

- **Auth:** Public
- **Response (`200`):**
  ```json
  {
    "success": true,
    "data": {
      "status": "ok",
      "database": "connected",
      "pgvector": true,
      "timestamp": "2026-12-12T00:00:00.000Z",
      "uptime": 120
    }
  }
  ```
- **Errors:** `503 SERVICE_UNAVAILABLE` if PostgreSQL connection fails or the `pgvector` extension is not enabled.

---

### 3.2 Authentication — Better Auth (`src/modules/auth/auth.config.ts`)

Mounted at `/api/v1/auth/*splat`. Email verification (`requireEmailVerification: false`) and password reset emails are **not enabled** in the current MVP. User `role` is immutable via Better Auth endpoints: `POST /api/v1/auth/update-user` and Better Auth `databaseHooks.user.update.before` reject any `role` modification with `403` (`"Role cannot be changed."`).

#### `POST /api/v1/auth/sign-up/email`

- **Auth:** Public
- **Request Body:**
  | Field      | Type     | Rules                                                                                |
  | :--------- | :------- | :----------------------------------------------------------------------------------- |
  | `name`     | `string` | Required, trimmed, 1–100 chars                                                       |
  | `email`    | `string` | Required, valid email, normalized to lowercase                                       |
  | `password` | `string` | Required, 8–128 chars                                                                |
  | `role`     | `string` | Optional, `'student' \| 'peer_mentor'` (defaults to `'student'`; `'admin'` rejected) |
- **Response (`200`):** Better Auth user/session payload + `Set-Cookie: better-auth.session_token=...` (auto-signed in immediately).
- **Errors:** `400` validation error (invalid role/email/name/short password); `400`/`409`/`422` duplicate email.

#### `POST /api/v1/auth/sign-in/email`

- **Auth:** Public
- **Request Body:** `{ "email": "string", "password": "string" }`
- **Behavior & Security Hooks (`lockout.service.ts`):**
  - Blocks suspended accounts before credential verification with `403` and the suspension reason message.
  - Blocks locked accounts with `429` (`"Too many failed login attempts. Please try again in 15 minutes."`).
  - Normalizes failed credential attempts (`401`) to the generic message `"Invalid email or password."` and atomically increments `failed_login_count`; **5 consecutive failures** trigger a **15-minute lockout**.
  - Resets `failed_login_count` and `locked_until` on successful login (and automatically clears expired lockouts).
- **Response (`200`):** Better Auth user/session payload + `Set-Cookie`.

#### `POST /api/v1/auth/sign-out`

- **Auth:** Session cookie
- **Response (`200`):** Immediately deletes the session from `auth_session` and clears the cookie.

#### `GET /api/v1/auth/get-session`

- **Auth:** Session cookie
- **Response (`200`):** Better Auth built-in session/user payload (or `null` if unauthenticated).

---

### 3.3 Users & Admin User Management (`src/modules/auth/auth.routes.ts`)

#### `GET /api/v1/users/me`

- **Auth:** `requireAuth` (any active authenticated role)
- **Response (`200`):**
  ```json
  {
    "success": true,
    "data": {
      "id": "uuid",
      "name": "Alice Student",
      "email": "alice@educonnect.edu",
      "role": "student",
      "status": "active"
    }
  }
  ```
- **Errors:** `401 UNAUTHORIZED`, `403 FORBIDDEN` (if account is suspended; revokes active sessions).

#### `PATCH /api/v1/admin/users/:userId/status`

- **Auth:** `requireAuth`, `requireRole('admin')`
- **Path Params:** `userId` (`uuid`)
- **Request Body (`auth.schemas.ts`):**
  | Field              | Type             | Rules                                                                              |
  | :----------------- | :--------------- | :--------------------------------------------------------------------------------- |
  | `status`           | `string`         | Required, `'active' \| 'suspended'`                                                |
  | `suspensionReason` | `string \| null` | Optional, trimmed, 1–500 chars when provided (cleared to `null` when reactivating) |
- **Behavior:** Rejects self-suspension (`400`). When setting `status = 'suspended'`, atomically updates `app_user` and revokes all active rows in `auth_session` within a transaction.
- **Response (`200`):** Updated `PublicUser` (`{ id, name, email, role, status, suspensionReason }`).
- **Errors:** `400 BAD_REQUEST` / `VALIDATION_ERROR`, `401 UNAUTHORIZED`, `403 FORBIDDEN`, `404 NOT_FOUND`.

---

## 4. Implemented Endpoints (Verified — Phase 3)

> **Status:** Implemented and verified on branch `feat/phase-3-course-communities` (`src/modules/communities/community.routes.ts`, mounted in `src/routes/index.ts`) with unit and Supertest integration tests (`tests/unit/community-*.test.ts`, `tests/integration/community.test.ts`).

### 4.1 Member Community Endpoints (`/api/v1/communities`)

All routes require `requireAuth`.

#### `GET /api/v1/communities`

Lists and searches **active** course communities (ordered by `code ASC, name ASC`).

- **Query Params (`listCommunitiesQuerySchema`):**
  - `search` (optional `string`, trimmed, max `100` chars; case-insensitive substring match against `code` or `name`)
  - `page` (optional `int >= 1`, default `1`)
  - `limit` (optional `int 1–50`, default `20`)
- **Response (`200`):** Paginated `CommunitySummary[]` with `meta: { page, limit, total }`:
  ```json
  {
    "success": true,
    "data": [
      {
        "id": "uuid",
        "code": "CS101",
        "name": "Introduction to Computer Science",
        "description": "Foundational CS course.",
        "status": "active",
        "createdAt": "2026-12-12T00:00:00.000Z",
        "updatedAt": "2026-12-12T00:00:00.000Z",
        "memberCount": 12,
        "isMember": true
      }
    ],
    "meta": { "page": 1, "limit": 20, "total": 1 }
  }
  ```

#### `GET /api/v1/communities/me`

Lists the authenticated user's joined communities ("My Courses"), ordered by `joinedAt DESC, code ASC`.

- **Query Params (`listMyCommunitiesQuerySchema`):**
  - `status` (optional `'active' | 'archived' | 'all'`, default `'all'`)
  - `page` (default `1`), `limit` (1–50, default `20`)
- **Response (`200`):** Paginated `MyCommunitySummary[]` (same fields as `CommunitySummary`, with `isMember: true` and `joinedAt`) + `meta`.

#### `GET /api/v1/communities/:communityId`

- **Path Params:** `communityId` (`uuid`)
- **Response (`200`):** Single `CommunitySummary`.
- **Errors:** `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `404 NOT_FOUND`.

#### `POST /api/v1/communities/:communityId/membership`

Joins an active course community.

- **Path Params:** `communityId` (`uuid`)
- **Response (`201`):** `{ "userId": "uuid", "communityId": "uuid", "joinedAt": "ISO-8601" }`.
- **Errors:** `404 NOT_FOUND` (community missing), `409 CONFLICT` (community is archived or user is already a member).

#### `DELETE /api/v1/communities/:communityId/membership`

Leaves a course community (retains any prior posts/contributions).

- **Path Params:** `communityId` (`uuid`)
- **Response (`204`):** No content.
- **Errors:** `404 NOT_FOUND` (community missing or user is not a member).

---

### 4.2 Admin Community Endpoints (`/api/v1/admin/communities`)

All routes require `requireAuth` and `requireRole('admin')`.

#### `GET /api/v1/admin/communities`

Lists all communities across statuses.

- **Query Params (`adminListCommunitiesQuerySchema`):** `search?` (max `100`), `status` (`'active' | 'archived' | 'all'`, default `'all'`), `page` (default `1`), `limit` (1–50, default `20`).
- **Response (`200`):** Paginated `CommunitySummary[]` + `meta`.

#### `POST /api/v1/admin/communities`

Creates a new active course community.

- **Request Body (`createCommunityBodySchema`):**
  | Field         | Type             | Rules                                                                   |
  | :------------ | :--------------- | :---------------------------------------------------------------------- |
  | `code`        | `string`         | Required, trimmed, uppercased, 2–32 chars, `/^[A-Z0-9][A-Z0-9\s\-/]*$/` |
  | `name`        | `string`         | Required, trimmed, 2–150 chars                                          |
  | `description` | `string \| null` | Optional, trimmed, max 2000 chars (empty string normalized to `null`)   |
- **Response (`201`):** `CommunityRecord` (`id`, `code`, `name`, `description`, `status`, `createdAt`, `updatedAt`).
- **Errors:** `400 VALIDATION_ERROR`, `401`, `403`, `409 CONFLICT` (case-insensitive duplicate `code`).

#### `PATCH /api/v1/admin/communities/:communityId`

Updates mutable community fields.

- **Path Params:** `communityId` (`uuid`)
- **Request Body (`updateCommunityBodySchema`):** At least one of `code`, `name`, or `description` (same field rules as create).
- **Response (`200`):** Updated `CommunityRecord`.
- **Errors:** `400 VALIDATION_ERROR`, `401`, `403`, `404 NOT_FOUND`, `409 CONFLICT`.

#### `PATCH /api/v1/admin/communities/:communityId/archive`

Idempotently archives a community (`status = 'archived'`).

- **Path Params:** `communityId` (`uuid`)
- **Response (`200`):** Archived `CommunityRecord`.
- **Errors:** `400 VALIDATION_ERROR`, `401`, `403`, `404 NOT_FOUND`.

### Community Membership Guard (`src/middleware/community-member.middleware.ts`)

`requireCommunityMember` is implemented for upcoming Phase 4 and Phase 6 community write endpoints. Expecting `requireAuth` and `:communityId`, it returns `401` (unauthenticated), `400` (invalid UUID), `404` (community not found), or `403` (archived community or non-member), and attaches `{ id, code, name, status }` to `res.locals.community`.

---

## 5. Implemented Endpoints (Verified — Phase 4)

> **Status:** Implemented and verified on branch `feat/phase-4-academic-qa` (`src/modules/qa/{questions,answers,comments}/*.routes.ts`, mounted in `src/routes/index.ts`) with unit and Supertest integration tests (`tests/unit/qa-schemas.test.ts`, `tests/integration/qa.test.ts`).

All routes require `requireAuth`. Posting questions, answers, comments, and casting/switching votes additionally require active membership in an **active** course community (`FR-022`, `BR-2`).

### 5.1 Community Question Endpoints (`/api/v1/communities/:communityId/questions`)

#### `POST /api/v1/communities/:communityId/questions`

Creates a new published, open question (`FR-025`).

- **Guards:** `requireAuth`, `requireCommunityMember`
- **Request Body (`createQuestionBodySchema`):**
  - `title` (required `string`, trimmed, `5`–`200` chars)
  - `body` (required `string`, trimmed, `1`–`20,000` chars)
- **Response (`201`):** `QuestionSummary` (`id`, `communityId`, `title`, `body`, `status`, `threadState`, `createdAt`, `editedAt`, `isEdited`, `author: { id, name, role }`, `answerCount`, `voteScore`, `hasAcceptedAnswer`).
- **Errors:** `400 VALIDATION_ERROR` / `BAD_REQUEST`, `401`, `403` (non-member or archived community), `404`.

#### `GET /api/v1/communities/:communityId/questions`

Lists published questions in a course community (`FR-030`).

- **Query Params (`listQuestionsQuerySchema`):**
  - `sort` (optional `'recent' | 'votes'`, default `'recent'`; `'votes'` ranks by aggregate vote score across each question's published answers with `createdAt DESC` tie-breaker)
  - `unanswered` (optional `'true' | 'false'`, default `false`; filters to questions with 0 published answers)
  - `page` (default `1`), `limit` (`1`–`50`, default `20`)
- **Response (`200`):** Paginated `QuestionSummary[]` + `meta: { page, limit, total }`.
- **Errors:** `400 VALIDATION_ERROR`, `401`, `404` (community not found).

### 5.2 Question Thread Endpoints (`/api/v1/questions`)

- **`GET /api/v1/questions/:questionId`** — Returns `QuestionThreadDetail` (`QuestionSummary` + chronological `comments` + `answers` ordered by accepted first, `voteScore DESC`, `createdAt ASC`, each including `voteScore`, `userVote`, `isAccepted`, `isEdited`, and `comments`). (`200`, `404`)
- **`PATCH /api/v1/questions/:questionId`** — Author-only edit (`title` and/or `body`); sets `editedAt` and `isEdited: true`. Rejects `locked` threads (`409`). (`200`, `400`, `403`, `404`, `409`)
- **`DELETE /api/v1/questions/:questionId`** — Author-only soft-delete (`status = 'removed'`). (`204`, `403`, `404`)
- **`PATCH /api/v1/questions/:questionId/state`** — Updates `threadState` (`'open' | 'closed' | 'locked'`, `FR-026`). Admins may set any state; question authors may toggle between `'open'` and `'closed'` unless locked. (`200`, `400`, `403`, `404`)
- **`POST /api/v1/questions/:questionId/answers`** — Active member posts an answer (`body` `1`–`20,000` chars) under an `'open'` question; rejects `'closed'` or `'locked'` threads with `409`. (`201`, `400`, `403`, `404`, `409`)
- **`POST /api/v1/questions/:questionId/comments`** — Active member posts a comment (`body` `1`–`20,000` chars) on a non-locked question (`'closed'` still permits comments). (`201`, `400`, `403`, `404`, `409`)
- **`PUT /api/v1/questions/:questionId/accepted-answer`** — Question author marks or atomically switches the single accepted answer (`{ answerId }`, `FR-027`). Rejects `locked` threads (`409`) and cross-question answers (`404`). (`200`, `400`, `403`, `404`, `409`)
- **`DELETE /api/v1/questions/:questionId/accepted-answer`** — Question author idempotently clears the accepted answer. (`204`, `403`, `404`, `409`)

### 5.3 Answer Endpoints (`/api/v1/answers`)

- **`PATCH /api/v1/answers/:answerId`** — Author-only edit (`body` `1`–`20,000` chars); sets `editedAt`. Rejects when parent question is `locked` (`409`). (`200`, `400`, `403`, `404`, `409`)
- **`DELETE /api/v1/answers/:answerId`** — Author-only soft-delete (`status = 'removed'`, clears `acceptedAt`). (`204`, `403`, `404`)
- **`POST /api/v1/answers/:answerId/comments`** — Active member posts a comment on a published answer under a non-locked question. (`201`, `400`, `403`, `404`, `409`)
- **`PUT /api/v1/answers/:answerId/vote`** — Active member casts or switches vote (`{ value: 1 | -1 }`, `FR-029`, `BR-3`); rejects self-voting (`403`). Returns `{ answerId, voteScore, userVote }`. (`200`, `400`, `403`, `404`)
- **`DELETE /api/v1/answers/:answerId/vote`** — Removes caller's vote on an answer and returns `{ answerId, voteScore, userVote: null }`, or `404` if no vote existed. (`200`, `404`)

### 5.4 Comment Endpoints (`/api/v1/comments`)

- **`PATCH /api/v1/comments/:commentId`** — Author-only edit (`body` `1`–`20,000` chars); sets `editedAt`. Rejects when root question is `locked` (`409`). (`200`, `400`, `403`, `404`, `409`)
- **`DELETE /api/v1/comments/:commentId`** — Author-only soft-delete (`status = 'removed'`). (`204`, `403`, `404`)

---

## 6. Implemented Endpoints (Verified — Phase 5)

> **Status:** Implemented and verified on branch `feat/phase-5-semantic-search` (`src/modules/search/search.routes.ts`, mounted at `/api/v1/search` in `src/routes/index.ts`) with unit and Supertest integration tests (`tests/unit/{gemini,job-runner,search-schemas}.test.ts`, `tests/integration/search.test.ts`).

### 6.1 Search Endpoint (`/api/v1/search`)

#### `GET /api/v1/search`

Searches published questions, answers, and resources using `pgvector` cosine similarity (`FR-032`), transparently falling back to PostgreSQL `tsvector` keyword search when Gemini is unavailable or the caller reaches the 50 AI requests/day limit (`FR-040`, `BR-10`). Removed posts, orphaned answers under removed questions, `awaiting_file` resources, and comments are always excluded (`FR-039`).

- **Auth:** `requireAuth` (any active authenticated role)
- **Query Params (`searchQuerySchema`):**
  - `q` (required `string`, trimmed, `2`–`300` chars)
  - `communityId` (optional `uuid`; returns `404` if the community does not exist)
  - `type` (optional `'question' | 'answer' | 'resource'`; `'comment'` rejected with `400`)
  - `page` (optional `int >= 1`, default `1`)
  - `limit` (optional `int 1–50`, default `20`)
- **Response (`200`):**
  ```json
  {
    "success": true,
    "data": {
      "query": "AVL tree rotations",
      "mode": "semantic",
      "fallbackReason": null,
      "notice": null,
      "aiQuota": { "limit": 50, "used": 1, "remaining": 49 },
      "items": [
        {
          "id": "uuid",
          "postType": "question",
          "community": { "id": "uuid", "code": "CS-201", "name": "Data Structures & Algorithms" },
          "author": { "id": "uuid", "name": "Alice Author", "role": "student" },
          "parentId": null,
          "parentTitle": null,
          "title": "How do AVL tree rotations work?",
          "snippet": "AVL tree rotation guide...",
          "score": 0.9812,
          "createdAt": "2026-12-14T10:00:00.000Z",
          "editedAt": null
        }
      ]
    },
    "meta": { "page": 1, "limit": 20, "total": 1 }
  }
  ```
  - When fallback occurs: `mode` is `'keyword_fallback'`, `fallbackReason` is `'ai_unavailable'` or `'quota_exceeded'`, and `notice` contains a plain-language explanation (`NFR-45`). Provider outages do not consume (or refund) the caller's daily quota.
- **Errors:** `400 VALIDATION_ERROR`, `401 UNAUTHORIZED`, `404 NOT_FOUND` (missing `communityId`).

---

## 7. Implemented Endpoints (Verified — Phase 6)

> **Status:** Implemented and verified on branch `feat/phase-6-academic-resources` (`src/modules/resources/{community-resources,resources}.routes.ts`, mounted in `src/routes/index.ts`) with unit and Supertest integration tests (`tests/unit/{file-validation,resource-schemas,upload-middleware}.test.ts`, `tests/integration/resources.test.ts`).

All routes require `requireAuth` (`401 UNAUTHORIZED` when unauthenticated). Step 1 metadata creation and Step 2 file upload additionally require active membership in an **active** course community (`FR-022`, `BR-2`).

### 7.1 Community Resource Endpoints (`/api/v1/communities/:communityId/resources`)

#### `POST /api/v1/communities/:communityId/resources`

Step 1 of the two-step upload flow: creates resource metadata (`post_type = 'resource'`, `status = 'awaiting_file'`, `FR-043`).

- **Guards:** `requireAuth`, `requireCommunityMember`
- **Request Body (`createResourceBodySchema`):**
  - `title` (required `string`, trimmed, `5`–`200` chars)
  - `description` (optional `string | null`, trimmed, max `20,000` chars; empty string normalized to `null`)
- **Response (`201`):** `ResourceDetail` with `status: 'awaiting_file'` and `file: null`.
- **Errors:** `400 VALIDATION_ERROR`, `401`, `403` (non-member or archived community), `404`.

#### `GET /api/v1/communities/:communityId/resources`

Lists published resources in a course community (`FR-048`, ordered by `createdAt DESC`).

- **Query Params (`listResourcesQuerySchema`):**
  - `type` (optional `'pdf' | 'docx' | 'pptx' | 'txt' | 'png' | 'jpeg' | 'mp4'`)
  - `page` (default `1`), `limit` (`1`–`50`, default `20`)
- **Response (`200`):** Paginated `PublishedResourceSummary[]` + `meta: { page, limit, total }`. Each `file` object includes `id`, `originalName`, `mimeType`, `fileType`, `sizeBytes`, `sha256`, and `createdAt` (`storagePath` is never exposed).
- **Errors:** `400 VALIDATION_ERROR`, `401`, `404` (community not found).

### 7.2 Resource Item, File Upload & Signed URL Endpoints (`/api/v1/resources`)

- **`GET /api/v1/resources/:resourceId`** — Returns `ResourceDetail`. Published resources are visible to all authenticated users; `awaiting_file` drafts are visible only to their uploader (`404` to others). (`200`, `400`, `401`, `404`)
- **`POST /api/v1/resources/:resourceId/file`** — Step 2 multipart file upload (`multipart/form-data`, single field `'file'`, `<= 25 MB`; `FR-044`, `FR-045`, `NFR-18`). Validates uploader ownership, `awaiting_file` status, active community membership, allowed MIME type (`PDF`, `DOCX`, `PPTX`, `TXT`, `PNG`, `JPEG`, `MP4`), and binary/UTF-8 magic-byte signature; computes SHA-256; uploads to private Supabase Storage; atomically inserts `stored_file`, transitions `post.status` to `'published'`, and enqueues `embed_content` for Phase 5 search. On storage failure (`503`), preserves `awaiting_file` metadata for retry without re-entry. (`201`, `400`, `401`, `403`, `404`, `409`, `413`, `503`)
- **`PATCH /api/v1/resources/:resourceId`** — Uploader-only metadata edit (`title` and/or `description`); sets `editedAt` and re-enqueues `embed_content` when published (`FR-051`). (`200`, `400`, `401`, `403`, `404`)
- **`DELETE /api/v1/resources/:resourceId`** — Uploader-only soft-delete (`status = 'removed'`, `FR-051`). Immediately hides the resource from listings, detail, signed URLs, and search. (`204`, `400`, `401`, `403`, `404`)
- **`GET /api/v1/resources/:resourceId/preview`** — Generates a short-lived (`300s`) inline signed preview URL for a published resource (`FR-050`, `NFR-18`). (`200`, `400`, `401`, `404`, `503`)
- **`GET /api/v1/resources/:resourceId/download`** — Generates a short-lived (`300s`) attachment signed download URL with `download: originalName` (`FR-050`, `NFR-18`). (`200`, `400`, `401`, `404`, `503`)

---

## 8. Planned Endpoints (Post-MVP)

| Target Phase / Scope | Route Area                             | Planned Functionality                                                                                                                                                                | Reference                                  |
| :------------------- | :------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------- |
| **Post-MVP**         | `SS-4`, `SS-5`, `SS-7`, `SS-8`, `SS-9` | Study groups & Jitsi sessions, mentorship & ratings, Socket.IO real-time chat & notifications, reputation & point rules, AI moderation queue, appeals, reports, blocking, audit logs | [SDS.pdf](./SDS.pdf) Table 5.5 (pp. 36–37) |
