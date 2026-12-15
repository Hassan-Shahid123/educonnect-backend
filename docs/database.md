# EduConnect Database Documentation

This document describes the PostgreSQL + `pgvector` schema, implemented entities, relationships, constraints, indexes, and planned tables for `educonnect-backend`.

For the full 32-table target design and crow's-foot Entity Relationship Diagrams, see [SDS.pdf](./SDS.pdf) (Section 5, Figures 5.1–5.4, pages 27–35).

---

## 1. Engine, Tooling & Schema Conventions

- **Engine:** PostgreSQL 15+ with the **`pgvector`** extension (`CREATE EXTENSION IF NOT EXISTS vector`). Local PostgreSQL is used during development and switches to Supabase PostgreSQL via `DATABASE_URL` for deployment.
- **ORM & Migrations:** Drizzle ORM (`src/db/index.ts`, `src/db/schema/index.ts`) and `drizzle-kit` (`drizzle.config.ts`) generating SQL migrations in `src/db/migrations/`.
- **Transaction Pattern:** `src/db/index.ts` exports `db`, `pool`, `DbTransaction`, and `DbOrTx`. Repository and service functions accept `executor: DbOrTx = db` so multi-step mutations execute inside `db.transaction(...)`.
- **Schema Conventions (SDS Section 5):**
  - `uuid` primary keys (`defaultRandom()` / `gen_random_uuid()`) for URL-exposed entities.
  - `bigint identity` for append-only logs and queues (planned: `job`, `point_transaction`, `audit_log`).
  - Composite primary keys for associative tables (`community_membership`, `answer_vote`).
  - All timestamps stored as UTC `timestamp with time zone` (`timestamptz`).
  - Fixed enumerations enforced via PostgreSQL `CHECK` constraints rather than lookup tables.
  - Status-based retirement / soft-delete instead of hard deletes (`community.status = 'archived'`, `post.status = 'removed'`).

---

## 2. ERD Reference

- **Full Target ERDs (32 tables — extracted from [SDS.pdf](./SDS.pdf) Section 5, pp. 28–30):**
  - Figure 5.1 (p. 28): [Overview ERD — All 32 Tables](./erd/erd-overview.png)
  - Figure 5.2 (p. 29): [Identity, Communities, and Content (`SS-1`, `SS-2`, `SS-3`, `SS-6`)](./erd/erd-identity-communities-content.png)
  - Figure 5.3 (p. 29): [Study Groups and Communication (`SS-4`, `SS-7`)](./erd/erd-study-groups-communication.png)
  - Figure 5.4 (p. 30): [Mentorship, Reputation, and Moderation (`SS-5`, `SS-8`, `SS-9`)](./erd/erd-mentorship-reputation-moderation.png)
  - _Note:_ `EduConnect_Schema.sql` referenced in SDS Section 5 is not embedded in `SDS.pdf`. Use [SDS.pdf](./SDS.pdf) (Table 5.3, pp. 31–35) for the full 32-table target specification and `src/db/migrations/` as the authoritative SQL for implemented tables.
- **Implemented Schema ERD (10 tables — Migrations `0000`–`0006`):**

