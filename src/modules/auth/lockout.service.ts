import { and, eq, gt, isNotNull, or, sql } from 'drizzle-orm';
import { LOGIN_LOCKOUT_MINUTES, MAX_FAILED_LOGIN_ATTEMPTS } from '../../constants/limits.js';
import { db, type DbOrTx } from '../../db/index.js';
import { appUser, type AccountStatus } from '../../db/schema/auth.js';

export interface LoginGuardState {
  userId: string;
  status: AccountStatus;
  suspensionReason: string | null;
  failedLoginCount: number;
  lockedUntil: Date | null;
  isLocked: boolean;
}

export interface FailedLoginAttemptResult {
  failedLoginCount: number;
  lockedUntil: Date | null;
}

/** Normalizes email addresses for consistent lookups and uniqueness checks. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Loads account status and brute-force lockout state before a login attempt.
 * Automatically resets expired lockouts so a fresh attempt window begins cleanly.
 */
export async function getLoginGuardState(
  email: string,
  now: Date = new Date(),
  executor: DbOrTx = db,
): Promise<LoginGuardState | null> {
  const normalized = normalizeEmail(email);
  const rows = await executor
    .select({
      id: appUser.id,
      status: appUser.status,
      suspensionReason: appUser.suspensionReason,
      failedLoginCount: appUser.failedLoginCount,
      lockedUntil: appUser.lockedUntil,
    })
    .from(appUser)
    .where(eq(appUser.email, normalized))
    .limit(1);

  const user = rows[0];
  if (!user) {
    return null;
  }

  if (user.lockedUntil !== null && user.lockedUntil <= now) {
    await executor
      .update(appUser)
      .set({ failedLoginCount: 0, lockedUntil: null })
      .where(eq(appUser.id, user.id));

    return {
      userId: user.id,
      status: user.status,
      suspensionReason: user.suspensionReason,
      failedLoginCount: 0,
      lockedUntil: null,
      isLocked: false,
    };
  }

  return {
    userId: user.id,
    status: user.status,
    suspensionReason: user.suspensionReason,
    failedLoginCount: user.failedLoginCount,
    lockedUntil: user.lockedUntil,
    isLocked: user.lockedUntil !== null && user.lockedUntil > now,
  };
}

/**
 * Atomically increments consecutive failed login attempts for an account
 * and sets a 15-minute lockout once the 5-attempt threshold is reached.
 */
export async function recordFailedLoginAttempt(
  email: string,
  now: Date = new Date(),
  executor: DbOrTx = db,
): Promise<FailedLoginAttemptResult | null> {
  const normalized = normalizeEmail(email);
  const nowIso = now.toISOString();
  const lockExpiryIso = new Date(now.getTime() + LOGIN_LOCKOUT_MINUTES * 60_000).toISOString();

  const nextCountExpr = sql<number>`(CASE
    WHEN ${appUser.lockedUntil} IS NOT NULL AND ${appUser.lockedUntil} <= ${nowIso}::timestamptz THEN 1
    ELSE ${appUser.failedLoginCount} + 1
  END)::smallint`;

  const lockedUntilExpr = sql<Date | null>`CASE
    WHEN (
      CASE
        WHEN ${appUser.lockedUntil} IS NOT NULL AND ${appUser.lockedUntil} <= ${nowIso}::timestamptz THEN 1
        ELSE ${appUser.failedLoginCount} + 1
      END
    ) >= ${MAX_FAILED_LOGIN_ATTEMPTS} THEN ${lockExpiryIso}::timestamptz
    ELSE NULL
  END`;

  const rows = await executor
    .update(appUser)
    .set({
      failedLoginCount: nextCountExpr,
      lockedUntil: lockedUntilExpr,
    })
    .where(eq(appUser.email, normalized))
    .returning({
      failedLoginCount: appUser.failedLoginCount,
      lockedUntil: appUser.lockedUntil,
    });

  const updated = rows[0];
  if (!updated) {
    return null;
  }

  return {
    failedLoginCount: updated.failedLoginCount,
    lockedUntil: updated.lockedUntil,
  };
}

/** Clears failed login attempts and lockout timestamp after a successful login. */
export async function resetFailedLoginAttempts(
  userId: string,
  executor: DbOrTx = db,
): Promise<void> {
  await executor
    .update(appUser)
    .set({ failedLoginCount: 0, lockedUntil: null })
    .where(
      and(
        eq(appUser.id, userId),
        or(gt(appUser.failedLoginCount, 0), isNotNull(appUser.lockedUntil)),
      ),
    );
}
