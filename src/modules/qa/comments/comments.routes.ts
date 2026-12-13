import { Router } from 'express';
import { getAuth, requireAuth } from '../../../middleware/auth.middleware.js';
import { validate } from '../../../middleware/validate.middleware.js';
import { sendNoContent, sendSuccess } from '../../../utils/api-response.js';
import {
  commentIdParamsSchema,
  updateCommentBodySchema,
  type CommentIdParams,
  type UpdateCommentBody,
} from '../qa.schemas.js';
import { deleteComment, updateComment } from './comments.service.js';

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
