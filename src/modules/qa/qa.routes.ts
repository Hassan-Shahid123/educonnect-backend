import { Router } from 'express';
import { getAuth, requireAuth } from '../../middleware/auth.middleware.js';
import {
  getCommunityContext,
  requireCommunityMember,
} from '../../middleware/community-member.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendCreated, sendNoContent, sendSuccess } from '../../utils/api-response.js';
import {
  communityIdParamsSchema,
  type CommunityIdParams,
} from '../communities/community.schemas.js';
import {
  acceptAnswerBodySchema,
  answerIdParamsSchema,
  castVoteBodySchema,
  commentIdParamsSchema,
  createAnswerBodySchema,
  createCommentBodySchema,
  createQuestionBodySchema,
  listQuestionsQuerySchema,
  questionIdParamsSchema,
  updateAnswerBodySchema,
  updateCommentBodySchema,
  updateQuestionBodySchema,
  updateThreadStateBodySchema,
  type AcceptAnswerBody,
  type AnswerIdParams,
  type CastVoteBody,
  type CommentIdParams,
  type CreateAnswerBody,
  type CreateCommentBody,
  type CreateQuestionBody,
  type ListQuestionsQuery,
  type QuestionIdParams,
  type UpdateAnswerBody,
  type UpdateCommentBody,
  type UpdateQuestionBody,
  type UpdateThreadStateBody,
} from './qa.schemas.js';
import {
  acceptAnswer,
  createAnswer,
  deleteAnswer,
  removeAnswerVote,
  unacceptAnswer,
  updateAnswer,
  voteOnAnswer,
} from './answers.service.js';
import {
  createCommentOnAnswer,
  createCommentOnQuestion,
  deleteComment,
  updateComment,
} from './comments.service.js';
import {
  createQuestion,
  deleteQuestion,
  getQuestionThread,
  listCommunityQuestions,
  updateQuestion,
  updateQuestionState,
} from './qa.service.js';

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

export const questionsRouter = Router();

questionsRouter.use(requireAuth);

questionsRouter.get(
  '/:questionId',
  validate({ params: questionIdParamsSchema }),
  async (_req, res) => {
    const { params } = res.locals.validated as { params: QuestionIdParams };
    const { user } = getAuth(res);

    const thread = await getQuestionThread(params.questionId, user.id);
    sendSuccess(res, thread);
  },
);

questionsRouter.patch(
  '/:questionId',
  validate({ params: questionIdParamsSchema, body: updateQuestionBodySchema }),
  async (_req, res) => {
    const { params, body } = res.locals.validated as {
      params: QuestionIdParams;
      body: UpdateQuestionBody;
    };
    const { user } = getAuth(res);

    const updated = await updateQuestion(params.questionId, user.id, body);
    sendSuccess(res, updated);
  },
);

questionsRouter.delete(
  '/:questionId',
  validate({ params: questionIdParamsSchema }),
  async (_req, res) => {
    const { params } = res.locals.validated as { params: QuestionIdParams };
    const { user } = getAuth(res);

    await deleteQuestion(params.questionId, user.id);
    sendNoContent(res);
  },
);

questionsRouter.patch(
  '/:questionId/state',
  validate({ params: questionIdParamsSchema, body: updateThreadStateBodySchema }),
  async (_req, res) => {
    const { params, body } = res.locals.validated as {
      params: QuestionIdParams;
      body: UpdateThreadStateBody;
    };
    const { user } = getAuth(res);

    const updated = await updateQuestionState(params.questionId, user, body.threadState);
    sendSuccess(res, updated);
  },
);

questionsRouter.post(
  '/:questionId/answers',
  validate({ params: questionIdParamsSchema, body: createAnswerBodySchema }),
  async (_req, res) => {
    const { params, body } = res.locals.validated as {
      params: QuestionIdParams;
      body: CreateAnswerBody;
    };
    const { user } = getAuth(res);

    const created = await createAnswer(params.questionId, user.id, body);
    sendCreated(res, created);
  },
);

