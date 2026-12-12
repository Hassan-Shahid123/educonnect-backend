import { MESSAGES } from '../../constants/messages.js';
import { db, type DbOrTx } from '../../db/index.js';
import { conflict, notFound } from '../../utils/app-error.js';
import { extractPgError } from '../../utils/pg-error.js';
import {
  deleteCommunityMembership,
  findCommunityMembershipState,
  findCommunityStatusById,
  findCommunitySummaryById,
  findPaginatedCommunities,
  findPaginatedUserCommunities,
  insertCommunity,
  insertCommunityMembership,
  updateCommunityById,
  type CommunityContext,
  type CommunityMembershipRecord,
  type CommunityMembershipState,
  type CommunityRecord,
  type CommunitySummary,
  type ListCommunitiesOptions,
  type ListMyCommunitiesOptions,
  type MyCommunitySummary,
  type PaginatedResult,
  type UpdateCommunityValues,
} from './community.repository.js';
import type { CreateCommunityBody, UpdateCommunityBody } from './community.schemas.js';

export type {
  CommunityContext,
  CommunityMembershipRecord,
  CommunityMembershipState,
  CommunityRecord,
  CommunitySummary,
  ListCommunitiesOptions,
  ListMyCommunitiesOptions,
  MyCommunitySummary,
  PaginatedResult,
};

function rethrowMappedConflict(err: unknown): never {
  const pgErr = extractPgError(err);
  if (pgErr?.code === '23505') {
    if (pgErr.constraint === 'uq_community_code') {
      throw conflict(MESSAGES.COMMUNITY_CODE_CONFLICT);
    }
    if (pgErr.constraint === 'pk_community_membership') {
      throw conflict(MESSAGES.COMMUNITY_ALREADY_MEMBER);
    }
  }
  throw err;
}

/** Creates a new active course community (FR-024). */
export async function createCommunity(
  input: CreateCommunityBody,
  executor: DbOrTx = db,
): Promise<CommunityRecord> {
  try {
    const created = await insertCommunity(
      {
        code: input.code,
        name: input.name,
        description: input.description ?? null,
      },
      executor,
    );

    if (!created) {
      throw new Error('Failed to create course community.');
    }

    return created;
  } catch (err) {
    rethrowMappedConflict(err);
  }
}

/** Updates mutable fields (`code`, `name`, `description`) on an existing course community (FR-024). */
export async function updateCommunity(
  communityId: string,
  input: UpdateCommunityBody,
  executor: DbOrTx = db,
): Promise<CommunityRecord> {
  const updates: UpdateCommunityValues = {};
  if (input.code !== undefined) {
    updates.code = input.code;
  }
  if (input.name !== undefined) {
    updates.name = input.name;
  }
  if (input.description !== undefined) {
    updates.description = input.description;
  }

  try {
    const updated = await updateCommunityById(communityId, updates, executor);
    if (!updated) {
      throw notFound(MESSAGES.COMMUNITY_NOT_FOUND);
    }

    return updated;
  } catch (err) {
    rethrowMappedConflict(err);
  }
}

/** Archives a course community idempotently (FR-024). */
export async function archiveCommunity(
  communityId: string,
  executor: DbOrTx = db,
): Promise<CommunityRecord> {
  const archived = await updateCommunityById(communityId, { status: 'archived' }, executor);
  if (!archived) {
    throw notFound(MESSAGES.COMMUNITY_NOT_FOUND);
  }

  return archived;
}

/** Lists and searches course communities with member counts and current-user membership status (FR-018). */
export async function listCommunities(
  userId: string,
  options: ListCommunitiesOptions,
  executor: DbOrTx = db,
): Promise<PaginatedResult<CommunitySummary>> {
  return findPaginatedCommunities(userId, options, executor);
}

/** Fetches a single course community with member count and membership flag (FR-018). */
export async function getCommunityById(
  communityId: string,
  userId: string,
  executor: DbOrTx = db,
): Promise<CommunitySummary> {
  const found = await findCommunitySummaryById(communityId, userId, executor);
  if (!found) {
    throw notFound(MESSAGES.COMMUNITY_NOT_FOUND);
  }

  return found;
}

/** Adds the user to an active course community, rejecting archived communities and duplicate joins (FR-019). */
export async function joinCommunity(
  userId: string,
  communityId: string,
  executor: DbOrTx = db,
): Promise<CommunityMembershipRecord> {
  const target = await findCommunityStatusById(communityId, executor);
  if (!target) {
    throw notFound(MESSAGES.COMMUNITY_NOT_FOUND);
  }

  if (target.status === 'archived') {
    throw conflict(MESSAGES.COMMUNITY_ARCHIVED_JOIN);
  }

  try {
    const membership = await insertCommunityMembership(userId, communityId, executor);
    if (!membership) {
      throw new Error('Failed to join course community.');
    }

    return membership;
  } catch (err) {
    rethrowMappedConflict(err);
  }
}

/** Removes the user's membership while retaining any prior posts or contributions (FR-019). */
export async function leaveCommunity(
  userId: string,
  communityId: string,
  executor: DbOrTx = db,
): Promise<void> {
  const target = await findCommunityStatusById(communityId, executor);
  if (!target) {
    throw notFound(MESSAGES.COMMUNITY_NOT_FOUND);
  }

  const removed = await deleteCommunityMembership(userId, communityId, executor);
  if (!removed) {
    throw notFound(MESSAGES.COMMUNITY_NOT_MEMBER);
  }
}

/** Lists the authenticated user's joined course communities under "My Courses" (FR-020). */
export async function listMyCommunities(
  userId: string,
  options: ListMyCommunitiesOptions,
  executor: DbOrTx = db,
): Promise<PaginatedResult<MyCommunitySummary>> {
  return findPaginatedUserCommunities(userId, options, executor);
}

/** Loads community metadata and membership status in a single query for `requireCommunityMember` (FR-022, BR-2). */
export async function getCommunityMembershipState(
  userId: string,
  communityId: string,
  executor: DbOrTx = db,
): Promise<CommunityMembershipState | null> {
  return findCommunityMembershipState(userId, communityId, executor);
}
