import { Router } from 'express';
import { getAuth, requireAuth } from '../../../middleware/auth.middleware.js';
import {
  getCommunityContext,
  requireCommunityMember,
} from '../../../middleware/community-member.middleware.js';
import { validate } from '../../../middleware/validate.middleware.js';
import { sendCreated, sendSuccess } from '../../../utils/api-response.js';
import {
  communityIdParamsSchema,
  type CommunityIdParams,
} from '../../communities/community.schemas.js';
import {
  createQuestionBodySchema,
  listQuestionsQuerySchema,
  type CreateQuestionBody,
  type ListQuestionsQuery,
} from '../qa.schemas.js';
import { createQuestion, listCommunityQuestions } from './questions.service.js';

export const communityQuestionsRouter = Router({ mergeParams: true });

communityQuestionsRouter.use(requireAuth);

communityQuestionsRouter.post(
  '/',
  requireCommunityMember,
  validate({ body: createQuestionBodySchema }),
  async (_req, res) => {
    const { body } = res.locals.validated as { body: CreateQuestionBody };
    const { user } = getAuth(res);
    const community = getCommunityContext(res);

    const created = await createQuestion(community.id, user.id, body);
    sendCreated(res, created);
  },
);

communityQuestionsRouter.get(
  '/',
  validate({ params: communityIdParamsSchema, query: listQuestionsQuerySchema }),
  async (_req, res) => {
    const { params, query } = res.locals.validated as {
      params: CommunityIdParams;
      query: ListQuestionsQuery;
    };
    const { user } = getAuth(res);

    const result = await listCommunityQuestions(params.communityId, user.id, query);
    sendSuccess(res, result.items, 200, result.meta);
  },
);
