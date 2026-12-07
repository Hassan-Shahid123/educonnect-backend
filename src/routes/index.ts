import { Router } from 'express';
import { healthRouter } from './health.routes.js';

export const apiRouter = Router();

apiRouter.use('/health', healthRouter);

// Feature module routers (SS-1 to SS-9) will be mounted here incrementally.
