# EduConnect Backend Setup Guide

This guide covers prerequisites, environment configuration, database setup/migrations, and CLI commands for developing and testing `educonnect-backend`.

> **Repository Scope:** This repository contains only the backend REST API. The Next.js frontend lives in a separate repository (`<frontend-repository-url>` — TBD) and is not started from here.

---

## 1. Prerequisites

- **Node.js:** `>= 22.0.0` (enforced in `package.json` `engines`) and **npm**
- **PostgreSQL 15+** with the **`pgvector`** extension installed locally
  - _Note:_ This repository does not include a `Dockerfile` or `docker-compose.yml`; provision local PostgreSQL + `pgvector` via your OS package manager or your own container setup.
- **Supabase Project (Optional for Local Dev, Required for Live Storage / Production):** A private Supabase Storage bucket (default name `educonnect-resources`, `public = false`, 25 MB limit) for `src/integrations/storage.ts`.

---

## 2. Initial Setup

```bash
git clone <repository-url>
cd educonnect-backend
npm install
cp .env.example .env
```

Update `.env` with your local PostgreSQL connection string and any external service credentials you need.

---

## 3. Environment Variables

### Application Runtime Variables (`src/config/env.ts`, `.env.example`)

Validated at startup via `parseEnv()` in `src/config/env.ts`. In `development` and `test`, only `DATABASE_URL` is strictly required (though `BETTER_AUTH_SECRET` is needed for Better Auth sessions). In `production`, the keys marked **Prod Required** below cause startup to fail if missing.

| Variable                    | Requirement         | Default                 | Purpose / Validation                                                                         |
| :-------------------------- | :------------------ | :---------------------- | :------------------------------------------------------------------------------------------- |
| `NODE_ENV`                  | Optional            | `development`           | `development \| test \| production`                                                          |
| `PORT`                      | Optional            | `4000`                  | Integer `1–65535`                                                                            |
| `DATABASE_URL`              | **Always Required** | —                       | PostgreSQL connection URL (e.g., `postgresql://postgres:postgres@localhost:5432/educonnect`) |
| `CORS_ORIGIN`               | Optional            | `http://localhost:3000` | Allowed frontend origin (with `credentials: true`) and Better Auth `trustedOrigins`          |
| `LOG_LEVEL`                 | Optional            | `info`                  | `fatal \| error \| warn \| info \| debug \| trace \| silent` (forced `silent` in `test`)     |
| `BETTER_AUTH_SECRET`        | **Prod Required**   | —                       | Min 32 characters; signs Better Auth sessions                                                |
| `BETTER_AUTH_URL`           | Optional            | `http://localhost:4000` | Valid URL; Better Auth base URL                                                              |
| `SUPABASE_URL`              | **Prod Required**   | —                       | Valid URL; Supabase project URL for Storage adapter                                          |
| `SUPABASE_SERVICE_ROLE_KEY` | **Prod Required**   | —                       | Server-side Supabase key for private bucket access                                           |
| `SUPABASE_STORAGE_BUCKET`   | Optional            | `educonnect-resources`  | Private Supabase Storage bucket name                                                         |
| `GEMINI_API_KEY`            | **Prod Required**   | —                       | Google Gemini API key for 768-dim semantic embeddings (`src/integrations/gemini.ts`)         |
| `GEMINI_EMBEDDING_MODEL`    | Optional            | `gemini-embedding-001`  | Gemini embedding model name used with `outputDimensionality: 768`                            |
| `RESEND_API_KEY`            | Optional            | —                       | Optional even in production (Resend email sending is deferred to post-MVP)                   |

### Seed & Test Variables (`.env.example`)

| Variable            | Used In          | Default (if unset)                                                                                                                   | Purpose                                                                                                   |
| :------------------ | :--------------- | :----------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------- |
| `ADMIN_EMAIL`       | `src/db/seed.ts` | `admin@educonnect.edu`                                                                                                               | Email for the idempotently seeded local dev/test Admin account                                            |
| `ADMIN_PASSWORD`    | `src/db/seed.ts` | `Admin1234!`                                                                                                                         | Password for the seeded local dev/test Admin account (min 8 chars)                                        |
| `ADMIN_NAME`        | `src/db/seed.ts` | `EduConnect Admin`                                                                                                                   | Display name for the seeded local dev/test Admin account                                                  |
| `TEST_DATABASE_URL` | `tests/setup.ts` | Derived from `DATABASE_URL` with path `/educonnect_test` (fallback: `postgresql://postgres:postgres@localhost:5432/educonnect_test`) | Dedicated PostgreSQL database used by integration tests (`TRUNCATE TABLE ... CASCADE` runs between tests) |

> **Security Note (Production Admin Seeding):** `ADMIN_EMAIL` / `ADMIN_PASSWORD` defaults and `.env.example` placeholders are strictly for local development and automated tests. Production Administrator accounts must be provisioned securely (for example, via production secret management or a controlled one-time bootstrap with strong, unique credentials) and never with default credentials.

---

## 4. Database Setup, Migrations & Seeding

