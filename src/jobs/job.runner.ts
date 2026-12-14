import { logger } from '../config/logger.js';
import { JOB_POLL_INTERVAL_MS, JOB_STALE_LOCK_MINUTES } from '../constants/limits.js';
import type { JobType } from '../db/schema/job.js';
import {
  claimNextDueJob,
  markJobCompleted,
  markJobFailedOrRetry,
  reclaimStaleRunningJobs,
  type JobRecord,
} from './job.repository.js';

export type JobHandler = (payload: Record<string, unknown>, job: JobRecord) => Promise<void>;
export type JobHandlerMap = Partial<Record<JobType, JobHandler>>;

export interface JobRunnerOptions {
  pollIntervalMs?: number;
  staleLockMinutes?: number;
  maxJobsPerTick?: number;
}

export interface JobRunnerHandle {
  stop: () => Promise<void>;
}

const DEFAULT_MAX_JOBS_PER_TICK = 20;

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message;
  }
  return String(err);
}

/**
 * Claims and executes the next due job from the PostgreSQL queue.
 * Returns `true` if a job was claimed and processed, or `false` if no due jobs exist.
 */
export async function processNextJob(handlers: JobHandlerMap): Promise<boolean> {
  const claimed = await claimNextDueJob();
  if (!claimed) {
    return false;
  }

  const handler = handlers[claimed.jobType];
  if (!handler) {
    const message = `No job handler registered for job type '${claimed.jobType}'.`;
    await markJobFailedOrRetry(claimed.id, claimed.maxAttempts, claimed.maxAttempts, message);
    logger.error({ jobId: claimed.id, jobType: claimed.jobType }, message);
    return true;
  }

  try {
    await handler(claimed.payload, claimed);
    await markJobCompleted(claimed.id);
    logger.debug({ jobId: claimed.id, jobType: claimed.jobType }, 'Background job completed');
  } catch (err) {
    const message = formatErrorMessage(err);
    const outcome = await markJobFailedOrRetry(
      claimed.id,
      claimed.attempts,
      claimed.maxAttempts,
      message,
    );
    logger.warn(
      {
        jobId: claimed.id,
        jobType: claimed.jobType,
        attempts: claimed.attempts,
        maxAttempts: claimed.maxAttempts,
        outcome,
        err,
      },
      outcome === 'retried'
        ? 'Background job failed; scheduled for retry'
        : 'Background job permanently failed',
    );
  }

  return true;
}

/**
 * Synchronously drains due pending jobs up to `maxJobs` iterations.
 * Useful in tests and one-off maintenance scripts for deterministic queue processing.
 */
export async function drainPendingJobs(handlers: JobHandlerMap, maxJobs = 100): Promise<number> {
  let processed = 0;
  while (processed < maxJobs) {
    const didWork = await processNextJob(handlers);
    if (!didWork) {
      break;
    }
    processed += 1;
  }
  return processed;
}

/**
 * Starts the in-process non-overlapping background job polling worker.
 * Call `handle.stop()` during server shutdown before closing the database pool.
 */
export function startJobRunner(
  handlers: JobHandlerMap,
  options: JobRunnerOptions = {},
): JobRunnerHandle {
  const pollIntervalMs = options.pollIntervalMs ?? JOB_POLL_INTERVAL_MS;
  const staleLockMinutes = options.staleLockMinutes ?? JOB_STALE_LOCK_MINUTES;
  const maxJobsPerTick = options.maxJobsPerTick ?? DEFAULT_MAX_JOBS_PER_TICK;

  let stopped = false;
  let reclaimedOnStartup = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<void> | null = null;

  const scheduleNextTick = (): void => {
    if (stopped) {
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      inFlight = runTick().finally(() => {
        inFlight = null;
        scheduleNextTick();
      });
    }, pollIntervalMs);
    timer.unref();
  };

  const runTick = async (): Promise<void> => {
    try {
      if (!reclaimedOnStartup) {
        reclaimedOnStartup = true;
        const reclaimed = await reclaimStaleRunningJobs(staleLockMinutes);
        if (reclaimed > 0) {
          logger.warn({ reclaimed }, 'Reclaimed stale running background jobs on startup');
        }
      }

      let processed = 0;
      while (!stopped && processed < maxJobsPerTick) {
        const didWork = await processNextJob(handlers);
        if (!didWork) {
          break;
        }
        processed += 1;
      }
    } catch (err) {
      logger.error({ err }, 'Background job runner tick failed');
    }
  };

  scheduleNextTick();

  return {
    stop: async () => {
      stopped = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (inFlight !== null) {
        await inFlight;
      }
    },
  };
}