questionsRouter.post(
  '/:questionId/comments',
  validate({ params: questionIdParamsSchema, body: createCommentBodySchema }),
  async (_req, res) => {
    const { params, body } = res.locals.validated as {
      params: QuestionIdParams;
      body: CreateCommentBody;
    };
    const { user } = getAuth(res);

    const created = await createCommentOnQuestion(params.questionId, user.id, body);
    sendCreated(res, created);
  },
);

questionsRouter.put(
  '/:questionId/accepted-answer',
  validate({ params: questionIdParamsSchema, body: acceptAnswerBodySchema }),
  async (_req, res) => {
    const { params, body } = res.locals.validated as {
      params: QuestionIdParams;
      body: AcceptAnswerBody;
    };
    const { user } = getAuth(res);

    const result = await acceptAnswer(params.questionId, user.id, body.answerId);
    sendSuccess(res, result);
  },
);

questionsRouter.delete(
  '/:questionId/accepted-answer',
  validate({ params: questionIdParamsSchema }),
  async (_req, res) => {
    const { params } = res.locals.validated as { params: QuestionIdParams };
    const { user } = getAuth(res);

    await unacceptAnswer(params.questionId, user.id);
    sendNoContent(res);
  },
);

export const answersRouter = Router();

answersRouter.use(requireAuth);

answersRouter.patch(
  '/:answerId',
  validate({ params: answerIdParamsSchema, body: updateAnswerBodySchema }),
  async (_req, res) => {
    const { params, body } = res.locals.validated as {
      params: AnswerIdParams;
      body: UpdateAnswerBody;
    };
    const { user } = getAuth(res);

    const updated = await updateAnswer(params.answerId, user.id, body);
    sendSuccess(res, updated);
  },
);

answersRouter.delete(
  '/:answerId',
  validate({ params: answerIdParamsSchema }),
  async (_req, res) => {
    const { params } = res.locals.validated as { params: AnswerIdParams };
    const { user } = getAuth(res);

    await deleteAnswer(params.answerId, user.id);
    sendNoContent(res);
  },
);

answersRouter.post(
  '/:answerId/comments',
  validate({ params: answerIdParamsSchema, body: createCommentBodySchema }),
  async (_req, res) => {
    const { params, body } = res.locals.validated as {
      params: AnswerIdParams;
      body: CreateCommentBody;
    };
    const { user } = getAuth(res);

    const created = await createCommentOnAnswer(params.answerId, user.id, body);
    sendCreated(res, created);
  },
);

answersRouter.put(
  '/:answerId/vote',
  validate({ params: answerIdParamsSchema, body: castVoteBodySchema }),
  async (_req, res) => {
    const { params, body } = res.locals.validated as {
      params: AnswerIdParams;
      body: CastVoteBody;
    };
    const { user } = getAuth(res);

    const result = await voteOnAnswer(params.answerId, user.id, body.value);
    sendSuccess(res, result);
  },
);

answersRouter.delete(
  '/:answerId/vote',
  validate({ params: answerIdParamsSchema }),
  async (_req, res) => {
    const { params } = res.locals.validated as { params: AnswerIdParams };
    const { user } = getAuth(res);

    const result = await removeAnswerVote(params.answerId, user.id);
    sendSuccess(res, result);
  },
);

export const commentsRouter = Router();

commentsRouter.use(requireAuth);

commentsRouter.patch(
  '/:commentId',
  validate({ params: commentIdParamsSchema, body: updateCommentBodySchema }),
  async (_req, res) => {
    const { params, body } = res.locals.validated as {
      params: CommentIdParams;
      body: UpdateCommentBody;
    };
    const { user } = getAuth(res);

    const updated = await updateComment(params.commentId, user.id, body);
    sendSuccess(res, updated);
  },
);

commentsRouter.delete(
  '/:commentId',
  validate({ params: commentIdParamsSchema }),
  async (_req, res) => {
    const { params } = res.locals.validated as { params: CommentIdParams };
    const { user } = getAuth(res);

    await deleteComment(params.commentId, user.id);
    sendNoContent(res);
  },
);
