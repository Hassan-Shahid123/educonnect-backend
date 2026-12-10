import { toNodeHandler } from 'better-auth/node';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { MAX_JSON_BODY_SIZE } from './constants/limits.js';
import { errorMiddleware } from './middleware/error.middleware.js';
import { notFoundMiddleware } from './middleware/not-found.middleware.js';
import { auth } from './modules/auth/auth.config.js';
import { apiRouter } from './routes/index.js';

/** Builds and configures the Express application instance. */
export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      credentials: true,
    }),
  );
  app.use(
    pinoHttp({
      logger,
      autoLogging: env.NODE_ENV !== 'test',
    }),
  );

  // Mount Better Auth before express.json() so it can read the raw request body stream.
  app.all('/api/v1/auth/*splat', toNodeHandler(auth));
  app.use(express.json({ limit: MAX_JSON_BODY_SIZE }));

  app.use('/api/v1', apiRouter);

  app.use(notFoundMiddleware);
  app.use(errorMiddleware);

  return app;
}
