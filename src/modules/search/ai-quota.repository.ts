import { sql } from 'drizzle-orm';
import { DAILY_AI_REQUEST_LIMIT } from '../../constants/limits.js';
import { db, type DbOrTx } from '../../db/index.js';

export interface AiQuotaStatus {
  limit: number;
  used: number;
  remaining: number;
}

export interface AiQuotaReservation extends AiQuotaStatus {
  allowed: boolean;
}

function buildQuotaStatus(used: number, limit: number): AiQuotaStatus {
  const normalizedUsed = Math.max(0, used);
  return {
    limit,
    used: normalizedUsed,
    remaining: Math.max(0, limit - normalizedUsed),
  };
}

/**
 * Atomically reserves one AI-assisted request against the user's daily UTC quota (BR-10, FR-040).
 * Resets the counter automatically when `ai_count_date` is before the current UTC date.
 */
export async function reserveAiQuota(
  userId: string,
  limit = DAILY_AI_REQUEST_LIMIT,
  executor: DbOrTx = db,
): Promise<AiQuotaReservation> {
  const result = await executor.execute<{ ai_request_count: string | number }>(sql`
    UPDATE app_user
    SET
      ai_request_count = CASE
        WHEN ai_count_date = (now() AT TIME ZONE 'UTC')::date THEN ai_request_count + 1
        ELSE 1
      END,
      ai_count_date = (now() AT TIME ZONE 'UTC')::date,
      updated_at = now()
    WHERE id = ${userId}
      AND (
        ai_count_date IS DISTINCT FROM (now() AT TIME ZONE 'UTC')::date
        OR ai_request_count < ${limit}
      )
    RETURNING ai_request_count
  `);

  const row = result.rows[0];
  if (!row) {
    return {
      allowed: false,
      ...buildQuotaStatus(limit, limit),
    };
  }

  return {
    allowed: true,
    ...buildQuotaStatus(Number(row.ai_request_count), limit),
  };
}

/**
 * Refunds one AI request for the current UTC day when the upstream AI provider fails,
 * so service outages do not penalize the user's daily allowance.
 */
export async function refundAiQuota(
  userId: string,
  limit = DAILY_AI_REQUEST_LIMIT,
  executor: DbOrTx = db,
): Promise<AiQuotaStatus> {
  const result = await executor.execute<{ ai_request_count: string | number }>(sql`
    UPDATE app_user
    SET
      ai_request_count = GREATEST(ai_request_count - 1, 0),
      updated_at = now()
    WHERE id = ${userId}
      AND ai_count_date = (now() AT TIME ZONE 'UTC')::date
    RETURNING ai_request_count
  `);

  const row = result.rows[0];
  if (!row) {
    return getAiQuotaStatus(userId, limit, executor);
  }

  return buildQuotaStatus(Number(row.ai_request_count), limit);
}

/** Reads the user's effective AI request usage for the current UTC day. */
export async function getAiQuotaStatus(
  userId: string,
  limit = DAILY_AI_REQUEST_LIMIT,
  executor: DbOrTx = db,
): Promise<AiQuotaStatus> {
  const result = await executor.execute<{ effective_count: string | number }>(sql`
    SELECT
      CASE
        WHEN ai_count_date = (now() AT TIME ZONE 'UTC')::date THEN ai_request_count
        ELSE 0
      END AS effective_count
    FROM app_user
    WHERE id = ${userId}
    LIMIT 1
  `);

  const row = result.rows[0];
  return buildQuotaStatus(row ? Number(row.effective_count) : 0, limit);
}
