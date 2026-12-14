import { and, eq, sql } from 'drizzle-orm';
import {
  JOB_DEFAULT_MAX_ATTEMPTS,
  JOB_RETRY_BASE_DELAY_SECONDS,
  JOB_STALE_LOCK_MINUTES,
} from '../constants/limits.js';
import { db, type DbOrTx } from '../db/index.js';
import { job, type JobStatus, type JobType } from '../db/schema/job.js';

const MAX_ERROR_MESSAGE_LENGTH = 1_000;

export interface JobRecord {
  id: number;
  jobType: JobType;
  payload: Record<string, unknown>;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  runAfter: Date;
  startedAt: Date | null;
  lastError: string | null;
  createdAt: Date;
  completedAt: Date | null;
}

export interface EnqueueJobInput {
  jobType: JobType;
  payload: Record<string, unknown>;
  maxAttempts?: number;
  runAfter?: Date;
}

interface RawClaimedJobRow extends Record<string, unknown> {
  id: string | number;
  job_type: JobType;
  payload: Record<string, unknown>;
  status: JobStatus;
  attempts: string | number;
  max_attempts: string | number;
  run_after: string | Date;
  started_at: string | Date | null;
  last_error: string | null;
  created_at: string | Date;
  completed_at: string | Date | null;
}

function toDate(value: string | Date): Date {
  return value instanceof Date ? value : new Date(value);
}

function toNullableDate(value: string | Date | null): Date | null {
  return value === null ? null : toDate(value);
}

function mapRawJobRow(row: RawClaimedJobRow): JobRecord {
  return {
    id: Number(row.id),
    jobType: row.job_type,
    payload: row.payload,
    status: row.status,
    attempts: Number(row.attempts),
    maxAttempts: Number(row.max_attempts),
    runAfter: toDate(row.run_after),
    startedAt: toNullableDate(row.started_at),
    lastError: row.last_error,
    createdAt: toDate(row.created_at),
    completedAt: toNullableDate(row.completed_at),
  };
}

/** Inserts a new pending job into the PostgreSQL `job` queue. */
export async function enqueueJob(
  input: EnqueueJobInput,
  executor: DbOrTx = db,
): Promise<JobRecord> {
  const [inserted] = await executor
    .insert(job)
    .values({
      jobType: input.jobType,
      payload: input.payload,
      maxAttempts: input.maxAttempts ?? JOB_DEFAULT_MAX_ATTEMPTS,
      runAfter: input.runAfter ?? new Date(),
    })
    .returning();

  if (!inserted) {
    throw new Error('Failed to enqueue background job.');
  }

  return inserted;
}

/**
 * Enqueues an `embed_content` job for `postId`, coalescing with an existing pending job
 * for the same post so rapid edits do not create redundant pending queue entries.
 */
export async function enqueueUniquePendingEmbedJob(
  postId: string,
  executor: DbOrTx = db,
): Promise<JobRecord> {
  const [existing] = await executor
    .select()
    .from(job)
    .where(
      and(
        eq(job.jobType, 'embed_content'),
        eq(job.status, 'pending'),
        sql`${job.payload}->>'postId' = ${postId}`,
      ),
    )
    .limit(1);

  if (existing) {
    return existing;
  }

  return enqueueJob(
    {
      jobType: 'embed_content',
      payload: { postId },
    },
    executor,
  );
}

/**
 * Atomically claims the next due pending job using `FOR UPDATE SKIP LOCKED`,
 * incrementing `attempts` and transitioning `status` to `'running'`.
 */
export async function claimNextDueJob(executor: DbOrTx = db): Promise<JobRecord | null> {
  const result = await executor.execute<RawClaimedJobRow>(sql`
    UPDATE job
    SET
      status = 'running',
      attempts = attempts + 1,
      started_at = now()
    WHERE id = (
      SELECT id
      FROM job
      WHERE status = 'pending' AND run_after <= now()
      ORDER BY run_after ASC, id ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING
      id,
      job_type,
      payload,
      status,
      attempts,
      max_attempts,
      run_after,
      started_at,
      last_error,
      created_at,
      completed_at
  `);

  const row = result.rows[0];
  return row ? mapRawJobRow(row) : null;
}

/** Marks a running job as completed. */
export async function markJobCompleted(jobId: number, executor: DbOrTx = db): Promise<void> {
  await executor
    .update(job)
    .set({
      status: 'completed',
      completedAt: new Date(),
      lastError: null,
    })
    .where(eq(job.id, jobId));
}

/**
 * Schedules an exponential-backoff retry when `attempts < maxAttempts`,
 * or marks the job permanently failed once attempts are exhausted.
 */
export async function markJobFailedOrRetry(
  jobId: number,
  attempts: number,
  maxAttempts: number,
  errorMessage: string,
  executor: DbOrTx = db,
): Promise<'retried' | 'failed'> {
  const normalizedError = errorMessage.trim().slice(0, MAX_ERROR_MESSAGE_LENGTH) || 'Unknown error';

  if (attempts < maxAttempts) {
    const delaySeconds = JOB_RETRY_BASE_DELAY_SECONDS * 2 ** Math.max(0, attempts - 1);
    const nextRunAt = new Date(Date.now() + delaySeconds * 1000);

    await executor
      .update(job)
      .set({
        status: 'pending',
        startedAt: null,
        runAfter: nextRunAt,
        lastError: normalizedError,
      })
      .where(eq(job.id, jobId));

    return 'retried';
  }

  await executor
    .update(job)
    .set({
      status: 'failed',
      completedAt: new Date(),
      lastError: normalizedError,
    })
    .where(eq(job.id, jobId));

  return 'failed';
}

/**
 * Reclaims jobs stuck in `'running'` beyond `staleMinutes` (e.g., after an unexpected restart).
 * Jobs with remaining attempts return to `'pending'`; exhausted jobs transition to `'failed'`.
 */
export async function reclaimStaleRunningJobs(
  staleMinutes = JOB_STALE_LOCK_MINUTES,
  executor: DbOrTx = db,
): Promise<number> {
  const result = await executor.execute<{ id: string | number }>(sql`
    UPDATE job
    SET
      status = CASE WHEN attempts < max_attempts THEN 'pending' ELSE 'failed' END,
      started_at = CASE WHEN attempts < max_attempts THEN NULL ELSE started_at END,
      run_after = CASE WHEN attempts < max_attempts THEN now() ELSE run_after END,
      completed_at = CASE WHEN attempts < max_attempts THEN NULL ELSE now() END,
      last_error = COALESCE(last_error, 'Reclaimed stale running job after worker interruption.')
    WHERE status = 'running'
      AND started_at IS NOT NULL
      AND started_at < now() - make_interval(mins => ${staleMinutes})
    RETURNING id
  `);

  return result.rows.length;
}
