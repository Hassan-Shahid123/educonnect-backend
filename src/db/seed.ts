import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { eq } from 'drizzle-orm';
import { logger } from '../config/logger.js';
import { MIN_PASSWORD_LENGTH } from '../constants/limits.js';
import { closeDb, db } from './index.js';
import { appUser } from './schema/auth.js';
import { auth } from '../modules/auth/auth.config.js';
import { changeUserRole, revokeUserSessions } from '../modules/auth/auth.service.js';
import { normalizeEmail } from '../modules/auth/lockout.service.js';

export interface SeedAdminOptions {
  email?: string;
  password?: string;
  name?: string;
}

export interface SeedAdminResult {
  userId: string;
  email: string;
  created: boolean;
}

/**
 * Idempotently creates or promotes the initial dev/test Administrator account.
 * Uses Better Auth's sign-up flow for password hashing, then promotes to `admin`.
 */
export async function seedAdmin(options: SeedAdminOptions = {}): Promise<SeedAdminResult> {
  const email = normalizeEmail(options.email ?? process.env.ADMIN_EMAIL ?? 'admin@educonnect.edu');
  const password = options.password ?? process.env.ADMIN_PASSWORD ?? 'Admin1234!';
  const name = (options.name ?? process.env.ADMIN_NAME ?? 'EduConnect Admin').trim();

  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`ADMIN_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }

  const existingRows = await db
    .select({ id: appUser.id })
    .from(appUser)
    .where(eq(appUser.email, email))
    .limit(1);

  const existing = existingRows[0];
  if (existing) {
    await db
      .update(appUser)
      .set({
        role: 'admin',
        status: 'active',
        suspensionReason: null,
        failedLoginCount: 0,
        lockedUntil: null,
      })
      .where(eq(appUser.id, existing.id));

    return { userId: existing.id, email, created: false };
  }

  const created = await auth.api.signUpEmail({
    body: {
      name,
      email,
      password,
      role: 'student',
    },
  });

  await changeUserRole(created.user.id, 'admin');
  await revokeUserSessions(created.user.id);

  return { userId: created.user.id, email, created: true };
}

const isMainModule =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  seedAdmin()
    .then((result) => {
      logger.info(
        { userId: result.userId, email: result.email, created: result.created },
        result.created
          ? 'Admin account seeded'
          : 'Admin account already exists; ensured admin role',
      );
    })
    .catch((err: unknown) => {
      logger.error({ err }, 'Failed to seed admin account');
      process.exitCode = 1;
    })
    .finally(async () => {
      await closeDb();
    });
}
