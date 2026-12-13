import { Router } from 'express';
import { getAuth, requireAuth } from '../../../middleware/auth.middleware.js';
import { validate } from '../../../middleware/validate.middleware.js';
import { sendCreated, sendNoContent, sendSuccess } from '../../../utils/api-response.js';
import { createCommentOnAnswer } from '../comments/comments.service.js';
import {
  answerIdParamsSchema,
  castVoteBodySchema,
  createCommentBodySchema,
  updateAnswerBodySchema,
  type AnswerIdParams,
  type CastVoteBody,
  type CreateCommentBody,
  type UpdateAnswerBody,
} from '../qa.schemas.js';
import { deleteAnswer, removeAnswerVote, updateAnswer, voteOnAnswer } from './answers.service.js';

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