```mermaid
erDiagram
    app_user ||--o{ auth_session : "has sessions (CASCADE)"
    app_user ||--o{ auth_account : "has accounts (CASCADE)"
    app_user ||--o{ community_membership : "joins (RESTRICT)"
    community ||--o{ community_membership : "has members (RESTRICT)"
    community ||--o{ post : "contains (RESTRICT)"
    app_user ||--o{ post : "authors (RESTRICT)"
    post ||--o{ post : "parent_id, community_id (RESTRICT)"
    post ||--o{ answer_vote : "receives votes (RESTRICT)"
    app_user ||--o{ answer_vote : "casts votes (RESTRICT)"
    app_user ||--o{ stored_file : "owns files (RESTRICT)"
    post ||--o{ stored_file : "attaches files (RESTRICT)"

    app_user {
        uuid id PK
        text name
        text email UK
        boolean email_verified
        text image
        text role
        text status
        text suspension_reason
        smallint failed_login_count
        timestamptz locked_until
        smallint ai_request_count
        date ai_count_date
        timestamptz created_at
        timestamptz updated_at
    }

    auth_session {
        uuid id PK
        uuid user_id FK
        text token UK
        timestamptz expires_at
        text ip_address
        text user_agent
        timestamptz created_at
        timestamptz updated_at
    }

    auth_account {
        uuid id PK
        text account_id
        text provider_id
        uuid user_id FK
        text password
        timestamptz created_at
        timestamptz updated_at
    }

    auth_verification {
        uuid id PK
        text identifier
        text value
        timestamptz expires_at
        timestamptz created_at
        timestamptz updated_at
    }

    community {
        uuid id PK
        text code
        text name
        text description
        text status
        timestamptz created_at
        timestamptz updated_at
    }

    community_membership {
        uuid user_id PK,FK
        uuid community_id PK,FK
        timestamptz joined_at
    }

    post {
        uuid id PK
        text post_type
        uuid community_id FK
        uuid author_id FK
        uuid parent_id FK
        text title
        text body
        text status
        text thread_state
        timestamptz accepted_at
        vector embedding
        text embedding_model
        tsvector search_text
        timestamptz created_at
        timestamptz edited_at
    }

    answer_vote {
        uuid post_id PK,FK
        uuid user_id PK,FK
        smallint value
        timestamptz created_at
    }

    job {
        bigint id PK
        text job_type
        jsonb payload
        text status
        smallint attempts
        smallint max_attempts
        timestamptz run_after
        timestamptz started_at
        text last_error
        timestamptz created_at
        timestamptz completed_at
    }

    stored_file {
        uuid id PK
        uuid owner_id FK
        uuid post_id FK
        text storage_path UK
        text original_name
        text mime_type
        integer size_bytes
        char sha256
        timestamptz created_at
    }
```

---

## 3. Implemented Migrations

