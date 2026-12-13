import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import { JOB_DEFAULT_MAX_ATTEMPTS } from '../../constants/limits.js';

export const JOB_TYPES = [
  'embed_content',
  'screen_content',
  'tag_content',
  'send_email',
  'expire_requests',
] as const;
export type JobType = (typeof JOB_TYPES)[number];

export const JOB_STATUSES = ['pending', 'running', 'completed', 'failed'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const job = pgTable(
  'job',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    jobType: text('job_type').$type<JobType>().notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    status: text('status').$type<JobStatus>().notNull().default('pending'),
    attempts: smallint('attempts').notNull().default(0),
    maxAttempts: smallint('max_attempts').notNull().default(JOB_DEFAULT_MAX_ATTEMPTS),
    runAfter: timestamp('run_after', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    check(
      'ck_job_type',
      sql`${table.jobType} IN ('embed_content', 'screen_content', 'tag_content', 'send_email', 'expire_requests')`,
    ),
    check('ck_job_status', sql`${table.status} IN ('pending', 'running', 'completed', 'failed')`),
    check('ck_job_attempts', sql`${table.attempts} >= 0`),
    check('ck_job_max_attempts', sql`${table.maxAttempts} >= 1`),
    index('ix_job_due')
      .on(table.runAfter.asc(), table.id.asc())
      .where(sql`${table.status} = 'pending'`),
  ],
);
