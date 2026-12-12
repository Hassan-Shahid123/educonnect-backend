import { Router } from 'express';
import { adminUsersRouter, usersRouter } from '../modules/auth/auth.routes.js';
import {
  adminCommunitiesRouter,
  communitiesRouter,
} from '../modules/communities/community.routes.js';
import { healthRouter } from './health.routes.js';

export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/users', usersRouter);
apiRouter.use('/admin/users', adminUsersRouter);
apiRouter.use('/communities', communitiesRouter);
apiRouter.use('/admin/communities', adminCommunitiesRouter);

// Remaining feature module routers (SS-2 Q&A, SS-3 to SS-9) will be mounted here incrementally.
