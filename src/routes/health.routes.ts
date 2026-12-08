import { Router } from 'express';
import { checkDbHealth } from '../db/index.js';
import { sendSuccess } from '../utils/api-response.js';
import { serviceUnavailable } from '../utils/app-error.js';

export const healthRouter = Router();

healthRouter.get('/', async (_req, res) => {
  let health;
  try {
    health = await checkDbHealth();
  } catch {
    throw serviceUnavailable('Database connection check failed.');
  }

  if (!health.pgvector) {
    throw serviceUnavailable('Required PostgreSQL extension pgvector is not enabled.');
  }

  sendSuccess(res, {
    status: 'ok',
    database: 'connected',
    pgvector: true,
    timestamp: new Date().toISOString(),
    uptime: Math.floor(process.uptime()),
  });
});
