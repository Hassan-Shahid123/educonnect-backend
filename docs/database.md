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
  - Composite primary keys for associative tables (`community_membership`, planned `answer_vote`).
  - All timestamps stored as UTC `timestamp with time zone` (`timestamptz`).
  - Fixed enumerations enforced via PostgreSQL `CHECK` constraints rather than lookup tables.
  - Status-based retirement / soft-delete instead of hard deletes (`community.status = 'archived'`, planned `post.status = 'removed'`).

---

## 2. ERD Reference

- **Full Target ERDs (32 tables — extracted from [SDS.pdf](./SDS.pdf) Section 5, pp. 28–30):**
  - Figure 5.1 (p. 28): [Overview ERD — All 32 Tables](./erd/erd-overview.png)
  - Figure 5.2 (p. 29): [Identity, Communities, and Content (`SS-1`, `SS-2`, `SS-3`, `SS-6`)](./erd/erd-identity-communities-content.png)
  - Figure 5.3 (p. 29): [Study Groups and Communication (`SS-4`, `SS-7`)](./erd/erd-study-groups-communication.png)
  - Figure 5.4 (p. 30): [Mentorship, Reputation, and Moderation (`SS-5`, `SS-8`, `SS-9`)](./erd/erd-mentorship-reputation-moderation.png)
  - _Note:_ `EduConnect_Schema.sql` referenced in SDS Section 5 is not embedded in `SDS.pdf`. Use [SDS.pdf](./SDS.pdf) (Table 5.3, pp. 31–35) for the full 32-table target specification and `src/db/migrations/` as the authoritative SQL for implemented tables.
- **Implemented Schema ERD (6 tables — Migrations `0000`–`0002`):**

```mermaid
erDiagram
    app_user ||--o{ auth_session : "has sessions (CASCADE)"
    app_user ||--o{ auth_account : "has accounts (CASCADE)"
    app_user ||--o{ community_membership : "joins (RESTRICT)"
    community ||--o{ community_membership : "has members (RESTRICT)"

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
```

---

## 3. Implemented Migrations

| Migration File                                       | Phase   | Status                                          | Summary                                                                                                                             |
| :--------------------------------------------------- | :------ | :---------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------- |
| `src/db/migrations/0000_enable_pgvector.sql`         | Phase 1 | Verified                                        | Enables `pgvector` (`CREATE EXTENSION IF NOT EXISTS vector;`)                                                                       |
| `src/db/migrations/0001_create_auth_tables.sql`      | Phase 2 | Verified                                        | Creates `app_user`, `auth_session`, `auth_account`, `auth_verification`, FKs, `CHECK` constraints, and indexes                      |
| `src/db/migrations/0002_create_community_tables.sql` | Phase 3 | In Progress (`feat/phase-3-course-communities`) | Creates `community`, `community_membership`, FKs, `CHECK` constraints, partial unique index `uq_community_code`, and lookup indexes |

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

### 4.2 Course Communities (`src/db/schema/community.ts` — Phase 3, In Progress)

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

## 5. Planned Schema (Not Yet Implemented)

### MVP Phases 4–6 (`docs/implementation_plan.md`)

| Target Phase              | Table / Change        | Key Planned Columns, Constraints & Indexes                                                                                                                                                                                                                                                                                                                                       |
| :------------------------ | :-------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Phase 4: Academic Q&A** | `post`                | Unified table for `question`, `answer`, `comment`, `resource`; `status` (`awaiting_file`, `published`, `removed` — defaults to `published` in MVP); `thread_state` (`open`, `closed`, `locked`); composite FK `(parent_id, community_id)`; `ix_post_feed` partial index (`status = 'published'`); partial unique index `uq_post_one_accepted` (one accepted answer per question) |
| **Phase 4: Academic Q&A** | `answer_vote`         | Composite PK `(post_id, user_id)`, `value` in `{-1, 1}`, self-vote prevention                                                                                                                                                                                                                                                                                                    |
| **Phase 5: Search & AI**  | `post` extensions     | `embedding vector(768)`, `embedding_model`, generated `search_text tsvector` (weighted `title` + `body`), partial HNSW index `ix_post_embedding_hnsw` (`vector_cosine_ops`) and partial GIN index `ix_post_search_gin` filtered to `WHERE status = 'published' AND post_type <> 'comment'`                                                                                       |
| **Phase 5: Search & AI**  | `job`                 | `bigint identity` PK, `job_type`, `payload` (`jsonb`), `status`, `attempts`, `max_attempts`, `run_after`, `last_error`, timestamps; partial queue index `ix_job_due`                                                                                                                                                                                                             |
| **Phase 5: Search & AI**  | `app_user` extensions | `ai_request_count` (`smallint`), `ai_count_date` (`date`) enforcing the 50 AI requests/day limit (BR-10)                                                                                                                                                                                                                                                                         |
| **Phase 6: Resources**    | `stored_file`         | `id` (`uuid`), `owner_id`, `post_id`, unique `storage_path`, `original_name`, `mime_type` (`CHECK` permitting PDF, DOCX, PPTX, TXT, PNG, JPEG, `video/mp4`), `size_bytes <= 26214400` (25 MB), `sha256` (`char(64)`)                                                                                                                                                             |

### Post-MVP (`docs/SDS.pdf` Table 5.3)

The full SDS design defines 32 tables in 3NF (with three deliberate denormalizations documented in SDS Table 5.2). Deferred post-MVP tables cover user profiles (`profile`), tags (`content_tag`), study groups & sessions (`study_group`, `group_member`, `group_task`, `study_session`, `session_participant`), mentorship (`mentor_expertise`, `mentor_availability`, `mentorship_request`, `mentor_rating`, `mentor_verification`), messaging & notifications (`conversation`, `message`, `conversation_read`, `notification`, `notification_preference`), reputation (`point_rule`, `point_transaction`, `reputation_threshold`), and moderation/safety (`moderation_item`, `report`, `user_block`, `audit_log`).
