import { Router } from 'express';
import { getAuth, requireAuth, requireRole } from '../../middleware/auth.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { badRequest } from '../../utils/app-error.js';
import {
  updateAccountStatusBodySchema,
  userIdParamsSchema,
  type UpdateAccountStatusBody,
  type UserIdParams,
} from './auth.schemas.js';
import { setAccountStatus } from './auth.service.js';

export const usersRouter = Router();

usersRouter.get('/me', requireAuth, (_req, res) => {
  const { user } = getAuth(res);

  sendSuccess(res, {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
  });
});

export const adminUsersRouter = Router();

adminUsersRouter.patch(
  '/:userId/status',
  requireAuth,
  requireRole('admin'),
  validate({
    params: userIdParamsSchema,
    body: updateAccountStatusBodySchema,
  }),
  async (_req, res) => {
    const validated = res.locals.validated as {
      params: UserIdParams;
      body: UpdateAccountStatusBody;
    };
    const { user: actor } = getAuth(res);

    if (validated.params.userId === actor.id && validated.body.status === 'suspended') {
      throw badRequest('You cannot suspend your own account.');
    }

    const updated = await setAccountStatus(
      validated.params.userId,
      validated.body.status,
      validated.body.suspensionReason,
    );

    sendSuccess(res, updated);
  },
);
