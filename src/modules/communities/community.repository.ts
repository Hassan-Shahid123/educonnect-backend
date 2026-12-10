import { and, asc, count, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { db, type DbOrTx } from '../../db/index.js';
import { community, communityMembership, type CommunityStatus } from '../../db/schema/community.js';
import type { PaginationMeta } from '../../utils/api-response.js';
import type { CommunityStatusFilter } from './community.schemas.js';

export interface CommunityRecord {
  id: string;
  code: string;
  name: string;
  description: string | null;
  status: CommunityStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface CommunitySummary extends CommunityRecord {
  memberCount: number;
  isMember: boolean;
}

export interface MyCommunitySummary extends CommunitySummary {
  joinedAt: Date;
}

export interface CommunityMembershipRecord {
  userId: string;
  communityId: string;
  joinedAt: Date;
}

export interface CommunityContext {
  id: string;
  code: string;
  name: string;
  status: CommunityStatus;
}

export interface CommunityMembershipState {
  community: CommunityContext;
  isMember: boolean;
}

export interface PaginatedResult<T> {
  items: T[];
  meta: PaginationMeta;
}

export interface ListCommunitiesOptions {
  search?: string;
  status: CommunityStatusFilter;
  page: number;
  limit: number;
}

export interface ListMyCommunitiesOptions {
  status: CommunityStatusFilter;
  page: number;
  limit: number;
}

export interface CreateCommunityValues {
  code: string;
  name: string;
  description: string | null;
}

export type UpdateCommunityValues = Partial<
  Pick<typeof community.$inferInsert, 'code' | 'name' | 'description' | 'status'>
>;

const communityRecordColumns = {
  id: community.id,
  code: community.code,
  name: community.name,
  description: community.description,
  status: community.status,
  createdAt: community.createdAt,
  updatedAt: community.updatedAt,
};

const isMemberSql = sql<boolean>`(${communityMembership.userId} IS NOT NULL)`;

function buildMemberCountsSubquery(executor: DbOrTx, communityId?: string) {
  return executor
    .select({
      communityId: communityMembership.communityId,
      memberCount: sql<number>`count(*)::int`.as('member_count'),
    })
    .from(communityMembership)
    .where(communityId ? eq(communityMembership.communityId, communityId) : undefined)
    .groupBy(communityMembership.communityId)
    .as('member_counts');
}

function memberCountSql(memberCounts: ReturnType<typeof buildMemberCountsSubquery>) {
  return sql<number>`coalesce(${memberCounts.memberCount}, 0)::int`;
}

function userMembershipJoinOn(userId: string) {
  return and(
    eq(communityMembership.communityId, community.id),
    eq(communityMembership.userId, userId),
  );
}

function buildCommunitySummaryQuery(userId: string, executor: DbOrTx, scopedCommunityId?: string) {
  const memberCounts = buildMemberCountsSubquery(executor, scopedCommunityId);

  return executor
    .select({
      ...communityRecordColumns,
      memberCount: memberCountSql(memberCounts),
      isMember: isMemberSql,
    })
    .from(community)
    .leftJoin(memberCounts, eq(community.id, memberCounts.communityId))
    .leftJoin(communityMembership, userMembershipJoinOn(userId));
}

function escapeLikePattern(input: string): string {
  return input.replace(/[\\%_]/g, '\\$&');
}

function buildCommunityFilterWhere(
  status: CommunityStatusFilter,
  search?: string,
): SQL | undefined {
  const conditions: SQL[] = [];

  if (status !== 'all') {
    conditions.push(eq(community.status, status));
  }

  if (search) {
    const pattern = `%${escapeLikePattern(search)}%`;
    const searchCondition = or(ilike(community.code, pattern), ilike(community.name, pattern));
    if (searchCondition) {
      conditions.push(searchCondition);
    }
  }

  return conditions.length > 0 ? and(...conditions) : undefined;
}

function getPaginationOffset(page: number, limit: number): number {
  return (page - 1) * limit;
}

function buildPaginatedResult<T>(
  items: T[],
  page: number,
  limit: number,
  total: number,
): PaginatedResult<T> {
  return {
    items,
    meta: { page, limit, total },
  };
}

function toCommunitySummary(row: CommunitySummary): CommunitySummary {
  return {
    ...row,
    memberCount: Number(row.memberCount),
    isMember: Boolean(row.isMember),
  };
}

/** Inserts a new course community row and returns it. */
export async function insertCommunity(
  values: CreateCommunityValues,
  executor: DbOrTx = db,
): Promise<CommunityRecord | undefined> {
  const rows = await executor.insert(community).values(values).returning(communityRecordColumns);
  return rows[0];
}

/** Updates fields on a community by ID and returns the updated row, or `undefined` if not found. */
export async function updateCommunityById(
  communityId: string,
  updates: UpdateCommunityValues,
  executor: DbOrTx = db,
): Promise<CommunityRecord | undefined> {
  const rows = await executor
    .update(community)
    .set(updates)
    .where(eq(community.id, communityId))
    .returning(communityRecordColumns);
  return rows[0];
}

/** Looks up a community's ID and status for existence/state checks. */
export async function findCommunityStatusById(
  communityId: string,
  executor: DbOrTx = db,
): Promise<{ id: string; status: CommunityStatus } | undefined> {
  const rows = await executor
    .select({
      id: community.id,
      status: community.status,
    })
    .from(community)
    .where(eq(community.id, communityId))
    .limit(1);
  return rows[0];
}

/** Lists paginated communities matching optional status/search filters with member count and membership flag. */
export async function findPaginatedCommunities(
  userId: string,
  options: ListCommunitiesOptions,
  executor: DbOrTx = db,
): Promise<PaginatedResult<CommunitySummary>> {
  const whereClause = buildCommunityFilterWhere(options.status, options.search);

  const totalRows = await executor.select({ total: count() }).from(community).where(whereClause);
  const total = Number(totalRows[0]?.total ?? 0);

  const rows = await buildCommunitySummaryQuery(userId, executor)
    .where(whereClause)
    .orderBy(asc(community.code), asc(community.name))
    .limit(options.limit)
    .offset(getPaginationOffset(options.page, options.limit));

  return buildPaginatedResult(rows.map(toCommunitySummary), options.page, options.limit, total);
}

/** Fetches a single community with member count and current-user membership flag. */
export async function findCommunitySummaryById(
  communityId: string,
  userId: string,
  executor: DbOrTx = db,
): Promise<CommunitySummary | undefined> {
  const rows = await buildCommunitySummaryQuery(userId, executor, communityId)
    .where(eq(community.id, communityId))
    .limit(1);

  const found = rows[0];
  return found ? toCommunitySummary(found) : undefined;
}

/** Inserts a membership row linking a user to a community. */
export async function insertCommunityMembership(
  userId: string,
  communityId: string,
  executor: DbOrTx = db,
): Promise<CommunityMembershipRecord | undefined> {
  const rows = await executor
    .insert(communityMembership)
    .values({ userId, communityId })
    .returning({
      userId: communityMembership.userId,
      communityId: communityMembership.communityId,
      joinedAt: communityMembership.joinedAt,
    });
  return rows[0];
}

/** Deletes a user's membership row and returns whether a row was removed. */
export async function deleteCommunityMembership(
  userId: string,
  communityId: string,
  executor: DbOrTx = db,
): Promise<boolean> {
  const deleted = await executor
    .delete(communityMembership)
    .where(
      and(eq(communityMembership.userId, userId), eq(communityMembership.communityId, communityId)),
    )
    .returning({ communityId: communityMembership.communityId });
  return Boolean(deleted[0]);
}

/** Lists paginated communities joined by a user, ordered by most recently joined. */
export async function findPaginatedUserCommunities(
  userId: string,
  options: ListMyCommunitiesOptions,
  executor: DbOrTx = db,
): Promise<PaginatedResult<MyCommunitySummary>> {
  const conditions: SQL[] = [eq(communityMembership.userId, userId)];
  if (options.status !== 'all') {
    conditions.push(eq(community.status, options.status));
  }
  const whereClause = and(...conditions);

  const totalRows = await executor
    .select({ total: count() })
    .from(communityMembership)
    .innerJoin(community, eq(communityMembership.communityId, community.id))
    .where(whereClause);
  const total = Number(totalRows[0]?.total ?? 0);

  const memberCounts = buildMemberCountsSubquery(executor);

  const rows = await executor
    .select({
      ...communityRecordColumns,
      joinedAt: communityMembership.joinedAt,
      memberCount: memberCountSql(memberCounts),
    })
    .from(communityMembership)
    .innerJoin(community, eq(communityMembership.communityId, community.id))
    .leftJoin(memberCounts, eq(community.id, memberCounts.communityId))
    .where(whereClause)
    .orderBy(desc(communityMembership.joinedAt), asc(community.code))
    .limit(options.limit)
    .offset(getPaginationOffset(options.page, options.limit));

  const items: MyCommunitySummary[] = rows.map((row) => ({
    ...row,
    memberCount: Number(row.memberCount),
    isMember: true,
  }));

  return buildPaginatedResult(items, options.page, options.limit, total);
}

/** Loads minimal community metadata and membership status in a single query. */
export async function findCommunityMembershipState(
  userId: string,
  communityId: string,
  executor: DbOrTx = db,
): Promise<CommunityMembershipState | null> {
  const rows = await executor
    .select({
      id: community.id,
      code: community.code,
      name: community.name,
      status: community.status,
      isMember: isMemberSql,
    })
    .from(community)
    .leftJoin(communityMembership, userMembershipJoinOn(userId))
    .where(eq(community.id, communityId))
    .limit(1);

  const row = rows[0];
  if (!row) {
    return null;
  }

  return {
    community: {
      id: row.id,
      code: row.code,
      name: row.name,
      status: row.status,
    },
    isMember: Boolean(row.isMember),
  };
}
