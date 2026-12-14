import {
  and,
  asc,
  cosineDistance,
  count,
  desc,
  eq,
  isNotNull,
  lte,
  ne,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { SEARCH_SNIPPET_MAX_LENGTH, SEMANTIC_MIN_SIMILARITY } from '../../constants/limits.js';
import { db, type DbOrTx } from '../../db/index.js';
import { appUser, type UserRole } from '../../db/schema/auth.js';
import { community } from '../../db/schema/community.js';
import { post } from '../../db/schema/post.js';
import {
  buildPaginatedResult,
  getPaginationOffset,
  type PaginatedResult,
} from '../../utils/pagination.js';
import type { SearchablePostType } from './search.schemas.js';

export interface SearchCommunityInfo {
  id: string;
  code: string;
  name: string;
}

export interface SearchAuthorInfo {
  id: string;
  name: string;
  role: UserRole;
}

export interface SearchResultItem {
  id: string;
  postType: SearchablePostType;
  community: SearchCommunityInfo;
  author: SearchAuthorInfo;
  parentId: string | null;
  parentTitle: string | null;
  title: string | null;
  snippet: string;
  score: number;
  createdAt: Date;
  editedAt: Date | null;
}

export interface SearchPostsFilters {
  communityId?: string;
  type?: SearchablePostType;
  page: number;
  limit: number;
}

interface RawSearchRow {
  id: string;
  postType: string;
  communityId: string;
  communityCode: string;
  communityName: string;
  authorId: string;
  authorName: string;
  authorRole: UserRole;
  parentId: string | null;
  parentTitle: string | null;
  title: string | null;
  body: string | null;
  score: number | string;
  createdAt: Date;
  editedAt: Date | null;
}

const parentPost = alias(post, 'parent_post');

function buildSearchSnippet(body: string | null): string {
  if (!body) {
    return '';
  }

  const normalized = body.replace(/\s+/g, ' ').trim();
  if (normalized.length <= SEARCH_SNIPPET_MAX_LENGTH) {
    return normalized;
  }

  return `${normalized.slice(0, SEARCH_SNIPPET_MAX_LENGTH - 3).trimEnd()}...`;
}

function buildBaseSearchConditions(
  filters: Pick<SearchPostsFilters, 'communityId' | 'type'>,
): SQL[] {
  const conditions: SQL[] = [
    eq(post.status, 'published'),
    ne(post.postType, 'comment'),
    sql`(${post.postType} <> 'answer' OR ${parentPost.status} = 'published')`,
  ];

  if (filters.communityId) {
    conditions.push(eq(post.communityId, filters.communityId));
  }

  if (filters.type) {
    conditions.push(eq(post.postType, filters.type));
  }

  return conditions;
}

function buildSearchSelectColumns(scoreExpr: SQL<number>) {
  return {
    id: post.id,
    postType: post.postType,
    communityId: community.id,
    communityCode: community.code,
    communityName: community.name,
    authorId: appUser.id,
    authorName: appUser.name,
    authorRole: appUser.role,
    parentId: post.parentId,
    parentTitle: parentPost.title,
    title: post.title,
    body: post.body,
    score: scoreExpr,
    createdAt: post.createdAt,
    editedAt: post.editedAt,
  };
}

function mapSearchRow(row: RawSearchRow): SearchResultItem {
  return {
    id: row.id,
    postType: row.postType as SearchablePostType,
    community: {
      id: row.communityId,
      code: row.communityCode,
      name: row.communityName,
    },
    author: {
      id: row.authorId,
      name: row.authorName,
      role: row.authorRole,
    },
    parentId: row.parentId,
    parentTitle: row.parentId ? row.parentTitle : null,
    title: row.title,
    snippet: buildSearchSnippet(row.body),
    score: Number(Number(row.score).toFixed(4)),
    createdAt: row.createdAt,
    editedAt: row.editedAt,
  };
}

/**
 * Executes paginated semantic similarity search over published questions, answers, and resources
 * using `pgvector` cosine distance (`ix_post_embedding_hnsw`, FR-032, FR-039).
 */
export async function searchPostsSemantic(
  queryEmbedding: number[],
  filters: SearchPostsFilters,
  executor: DbOrTx = db,
): Promise<PaginatedResult<SearchResultItem>> {
  const distanceExpr = cosineDistance(post.embedding, queryEmbedding);
  const similarityExpr = sql<number>`1 - (${distanceExpr})`;
  const maxDistance = 1 - SEMANTIC_MIN_SIMILARITY;

  const whereClause = and(
    ...buildBaseSearchConditions(filters),
    isNotNull(post.embedding),
    lte(distanceExpr, maxDistance),
  );

  const [countRow] = await executor
    .select({ total: count() })
    .from(post)
    .leftJoin(parentPost, eq(parentPost.id, post.parentId))
    .where(whereClause);

  const rows = await executor
    .select(buildSearchSelectColumns(similarityExpr))
    .from(post)
    .innerJoin(community, eq(community.id, post.communityId))
    .innerJoin(appUser, eq(appUser.id, post.authorId))
    .leftJoin(parentPost, eq(parentPost.id, post.parentId))
    .where(whereClause)
    .orderBy(asc(distanceExpr), desc(post.createdAt))
    .limit(filters.limit)
    .offset(getPaginationOffset(filters.page, filters.limit));

  return buildPaginatedResult(
    rows.map(mapSearchRow),
    filters.page,
    filters.limit,
    countRow?.total ?? 0,
  );
}

/**
 * Executes paginated English full-text keyword fallback search using PostgreSQL `tsvector`
 * and GIN index (`ix_post_search_gin`, FR-039, FR-040).
 */
export async function searchPostsKeyword(
  queryText: string,
  filters: SearchPostsFilters,
  executor: DbOrTx = db,
): Promise<PaginatedResult<SearchResultItem>> {
  const tsQuery = sql`websearch_to_tsquery('english', ${queryText})`;
  const rankExpr = sql<number>`ts_rank_cd(${post.searchText}, ${tsQuery})`;

  const whereClause = and(
    ...buildBaseSearchConditions(filters),
    sql`${post.searchText} @@ ${tsQuery}`,
  );

  const [countRow] = await executor
    .select({ total: count() })
    .from(post)
    .leftJoin(parentPost, eq(parentPost.id, post.parentId))
    .where(whereClause);

  const rows = await executor
    .select(buildSearchSelectColumns(rankExpr))
    .from(post)
    .innerJoin(community, eq(community.id, post.communityId))
    .innerJoin(appUser, eq(appUser.id, post.authorId))
    .leftJoin(parentPost, eq(parentPost.id, post.parentId))
    .where(whereClause)
    .orderBy(desc(rankExpr), desc(post.createdAt))
    .limit(filters.limit)
    .offset(getPaginationOffset(filters.page, filters.limit));

  return buildPaginatedResult(
    rows.map(mapSearchRow),
    filters.page,
    filters.limit,
    countRow?.total ?? 0,
  );
}
