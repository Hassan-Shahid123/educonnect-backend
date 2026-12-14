import { Router } from 'express';
import { adminUsersRouter, usersRouter } from '../modules/auth/auth.routes.js';
import {
  adminCommunitiesRouter,
  communitiesRouter,
} from '../modules/communities/community.routes.js';
import { answersRouter } from '../modules/qa/answers/answers.routes.js';
import { commentsRouter } from '../modules/qa/comments/comments.routes.js';
import { communityQuestionsRouter } from '../modules/qa/questions/community-questions.routes.js';
import { questionsRouter } from '../modules/qa/questions/questions.routes.js';
import { searchRouter } from '../modules/search/search.routes.js';
import { healthRouter } from './health.routes.js';

export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/users', usersRouter);
apiRouter.use('/admin/users', adminUsersRouter);
// Mounted before /communities so communitiesRouter's requireAuth middleware does not run twice.
apiRouter.use('/communities/:communityId/questions', communityQuestionsRouter);
apiRouter.use('/communities', communitiesRouter);
apiRouter.use('/admin/communities', adminCommunitiesRouter);
apiRouter.use('/questions', questionsRouter);
apiRouter.use('/answers', answersRouter);
apiRouter.use('/comments', commentsRouter);
apiRouter.use('/search', searchRouter);

// Remaining feature module routers (SS-3 to SS-9) will be mounted here incrementally.