| Migration File                                          | Phase   | Status   | Summary                                                                                                                                                                    |
| :------------------------------------------------------ | :------ | :------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/db/migrations/0000_enable_pgvector.sql`            | Phase 1 | Verified | Enables `pgvector` (`CREATE EXTENSION IF NOT EXISTS vector;`)                                                                                                              |
| `src/db/migrations/0001_create_auth_tables.sql`         | Phase 2 | Verified | Creates `app_user`, `auth_session`, `auth_account`, `auth_verification`, FKs, `CHECK` constraints, and indexes                                                             |
| `src/db/migrations/0002_create_community_tables.sql`    | Phase 3 | Verified | Creates `community`, `community_membership`, FKs, `CHECK` constraints, partial unique index `uq_community_code`, and lookup indexes                                        |
| `src/db/migrations/0003_create_qa_tables.sql`           | Phase 4 | Verified | Creates unified `post` and `answer_vote` tables, composite self-FK `fk_post_parent_community`, `CHECK` constraints, `ix_post_feed`, `uq_post_one_accepted`, and FK indexes |
| `src/db/migrations/0004_create_answer_vote_trigger.sql` | Phase 4 | Verified | Adds `fn_guard_answer_vote()` and `trg_answer_vote_guard` enforcing published-answer-only and no self-voting at the DB level                                               |
| `src/db/migrations/0005_add_search_and_jobs.sql`        | Phase 5 | Verified | Adds `job` table + `ix_job_due`, `app_user` AI quota columns, and `post` `embedding vector(768)`, `embedding_model`, generated `search_text tsvector`, HNSW & GIN indexes  |
| `src/db/migrations/0006_create_stored_file_table.sql`   | Phase 6 | Verified | Creates `stored_file` table with `uq_stored_file_storage_path`, 7-format `mime_type` / `<= 25 MB` / 64-hex `sha256` `CHECK` constraints, `RESTRICT` FKs, and FK indexes    |

---

## 4. Implemented Entities & Constraints

### 4.1 Authentication & Identity (`src/db/schema/auth.ts` — Phase 2, Verified)

Better Auth uses the Drizzle PostgreSQL adapter mapped to `app_user`, `auth_session`, `auth_account`, and `auth_verification` (replacing the SDS custom `user_session` and `auth_token` tables).

#### `app_user`

Stores user accounts, platform role, account status, and login lockout state.

| Column               | Type          | Constraints / Default                                                                               |
| :------------------- | :------------ | :-------------------------------------------------------------------------------------------------- |
| `id`                 | `uuid`        | `PRIMARY KEY DEFAULT gen_random_uuid()`                                                             |
| `name`               | `text`        | `NOT NULL`                                                                                          |
| `email`              | `text`        | `NOT NULL`, `UNIQUE` (`app_user_email_unique`)                                                      |
| `email_verified`     | `boolean`     | `NOT NULL DEFAULT false`                                                                            |
| `image`              | `text`        | Nullable                                                                                            |
| `role`               | `text`        | `NOT NULL DEFAULT 'student'`; `CHECK` (`ck_app_user_role`): `'student' \| 'peer_mentor' \| 'admin'` |
| `status`             | `text`        | `NOT NULL DEFAULT 'active'`; `CHECK` (`ck_app_user_status`): `'active' \| 'suspended'`              |
| `suspension_reason`  | `text`        | Nullable                                                                                            |
| `failed_login_count` | `smallint`    | `NOT NULL DEFAULT 0`; `CHECK` (`ck_app_user_failed_login_count`): `>= 0`                            |
| `locked_until`       | `timestamptz` | Nullable                                                                                            |
| `created_at`         | `timestamptz` | `NOT NULL DEFAULT now()`                                                                            |
| `updated_at`         | `timestamptz` | `NOT NULL DEFAULT now()`                                                                            |

#### `auth_session`

PostgreSQL-backed Better Auth sessions enforcing the 30-minute inactivity timeout and immediate revocation on logout or suspension.

- **Columns:** `id` (`uuid` PK), `user_id` (`uuid` NOT NULL, FK -> `app_user.id` `ON DELETE CASCADE`), `token` (`text` NOT NULL `UNIQUE` `auth_session_token_unique`), `expires_at` (`timestamptz` NOT NULL), `ip_address` (`text`), `user_agent` (`text`), `created_at`, `updated_at`.
- **Indexes:** `ix_auth_session_user_id` (`user_id`), `ix_auth_session_expires_at` (`expires_at`).

#### `auth_account`

Better Auth credential/provider linkage (stores hashed password for email/password accounts).

- **Columns:** `id` (`uuid` PK), `account_id` (`text` NOT NULL), `provider_id` (`text` NOT NULL), `user_id` (`uuid` NOT NULL, FK -> `app_user.id` `ON DELETE CASCADE`), `access_token`, `refresh_token`, `id_token`, `access_token_expires_at`, `refresh_token_expires_at`, `scope`, `password`, `created_at`, `updated_at`.
- **Index:** `ix_auth_account_user_id` (`user_id`).

#### `auth_verification`

Required by Better Auth's adapter schema for verification/reset tokens (currently unused in MVP since email verification and password reset emails are excluded).

- **Columns:** `id` (`uuid` PK), `identifier` (`text` NOT NULL), `value` (`text` NOT NULL), `expires_at` (`timestamptz` NOT NULL), `created_at`, `updated_at`.
- **Index:** `ix_auth_verification_identifier` (`identifier`).

---

### 4.2 Course Communities (`src/db/schema/community.ts` — Phase 3, Verified)

#### `community`

Stores university course communities managed by Administrators.

| Column        | Type          | Constraints / Default                                                                  |
| :------------ | :------------ | :------------------------------------------------------------------------------------- |
| `id`          | `uuid`        | `PRIMARY KEY DEFAULT gen_random_uuid()`                                                |
| `code`        | `text`        | `NOT NULL`; `CHECK` (`ck_community_code_nonempty`): `length(trim(code)) > 0`           |
| `name`        | `text`        | `NOT NULL`; `CHECK` (`ck_community_name_nonempty`): `length(trim(name)) > 0`           |
| `description` | `text`        | Nullable                                                                               |
| `status`      | `text`        | `NOT NULL DEFAULT 'active'`; `CHECK` (`ck_community_status`): `'active' \| 'archived'` |
| `created_at`  | `timestamptz` | `NOT NULL DEFAULT now()`                                                               |
| `updated_at`  | `timestamptz` | `NOT NULL DEFAULT now()`                                                               |

- **Indexes:**
  - `uq_community_code` — **partial unique index** on `lower(code) WHERE status IN ('active', 'archived')` (prevents case-insensitive duplicate course codes while remaining compatible with future post-MVP `requested`/`rejected` statuses).
  - `ix_community_status_name` — btree index on `(status, name)` for filtered listings.

#### `community_membership`

Associative table linking users to joined course communities.

- **Columns:** `user_id` (`uuid` NOT NULL, FK -> `app_user.id` `ON DELETE RESTRICT`), `community_id` (`uuid` NOT NULL, FK -> `community.id` `ON DELETE RESTRICT`), `joined_at` (`timestamptz` NOT NULL `DEFAULT now()`).
- **Primary Key:** Composite PK `pk_community_membership (user_id, community_id)` prevents duplicate memberships.
- **Index:** `ix_community_membership_community_id` (`community_id`) accelerates member-count aggregations.
- **Referential Integrity:** `ON DELETE RESTRICT` prevents hard-deleting users or communities that still have membership records. Leaving a community deletes only the membership row while retaining the user's posts.

---

### 4.3 Academic Q&A (`src/db/schema/post.ts` — Phase 4, Verified)

#### `post`

Unified table for course community questions, answers, comments, and (Phase 6) resource metadata.

- **Columns:** `id` (`uuid` PK), `post_type` (`text`: `'question' | 'answer' | 'comment' | 'resource'`), `community_id` (`uuid` FK -> `community.id` `RESTRICT`), `author_id` (`uuid` FK -> `app_user.id` `RESTRICT`), `parent_id` (`uuid?`), `title` (`text?` 5–200 chars), `body` (`text?` <= 20,000 chars), `status` (`text` default `'published'`: `'awaiting_file' | 'published' | 'removed'`), `thread_state` (`text?`: `'open' | 'closed' | 'locked'`), `accepted_at` (`timestamptz?`), `created_at` (`timestamptz`), `edited_at` (`timestamptz?`).
- **Constraints:**
  - `uq_post_id_community_id` (`UNIQUE (id, community_id)`) + composite self-FK `fk_post_parent_community (parent_id, community_id) REFERENCES post(id, community_id) ON DELETE RESTRICT` (guarantees replies belong to the same community as their parent).
  - `CHECK` constraints: `ck_post_type`, `ck_post_status`, `ck_post_not_self_parent`, `ck_post_parent_by_type`, `ck_post_title_by_type`, `ck_post_body_by_type`, `ck_post_thread_state`, `ck_post_accepted_answer_only`.
- **Indexes:**
  - `ix_post_feed` — partial btree on `(community_id, post_type, created_at DESC) WHERE status = 'published'`.
  - `uq_post_one_accepted` — partial unique index on `(parent_id) WHERE post_type = 'answer' AND accepted_at IS NOT NULL AND status = 'published'`.
  - `ix_post_parent_id` — partial btree on `(parent_id, post_type, created_at ASC) WHERE parent_id IS NOT NULL`.
  - `ix_post_author_id` — btree on `(author_id)`.

#### `answer_vote`

Associative table storing at most one upvote (`1`) or downvote (`-1`) per member per answer.

- **Columns:** `post_id` (`uuid` FK -> `post.id` `RESTRICT`), `user_id` (`uuid` FK -> `app_user.id` `RESTRICT`), `value` (`smallint`, `CHECK` `ck_answer_vote_value`: `IN (-1, 1)`), `created_at` (`timestamptz`).
- **Primary Key & Index:** Composite PK `pk_answer_vote (post_id, user_id)` and FK index `ix_answer_vote_user_id (user_id)`.
- **Trigger (`0004_create_answer_vote_trigger.sql`):** `trg_answer_vote_guard` (`BEFORE INSERT OR UPDATE`) invokes `fn_guard_answer_vote()`, rejecting votes on non-answer/unpublished posts (`ck_answer_vote_target_answer`) and self-votes (`ck_answer_vote_no_self_vote`) with SQLSTATE `23514`.

---

### 4.4 Search & Background Jobs (`src/db/schema/job.ts`, `post.ts`, `auth.ts` — Phase 5, Verified)

#### `app_user` AI Quota Columns

- `ai_request_count` (`smallint NOT NULL DEFAULT 0`, `CHECK` `ck_app_user_ai_request_count`: `>= 0`) and `ai_count_date` (`date`, nullable UTC date) enforce the **50 AI requests/day** per-user limit (`BR-10`, `FR-040`).

#### `post` Vector & Full-Text Search Extensions

- **Columns:** `embedding` (`vector(768)`), `embedding_model` (`text`), and stored generated `search_text` (`tsvector`: `setweight(to_tsvector('english', coalesce(title, '')), 'A') || setweight(to_tsvector('english', coalesce(body, '')), 'B')`).
- **Indexes (scoped to `WHERE status = 'published' AND post_type <> 'comment'`, `FR-039`):**
  - `ix_post_embedding_hnsw` — HNSW on `embedding vector_cosine_ops` with `(m = 16, ef_construction = 64)`.
  - `ix_post_search_gin` — GIN on `search_text` for English full-text keyword fallback (`FR-040`).

#### `job`

In-database background job queue processed with `FOR UPDATE SKIP LOCKED` (`NFR-7`).

- **Columns:** `id` (`bigint` PK `GENERATED ALWAYS AS IDENTITY`), `job_type` (`text`: `'embed_content' | 'screen_content' | 'tag_content' | 'send_email' | 'expire_requests'`), `payload` (`jsonb`), `status` (`text` default `'pending'`: `'pending' | 'running' | 'completed' | 'failed'`), `attempts` (`smallint` default `0`, `>= 0`), `max_attempts` (`smallint` default `5`, `>= 1`), `run_after` (`timestamptz` default `now()`), `started_at` (`timestamptz?`), `last_error` (`text?`), `created_at` (`timestamptz`), `completed_at` (`timestamptz?`).
- **Index:** `ix_job_due` — partial btree on `(run_after ASC, id ASC) WHERE status = 'pending'`.

### 4.5 Academic Resources (`src/db/schema/stored-file.ts` — Phase 6, Verified)

#### `stored_file`

Stores metadata and SHA-256 checksums for academic resource files stored in private Supabase Storage (`FR-044`, `NFR-18`).

- **Columns:** `id` (`uuid` PK), `owner_id` (`uuid` NOT NULL, FK -> `app_user.id` `RESTRICT`), `post_id` (`uuid` nullable, FK -> `post.id` `RESTRICT`), `storage_path` (`text` NOT NULL `UNIQUE` `uq_stored_file_storage_path`), `original_name` (`text` NOT NULL), `mime_type` (`text` NOT NULL), `size_bytes` (`integer` NOT NULL), `sha256` (`char(64)` NOT NULL), `created_at` (`timestamptz` NOT NULL `DEFAULT now()`).
- **`CHECK` Constraints:**
  - `ck_stored_file_storage_path_nonempty`: `length(trim(storage_path)) > 0`.
  - `ck_stored_file_original_name_nonempty`: `length(trim(original_name)) > 0 AND length(original_name) <= 255`.
  - `ck_stored_file_mime_type`: allows only `application/pdf`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document`, `application/vnd.openxmlformats-officedocument.presentationml.presentation`, `text/plain`, `image/png`, `image/jpeg`, and `video/mp4`.
  - `ck_stored_file_size_bytes`: `size_bytes > 0 AND size_bytes <= 26214400` (25 MB).
  - `ck_stored_file_sha256`: `sha256 ~ '^[0-9a-f]{64}$'`.
- **Indexes:**
  - `ix_stored_file_owner_id` — btree on `(owner_id)`.
  - `ix_stored_file_post_id` — partial btree on `(post_id) WHERE post_id IS NOT NULL`.

---

## 5. Planned Schema (Post-MVP)

All MVP schema tables (Phases 1–6) are implemented and verified.

### Post-MVP (`docs/SDS.pdf` Table 5.3)

The full SDS design defines 32 tables in 3NF (with three deliberate denormalizations documented in SDS Table 5.2). Deferred post-MVP tables cover user profiles (`profile`), tags (`content_tag`), study groups & sessions (`study_group`, `group_member`, `group_task`, `study_session`, `session_participant`), mentorship (`mentor_expertise`, `mentor_availability`, `mentorship_request`, `mentor_rating`, `mentor_verification`), messaging & notifications (`conversation`, `message`, `conversation_read`, `notification`, `notification_preference`), reputation (`point_rule`, `point_transaction`, `reputation_threshold`), and moderation/safety (`moderation_item`, `report`, `user_block`, `audit_log`).
