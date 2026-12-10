import { eq } from 'drizzle-orm';
import { MESSAGES } from '../../constants/messages.js';
import { db, type DbOrTx } from '../../db/index.js';
import { appUser, authSession, type AccountStatus, type UserRole } from '../../db/schema/auth.js';
import { notFound } from '../../utils/app-error.js';

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status: AccountStatus;
  suspensionReason: string | null;
}

/** Formats the plain-language suspension message shown when a suspended user is blocked. */
export function getSuspensionMessage(reason?: string | null): string {
  const trimmed = reason?.trim();
  return trimmed ? `Your account has been suspended: ${trimmed}` : MESSAGES.ACCOUNT_SUSPENDED;
}

/** Immediately revokes all active database sessions for the specified user. */
export async function revokeUserSessions(userId: string, executor: DbOrTx = db): Promise<void> {
  await executor.delete(authSession).where(eq(authSession.userId, userId));
}

async function applyAccountStatus(
  tx: DbOrTx,
  userId: string,
  status: AccountStatus,
  reason?: string | null,
): Promise<PublicUser> {
  const suspensionReason = status === 'suspended' ? reason?.trim() || null : null;

  const rows = await tx
    .update(appUser)
    .set({ status, suspensionReason })
    .where(eq(appUser.id, userId))
    .returning({
      id: appUser.id,
      name: appUser.name,
      email: appUser.email,
      role: appUser.role,
      status: appUser.status,
      suspensionReason: appUser.suspensionReason,
    });

  const updated = rows[0];
  if (!updated) {
    throw notFound('User not found.');
  }

  if (status === 'suspended') {
    await revokeUserSessions(userId, tx);
  }

  return updated;
}

/**
 * Updates an account's status (`active` | `suspended`).
 * When suspending, atomically revokes all active sessions in the same transaction.
 */
export async function setAccountStatus(
  userId: string,
  status: AccountStatus,
  reason?: string | null,
  executor: DbOrTx = db,
): Promise<PublicUser> {
  if (executor === db) {
    return db.transaction((tx) => applyAccountStatus(tx, userId, status, reason));
  }
  return applyAccountStatus(executor, userId, status, reason);
}

/** Updates a user's platform role (`student` | `peer_mentor` | `admin`). */
export async function changeUserRole(
  userId: string,
  role: UserRole,
  executor: DbOrTx = db,
): Promise<PublicUser> {
  const rows = await executor
    .update(appUser)
    .set({ role })
    .where(eq(appUser.id, userId))
    .returning({
      id: appUser.id,
      name: appUser.name,
      email: appUser.email,
      role: appUser.role,
      status: appUser.status,
      suspensionReason: appUser.suspensionReason,
    });

  const updated = rows[0];
  if (!updated) {
    throw notFound('User not found.');
  }

  return updated;
}