1. **Create Local Databases:** Ensure both your development database (e.g., `educonnect`) and test database (`educonnect_test`) exist in PostgreSQL and that the `pgvector` extension package is installed on the PostgreSQL server.
2. **Apply Migrations to Development DB:**
   ```bash
   npm run db:migrate
   ```
   Applies `src/db/migrations/` (including `0000_enable_pgvector.sql`, `0001_create_auth_tables.sql`, and `0002_create_community_tables.sql`).
3. **Apply Migrations to Test DB (Before Running Integration Tests):**
   ```bash
   DATABASE_URL=postgresql://postgres:postgres@localhost:5432/educonnect_test npm run db:migrate
   ```
4. **Seed the Initial Local Dev/Test Administrator Account (Idempotent):**
   ```bash
   npm run db:seed
   ```
   Creates the Admin user via Better Auth's sign-up flow and promotes it to `role = 'admin'`, or ensures existing admin status/unlock if already present (`src/db/seed.ts`). Do not rely on default credentials in production.
5. **Generate New Migrations (After Editing `src/db/schema/`):**
   ```bash
   npm run db:generate
   ```

---

## 5. Available Commands (`package.json`)

| Command                 | Action                                                                            |
| :---------------------- | :-------------------------------------------------------------------------------- |
| `npm run dev`           | Start development server with hot reload (`tsx watch src/server.ts`)              |
| `npm run build`         | Compile production TypeScript build to `dist/` (`tsc -p tsconfig.build.json`)     |
| `npm run start`         | Run compiled production server (`node dist/server.js`)                            |
| `npm run typecheck`     | Run TypeScript type check without emitting (`tsc --noEmit`)                       |
| `npm run lint`          | Run ESLint across the repository (`eslint .`)                                     |
| `npm run lint:fix`      | Run ESLint with auto-fix                                                          |
| `npm run format`        | Format repository files with `oxfmt`                                              |
| `npm run format:check`  | Verify formatting without modifying files (`oxfmt --check`)                       |
| `npm run test`          | Run Vitest unit & integration test suite once (`vitest run`)                      |
| `npm run test:watch`    | Run Vitest in watch mode                                                          |
| `npm run test:coverage` | Run Vitest with V8 coverage (enforces >= 70% lines/functions/branches/statements) |
| `npm run db:generate`   | Generate Drizzle SQL migrations from `src/db/schema/index.ts`                     |
| `npm run db:migrate`    | Apply pending Drizzle migrations to `DATABASE_URL`                                |
| `npm run db:reset`      | Safely clear all application tables (`src/db/reset.ts`, blocked in production)    |
| `npm run db:seed`       | Run idempotent Admin seed script (`src/db/seed.ts`)                               |
| `npm run db:seed:demo`  | Idempotently seed full realistic demo dataset (`src/db/seed-demo.ts`)             |
| `npm run db:demo:fresh` | Reset database and seed fresh demo data (`db:reset` + `db:seed:demo`)             |
| `npm run db:studio`     | Launch Drizzle Studio to inspect database tables                                  |
| `npm run check`         | Full verification gate: `typecheck` + `lint` + `format:check` + `test`            |

---

## 6. Verifying the Local Setup

Start the server and verify PostgreSQL + `pgvector` connectivity:

```bash
npm run dev
curl http://localhost:4000/api/v1/health
```

Expected response (`200 OK`):

```json
{
  "success": true,
  "data": {
    "status": "ok",
    "database": "connected",
    "pgvector": true,
    "timestamp": "...",
    "uptime": 1
  }
}
```

Run the full quality gate before committing changes:

```bash
npm run check
npm run test:coverage
```

---

## 7. Production Deployment (Pending)

Production deployment is **pending** and will be finalized during the deployment phase. Target managed services are **Render** (backend API), **Vercel** (external Next.js frontend), and **Supabase** (PostgreSQL + `pgvector` and private Storage).

### Pending Configuration Placeholders

| Setting                                      | Placeholder / Status                            | Notes                                                                                 |
| :------------------------------------------- | :---------------------------------------------- | :------------------------------------------------------------------------------------ |
| Backend Public URL (`BETTER_AUTH_URL`)       | `https://<render-service>.onrender.com` _(TBD)_ | Set to the live Render service URL                                                    |
| Frontend Origin (`CORS_ORIGIN`)              | `https://<vercel-app>.vercel.app` _(TBD)_       | Set to the live Vercel frontend origin (`credentials: true`)                          |
| Cross-Site Session Cookies (Vercel ↔ Render) | `SameSite`, `Secure`, cookie domain _(Pending)_ | Finalize Better Auth cookie attributes once production domains are assigned           |
| Production Database (`DATABASE_URL`)         | Supabase PostgreSQL connection string _(TBD)_   | Switch from local PostgreSQL via `DATABASE_URL` and run `npm run db:migrate`          |
| Production Admin Provisioning                | Out-of-band / secret-managed _(Pending)_        | Provision securely with strong, unique credentials; never use default dev credentials |
