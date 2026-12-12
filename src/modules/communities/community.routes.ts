import { Router } from 'express';
import { getAuth, requireAuth, requireRole } from '../../middleware/auth.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendCreated, sendNoContent, sendSuccess } from '../../utils/api-response.js';
import {
  adminListCommunitiesQuerySchema,
  communityIdParamsSchema,
  createCommunityBodySchema,
  listCommunitiesQuerySchema,
  listMyCommunitiesQuerySchema,
  updateCommunityBodySchema,
  type AdminListCommunitiesQuery,
  type CommunityIdParams,
  type CreateCommunityBody,
  type ListCommunitiesQuery,
  type ListMyCommunitiesQuery,
  type UpdateCommunityBody,
} from './community.schemas.js';
import {
  archiveCommunity,
  createCommunity,
  getCommunityById,
  joinCommunity,
  leaveCommunity,
  listCommunities,
  listMyCommunities,
  updateCommunity,
} from './community.service.js';

export const communitiesRouter = Router();

communitiesRouter.use(requireAuth);

communitiesRouter.get('/', validate({ query: listCommunitiesQuerySchema }), async (_req, res) => {
  const { query } = res.locals.validated as { query: ListCommunitiesQuery };
  const { user } = getAuth(res);

  const result = await listCommunities(user.id, {
    ...query,
    status: 'active',
  });

  sendSuccess(res, result.items, 200, result.meta);
});

// Registered before /:communityId so "me" is not matched as a community UUID.
communitiesRouter.get(
  '/me',
  validate({ query: listMyCommunitiesQuerySchema }),
  async (_req, res) => {
    const { query } = res.locals.validated as { query: ListMyCommunitiesQuery };
    const { user } = getAuth(res);

    const result = await listMyCommunities(user.id, query);
    sendSuccess(res, result.items, 200, result.meta);
  },
);

communitiesRouter.get(
  '/:communityId',
  validate({ params: communityIdParamsSchema }),
  async (_req, res) => {
    const { params } = res.locals.validated as { params: CommunityIdParams };
    const { user } = getAuth(res);

    const found = await getCommunityById(params.communityId, user.id);
    sendSuccess(res, found);
  },
);

communitiesRouter.post(
  '/:communityId/membership',
  validate({ params: communityIdParamsSchema }),
  async (_req, res) => {
    const { params } = res.locals.validated as { params: CommunityIdParams };
    const { user } = getAuth(res);

    const membership = await joinCommunity(user.id, params.communityId);
    sendCreated(res, membership);
  },
);

communitiesRouter.delete(
  '/:communityId/membership',
  validate({ params: communityIdParamsSchema }),
  async (_req, res) => {
    const { params } = res.locals.validated as { params: CommunityIdParams };
    const { user } = getAuth(res);

    await leaveCommunity(user.id, params.communityId);
    sendNoContent(res);
  },
);

export const adminCommunitiesRouter = Router();

adminCommunitiesRouter.use(requireAuth, requireRole('admin'));

adminCommunitiesRouter.get(
  '/',
  validate({ query: adminListCommunitiesQuerySchema }),
  async (_req, res) => {
    const { query } = res.locals.validated as { query: AdminListCommunitiesQuery };
    const { user } = getAuth(res);

    const result = await listCommunities(user.id, query);
    sendSuccess(res, result.items, 200, result.meta);
  },
);

adminCommunitiesRouter.post(
  '/',
  validate({ body: createCommunityBodySchema }),
  async (_req, res) => {
    const { body } = res.locals.validated as { body: CreateCommunityBody };

    const created = await createCommunity(body);
    sendCreated(res, created);
  },
);

adminCommunitiesRouter.patch(
  '/:communityId',
  validate({
    params: communityIdParamsSchema,
    body: updateCommunityBodySchema,
  }),
  async (_req, res) => {
    const { params, body } = res.locals.validated as {
      params: CommunityIdParams;
      body: UpdateCommunityBody;
    };

    const updated = await updateCommunity(params.communityId, body);
    sendSuccess(res, updated);
  },
);

adminCommunitiesRouter.patch(
  '/:communityId/archive',
  validate({ params: communityIdParamsSchema }),
  async (_req, res) => {
    const { params } = res.locals.validated as { params: CommunityIdParams };

    const archived = await archiveCommunity(params.communityId);
    sendSuccess(res, archived);
  },
);
