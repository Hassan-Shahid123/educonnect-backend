import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { sql } from 'drizzle-orm';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { deleteFiles } from '../integrations/storage.js';
import { closeDb, db } from './index.js';
import { storedFile } from './schema/stored-file.js';

export const RESET_TABLES = [
  'stored_file',
  'job',
  'answer_vote',
  'post',
  'community_membership',
  'community',
  'auth_session',
  'auth_account',
  'auth_verification',
  'app_user',
] as const;

export interface ResetDatabaseOptions {
  cleanupStorage?: boolean;
  allowProduction?: boolean;
}

export interface ResetDatabaseResult {
  clearedTables: readonly string[];
  deletedStorageObjects: number;
  storageCleanupSkipped: boolean;
}

/**
 * Safely clears all EduConnect application tables while preserving schema, indexes,
 * triggers, pgvector extension, and Drizzle migration history.
 * Best-effort removes referenced Supabase Storage objects before truncating.
 */
export async function resetDatabase(
  options: ResetDatabaseOptions = {},
): Promise<ResetDatabaseResult> {
  if (env.NODE_ENV === 'production' && !options.allowProduction) {
    throw new Error('Refusing to reset database in production mode.');
  }

  let deletedStorageObjects = 0;
  let storageCleanupSkipped = false;

  const shouldCleanupStorage =
    options.cleanupStorage !== false &&
    Boolean(env.SUPABASE_URL) &&
    Boolean(env.SUPABASE_SERVICE_ROLE_KEY);

  if (shouldCleanupStorage) {
    const fileRows = await db.select({ storagePath: storedFile.storagePath }).from(storedFile);
    const paths = fileRows.map((row) => row.storagePath);

    if (paths.length > 0) {
      try {
        await deleteFiles(paths);
        deletedStorageObjects = paths.length;
      } catch (err) {
        storageCleanupSkipped = true;
        logger.warn(
          { err, count: paths.length },
          'Skipped Supabase Storage cleanup during database reset (storage unavailable)',
        );
      }
    }
  } else if (options.cleanupStorage !== false) {
    storageCleanupSkipped = true;
  }

  await db.execute(sql`
    TRUNCATE TABLE
      stored_file,
      job,
      answer_vote,
      post,
      community_membership,
      community,
      auth_session,
      auth_account,
      auth_verification,
      app_user
    RESTART IDENTITY CASCADE
  `);

  return {
    clearedTables: RESET_TABLES,
    deletedStorageObjects,
    storageCleanupSkipped,
  };
}

const isMainModule =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  resetDatabase()
    .then((result) => {
      logger.info(
        {
          clearedTables: result.clearedTables.length,
          deletedStorageObjects: result.deletedStorageObjects,
          storageCleanupSkipped: result.storageCleanupSkipped,
        },
        'Database reset completed cleanly',
      );
    })
    .catch((err: unknown) => {
      logger.error({ err }, 'Failed to reset database');
      process.exitCode = 1;
    })
    .finally(async () => {
      await closeDb();
    });
}
