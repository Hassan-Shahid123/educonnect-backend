import { Router } from 'express';
import { getAuth, requireAuth } from '../../../middleware/auth.middleware.js';
import { validate } from '../../../middleware/validate.middleware.js';
import { sendCreated, sendNoContent, sendSuccess } from '../../../utils/api-response.js';
import { acceptAnswer, createAnswer, unacceptAnswer } from '../answers/answers.service.js';
import { createCommentOnQuestion } from '../comments/comments.service.js';
import {
  acceptAnswerBodySchema,
  createAnswerBodySchema,
  createCommentBodySchema,
  questionIdParamsSchema,
  updateQuestionBodySchema,
  updateThreadStateBodySchema,
  type AcceptAnswerBody,
  type CreateAnswerBody,
  type CreateCommentBody,
  type QuestionIdParams,
  type UpdateQuestionBody,
  type UpdateThreadStateBody,
} from '../qa.schemas.js';
import {
  deleteQuestion,
  getQuestionThread,
  updateQuestion,
  updateQuestionState,
} from './questions.service.js';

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
