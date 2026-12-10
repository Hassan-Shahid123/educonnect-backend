import { Router } from 'express';
import { adminUsersRouter, usersRouter } from '../modules/auth/auth.routes.js';
import { healthRouter } from './health.routes.js';

export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/users', usersRouter);
apiRouter.use('/admin/users', adminUsersRouter);

// Remaining feature module routers (SS-2 to SS-9) will be mounted here incrementally.
