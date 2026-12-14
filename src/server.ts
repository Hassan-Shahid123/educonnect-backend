import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { closeDb } from './db/index.js';
import { startJobRunner } from './jobs/job.runner.js';
import { searchJobHandlers } from './modules/search/embedding.service.js';
import { createApp } from './app.js';

const app = createApp();
const jobRunner = startJobRunner(searchJobHandlers);

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'EduConnect backend listening');
});

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down server');

  server.close(async (err) => {
    if (err) {
      logger.error({ err }, 'Error closing HTTP server');
    }
    try {
      await jobRunner.stop();
    } catch (jobErr) {
      logger.error({ err: jobErr }, 'Error stopping background job runner');
    }
    try {
      await closeDb();
    } catch (dbErr) {
      logger.error({ err: dbErr }, 'Error closing database pool');
    } finally {
      process.exit(err ? 1 : 0);
    }
  });
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
