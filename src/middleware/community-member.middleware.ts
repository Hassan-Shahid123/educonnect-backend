import type { RequestHandler, Response } from 'express';
import { logger } from '../config/logger.js';
import { MESSAGES } from '../constants/messages.js';
import { communityIdParamsSchema } from '../modules/communities/community.schemas.js';
import {
  getCommunityMembershipState,
  type CommunityContext,
} from '../modules/communities/community.service.js';
import { badRequest, forbidden, notFound, unauthorized } from '../utils/app-error.js';

export type { CommunityContext };

/** Returns the community context attached by `requireCommunityMember`, or throws 404. */
export function getCommunityContext(res: Response): CommunityContext {
  if (!res.locals.community) {
    throw notFound(MESSAGES.COMMUNITY_NOT_FOUND);
  }
  return res.locals.community;
}

/**
 * Restricts community posting and uploads to active members of an active community (FR-022, BR-2).
 * Expects `requireAuth` to have run beforehand and `:communityId` to be present in route params.
 * Attaches `{ id, code, name, status }` to `res.locals.community`.
 */
export const requireCommunityMember: RequestHandler = async (req, res, next) => {
  try {
    const user = res.locals.auth?.user;
    if (!user) {
      next(unauthorized());
      return;
    }

    const parsedParams = communityIdParamsSchema.safeParse({
      communityId: req.params.communityId,
    });
    if (!parsedParams.success) {
      next(badRequest(parsedParams.error.issues[0]?.message ?? MESSAGES.BAD_REQUEST));
      return;
    }

    const { communityId } = parsedParams.data;
    const state = await getCommunityMembershipState(user.id, communityId);

    if (!state) {
      next(notFound(MESSAGES.COMMUNITY_NOT_FOUND));
      return;
    }

    if (state.community.status !== 'active') {
      logger.warn(
        {
          userId: user.id,
          communityId: state.community.id,
          status: state.community.status,
          method: req.method,
          path: req.originalUrl,
        },
        'Blocked write attempt in archived community',
      );
      next(forbidden(MESSAGES.COMMUNITY_ARCHIVED_POST));
      return;
    }

    if (!state.isMember) {
      logger.warn(
        {
          userId: user.id,
          communityId: state.community.id,
          method: req.method,
          path: req.originalUrl,
        },
        'Forbidden non-member community access attempt',
      );
      next(forbidden(MESSAGES.COMMUNITY_MEMBERSHIP_REQUIRED));
      return;
    }

    res.locals.community = state.community;
    next();
  } catch (err) {
    next(err);
  }
};
