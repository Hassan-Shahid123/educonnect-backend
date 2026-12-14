import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { JobRecord } from '../../src/jobs/job.repository.js';

const {
  mockClaimNextDueJob,
  mockMarkJobCompleted,
  mockMarkJobFailedOrRetry,
  mockReclaimStaleRunningJobs,
  mockLoggerDebug,
  mockLoggerWarn,
  mockLoggerError,
} = vi.hoisted(() => ({
  mockClaimNextDueJob: vi.fn(),
  mockMarkJobCompleted: vi.fn(),
  mockMarkJobFailedOrRetry: vi.fn(),
  mockReclaimStaleRunningJobs: vi.fn(),
  mockLoggerDebug: vi.fn(),
  mockLoggerWarn: vi.fn(),
  mockLoggerError: vi.fn(),
}));

vi.mock('../../src/jobs/job.repository.js', () => ({
  claimNextDueJob: mockClaimNextDueJob,
  markJobCompleted: mockMarkJobCompleted,
  markJobFailedOrRetry: mockMarkJobFailedOrRetry,
  reclaimStaleRunningJobs: mockReclaimStaleRunningJobs,
}));

vi.mock('../../src/config/logger.js', () => ({
  logger: {
    debug: mockLoggerDebug,
    warn: mockLoggerWarn,
    error: mockLoggerError,
  },
}));

import { drainPendingJobs, processNextJob, startJobRunner } from '../../src/jobs/job.runner.js';

function makeJob(overrides: Partial<JobRecord> = {}): JobRecord {
  const now = new Date();
  return {
    id: 1,
    jobType: 'embed_content',
    payload: { postId: '11111111-1111-4111-8111-111111111111' },
    status: 'running',
    attempts: 1,
    maxAttempts: 5,
    runAfter: now,
    startedAt: now,
    lastError: null,
    createdAt: now,
    completedAt: null,
    ...overrides,
  };
}

describe('Background job runner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns false when no due job is available', async () => {
    mockClaimNextDueJob.mockResolvedValue(null);

    const processed = await processNextJob({ embed_content: vi.fn() });

    expect(processed).toBe(false);
    expect(mockMarkJobCompleted).not.toHaveBeenCalled();
  });

  it('claims a job, executes its handler, and marks it completed', async () => {
    const jobRecord = makeJob({ id: 42 });
    const handler = vi.fn().mockResolvedValue(undefined);
    mockClaimNextDueJob.mockResolvedValue(jobRecord);

    const processed = await processNextJob({ embed_content: handler });

    expect(processed).toBe(true);
    expect(handler).toHaveBeenCalledWith(jobRecord.payload, jobRecord);
    expect(mockMarkJobCompleted).toHaveBeenCalledWith(42);
    expect(mockMarkJobFailedOrRetry).not.toHaveBeenCalled();
  });

  it('schedules retry or permanent failure when a handler throws', async () => {
    const retryJob = makeJob({ id: 10, attempts: 1, maxAttempts: 5 });
    mockClaimNextDueJob.mockResolvedValueOnce(retryJob);
    mockMarkJobFailedOrRetry.mockResolvedValueOnce('retried');

    await processNextJob({
      embed_content: vi.fn().mockRejectedValue(new Error('Gemini timeout')),
    });

    expect(mockMarkJobFailedOrRetry).toHaveBeenCalledWith(10, 1, 5, 'Gemini timeout');

    const finalJob = makeJob({ id: 11, attempts: 5, maxAttempts: 5 });
    mockClaimNextDueJob.mockResolvedValueOnce(finalJob);
    mockMarkJobFailedOrRetry.mockResolvedValueOnce('failed');

    await processNextJob({
      embed_content: vi.fn().mockRejectedValue('non-error rejection'),
    });

    expect(mockMarkJobFailedOrRetry).toHaveBeenCalledWith(11, 5, 5, 'non-error rejection');
    expect(mockLoggerWarn).toHaveBeenCalledTimes(2);
  });

  it('marks a job permanently failed when no handler is registered for its type', async () => {
    const unknownJob = makeJob({ id: 7, jobType: 'send_email', attempts: 1, maxAttempts: 3 });
    mockClaimNextDueJob.mockResolvedValue(unknownJob);

    const processed = await processNextJob({});

    expect(processed).toBe(true);
    expect(mockMarkJobFailedOrRetry).toHaveBeenCalledWith(
      7,
      3,
      3,
      "No job handler registered for job type 'send_email'.",
    );
    expect(mockLoggerError).toHaveBeenCalledOnce();
  });

  it('drains pending jobs until empty and respects maxJobs cap', async () => {
    const handler = vi.fn().mockResolvedValue(undefined);
    mockClaimNextDueJob
      .mockResolvedValueOnce(makeJob({ id: 1 }))
      .mockResolvedValueOnce(makeJob({ id: 2 }))
      .mockResolvedValueOnce(null);

    const count = await drainPendingJobs({ embed_content: handler });
    expect(count).toBe(2);
    expect(handler).toHaveBeenCalledTimes(2);

    mockClaimNextDueJob.mockResolvedValue(makeJob({ id: 3 }));
    const capped = await drainPendingJobs({ embed_content: handler }, 2);
    expect(capped).toBe(2);
  });

  it('reclaims stale running jobs on first tick and stops cleanly', async () => {
    mockReclaimStaleRunningJobs.mockResolvedValue(2);
    mockClaimNextDueJob.mockResolvedValueOnce(makeJob({ id: 99 })).mockResolvedValue(null);
    const handler = vi.fn().mockResolvedValue(undefined);

    const runner = startJobRunner({ embed_content: handler }, { pollIntervalMs: 10 });

    await new Promise((resolve) => setTimeout(resolve, 35));
    await runner.stop();

    expect(mockReclaimStaleRunningJobs).toHaveBeenCalledOnce();
    expect(handler).toHaveBeenCalledOnce();
    expect(mockLoggerWarn).toHaveBeenCalledOnce();
  });
});
