import { Router } from 'express';
import { getAuth, requireAuth } from '../../middleware/auth.middleware.js';
import {
  getCommunityContext,
  requireCommunityMember,
} from '../../middleware/community-member.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendCreated, sendSuccess } from '../../utils/api-response.js';
import {
  communityIdParamsSchema,
  type CommunityIdParams,
} from '../communities/community.schemas.js';
import {
  createResourceBodySchema,
  listResourcesQuerySchema,
  type CreateResourceBody,
  type ListResourcesQuery,
} from './resource.schemas.js';
import { createResourceDraft, listCommunityResources } from './resource.service.js';

export const communityResourcesRouter = Router({ mergeParams: true });

communityResourcesRouter.use(requireAuth);

communityResourcesRouter.post(
  '/',
  requireCommunityMember,
  validate({ body: createResourceBodySchema }),
  async (_req, res) => {
    const { body } = res.locals.validated as { body: CreateResourceBody };
    const { user } = getAuth(res);
    const community = getCommunityContext(res);

    const created = await createResourceDraft(community.id, user.id, body);
    sendCreated(res, created);
  },
);

communityResourcesRouter.get(
  '/',
  validate({ params: communityIdParamsSchema, query: listResourcesQuerySchema }),
  async (_req, res) => {
    const { params, query } = res.locals.validated as {
      params: CommunityIdParams;
      query: ListResourcesQuery;
    };
    const { user } = getAuth(res);

    const result = await listCommunityResources(params.communityId, user.id, query);
    sendSuccess(res, result.items, 200, result.meta);
  },
);
