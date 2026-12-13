import { and, count, desc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db, type DbOrTx } from '../../../db/index.js';
import { appUser } from '../../../db/schema/auth.js';
import {
  answerVote,
  post,
  type PostStatus,
  type PostType,
  type ThreadState,
} from '../../../db/schema/post.js';
import {
  buildPaginatedResult,
  getPaginationOffset,
  type PaginatedResult,
} from '../../../utils/pagination.js';
import {
  clearAcceptedAnswerForQuestion,
  deleteAnswerVote,
  findAnswerDetailById,
  findPublishedAnswersByQuestionId,
  getAnswerVoteScore,
  setAnswerAccepted,
  upsertAnswerVote,
  type AnswerDetail,
} from '../answers/answers.repository.js';
import {
  authorColumns,
  findCommentDetailById,
  findPublishedCommentsByParentIds,
  toPostAuthor,
  type AuthorRowFields,
  type CommentDetail,
  type PostAuthor,
} from '../comments/comments.repository.js';
import type { QuestionSort } from '../qa.schemas.js';

export type { AnswerDetail, CommentDetail, PaginatedResult, PostAuthor };
export {
  clearAcceptedAnswerForQuestion,
  deleteAnswerVote,
  findAnswerDetailById,
  findCommentDetailById,
  findPublishedAnswersByQuestionId,
  findPublishedCommentsByParentIds,
  getAnswerVoteScore,
  setAnswerAccepted,
  upsertAnswerVote,
};

export interface PostContext {
  id: string;
  postType: PostType;
  communityId: string;
  authorId: string;
  parentId: string | null;
  status: PostStatus;
  threadState: ThreadState | null;
  acceptedAt: Date | null;
}

export interface QuestionSummary {
  id: string;
  communityId: string;
  title: string;
  body: string;
  status: PostStatus;
  threadState: ThreadState;
  createdAt: Date;
  editedAt: Date | null;
  isEdited: boolean;
  author: PostAuthor;
  answerCount: number;
  voteScore: number;
  hasAcceptedAnswer: boolean;
}

export interface QuestionThreadDetail extends QuestionSummary {
  comments: CommentDetail[];
  answers: AnswerDetail[];
}

export interface ListCommunityQuestionsOptions {
  sort: QuestionSort;
  unanswered: boolean;
  page: number;
  limit: number;
}

export type InsertPostValues = Pick<
  typeof post.$inferInsert,
  'postType' | 'communityId' | 'authorId' | 'parentId' | 'title' | 'body' | 'status' | 'threadState'
>;

export type UpdatePostValues = Partial<
  Pick<typeof post.$inferInsert, 'title' | 'body' | 'threadState' | 'editedAt'>
>;

const postContextColumns = {
  id: post.id,
  postType: post.postType,
  communityId: post.communityId,
  authorId: post.authorId,
  parentId: post.parentId,
  status: post.status,
  threadState: post.threadState,
  acceptedAt: post.acceptedAt,
};

const questionBaseColumns = {
  id: post.id,
  communityId: post.communityId,
  title: post.title,
  body: post.body,
  status: post.status,
  threadState: post.threadState,
  createdAt: post.createdAt,
  editedAt: post.editedAt,
  ...authorColumns,
};

interface QuestionSummaryRow extends AuthorRowFields {
  id: string;
  communityId: string;
  title: string | null;
  body: string | null;
  status: PostStatus;
  threadState: ThreadState | null;
  createdAt: Date;
  editedAt: Date | null;
  answerCount: number;
  voteScore: number;
  hasAcceptedAnswer: boolean;
}

function toQuestionSummary(row: QuestionSummaryRow): QuestionSummary {
  return {
    id: row.id,
    communityId: row.communityId,
    title: row.title ?? '',
    body: row.body ?? '',
    status: row.status,
    threadState: row.threadState ?? 'open',
    createdAt: row.createdAt,
    editedAt: row.editedAt,
    isEdited: row.editedAt !== null,
    author: toPostAuthor(row),
    answerCount: Number(row.answerCount),
    voteScore: Number(row.voteScore),
    hasAcceptedAnswer: Boolean(row.hasAcceptedAnswer),
  };
}

function buildQuestionStatsSubquery(
  executor: DbOrTx,
  scope: { communityId?: string; questionId?: string },
) {
  const answerPost = alias(post, 'answer_post');
  const conditions: SQL[] = [eq(answerPost.postType, 'answer'), eq(answerPost.status, 'published')];

  if (scope.communityId) {
    conditions.push(eq(answerPost.communityId, scope.communityId));
  }
  if (scope.questionId) {
    conditions.push(eq(answerPost.parentId, scope.questionId));
  }

  return executor
    .select({
      questionId: answerPost.parentId,
      answerCount: sql<number>`count(distinct ${answerPost.id})::int`.as('answer_count'),
      voteScore: sql<number>`coalesce(sum(${answerVote.value}), 0)::int`.as('vote_score'),
      hasAcceptedAnswer:
        sql<boolean>`coalesce(bool_or(${answerPost.acceptedAt} IS NOT NULL), false)`.as(
          'has_accepted_answer',
        ),
    })
    .from(answerPost)
    .leftJoin(answerVote, eq(answerVote.postId, answerPost.id))
    .where(and(...conditions))
    .groupBy(answerPost.parentId)
    .as('question_stats');
}

/** Inserts a new post row and returns its core context. */
export async function insertPost(
  values: InsertPostValues,
  executor: DbOrTx = db,
): Promise<PostContext | undefined> {
  const rows = await executor.insert(post).values(values).returning(postContextColumns);
  return rows[0];
}

/** Loads minimal post metadata for existence, ownership, parent, and state checks. */
export async function findPostContextById(
  postId: string,
  executor: DbOrTx = db,
): Promise<PostContext | undefined> {
  const rows = await executor
    .select(postContextColumns)
    .from(post)
    .where(eq(post.id, postId))
    .limit(1);
  return rows[0];
}

/** Locks a question row (`FOR UPDATE`) inside a transaction to serialize accepted-answer updates. */
export async function lockQuestionForUpdate(
  questionId: string,
  executor: DbOrTx = db,
): Promise<PostContext | undefined> {
  const rows = await executor
    .select(postContextColumns)
    .from(post)
    .where(and(eq(post.id, questionId), eq(post.postType, 'question')))
    .for('update')
    .limit(1);
  return rows[0];
}

/** Updates mutable fields on a post by ID and returns its updated context. */
export async function updatePostById(
  postId: string,
  updates: UpdatePostValues,
  executor: DbOrTx = db,
): Promise<PostContext | undefined> {
  const rows = await executor
    .update(post)
    .set(updates)
    .where(eq(post.id, postId))
    .returning(postContextColumns);
  return rows[0];
}

/** Soft-deletes a published post (`status = 'removed'`, clears `acceptedAt`) and returns whether a row changed. */
export async function softDeletePostById(postId: string, executor: DbOrTx = db): Promise<boolean> {
  const rows = await executor
    .update(post)
    .set({ status: 'removed', acceptedAt: null })
    .where(and(eq(post.id, postId), eq(post.status, 'published')))
    .returning({ id: post.id });
  return Boolean(rows[0]);
}

/** Fetches a single published question summary with author info and aggregated answer/vote counts. */
export async function findQuestionSummaryById(
  questionId: string,
  executor: DbOrTx = db,
): Promise<QuestionSummary | undefined> {
  const questionStats = buildQuestionStatsSubquery(executor, { questionId });

  const rows = await executor
    .select({
      ...questionBaseColumns,
      answerCount: sql<number>`coalesce(${questionStats.answerCount}, 0)::int`,
      voteScore: sql<number>`coalesce(${questionStats.voteScore}, 0)::int`,
      hasAcceptedAnswer: sql<boolean>`coalesce(${questionStats.hasAcceptedAnswer}, false)`,
    })
    .from(post)
    .innerJoin(appUser, eq(post.authorId, appUser.id))
    .leftJoin(questionStats, eq(post.id, questionStats.questionId))
    .where(
      and(eq(post.id, questionId), eq(post.postType, 'question'), eq(post.status, 'published')),
    )
    .limit(1);

  const row = rows[0];
  return row ? toQuestionSummary(row) : undefined;
}

/** Lists paginated published questions in a community with sort (`recent` | `votes`) and `unanswered` filter. */
export async function findPaginatedCommunityQuestions(
  communityId: string,
  options: ListCommunityQuestionsOptions,
  executor: DbOrTx = db,
): Promise<PaginatedResult<QuestionSummary>> {
  const questionStats = buildQuestionStatsSubquery(executor, { communityId });
  const baseConditions: SQL[] = [
    eq(post.communityId, communityId),
    eq(post.postType, 'question'),
    eq(post.status, 'published'),
  ];

  if (options.unanswered) {
    baseConditions.push(isNull(questionStats.questionId));
  }

  const whereClause = and(...baseConditions);

  const totalRows = await executor
    .select({ total: count() })
    .from(post)
    .leftJoin(questionStats, eq(post.id, questionStats.questionId))
    .where(whereClause);
  const total = Number(totalRows[0]?.total ?? 0);

  const voteScoreExpr = sql<number>`coalesce(${questionStats.voteScore}, 0)::int`;

  const rows = await executor
    .select({
      ...questionBaseColumns,
      answerCount: sql<number>`coalesce(${questionStats.answerCount}, 0)::int`,
      voteScore: voteScoreExpr,
      hasAcceptedAnswer: sql<boolean>`coalesce(${questionStats.hasAcceptedAnswer}, false)`,
    })
    .from(post)
    .innerJoin(appUser, eq(post.authorId, appUser.id))
    .leftJoin(questionStats, eq(post.id, questionStats.questionId))
    .where(whereClause)
    .orderBy(
      ...(options.sort === 'votes'
        ? [desc(voteScoreExpr), desc(post.createdAt)]
        : [desc(post.createdAt)]),
    )
    .limit(options.limit)
    .offset(getPaginationOffset(options.page, options.limit));

  return buildPaginatedResult(rows.map(toQuestionSummary), options.page, options.limit, total);
}

/**
 * Fetches a full published question thread in 3 queries (no N+1):
 * 1) Question + author, 2) Answers + author + vote score + viewer vote, 3) All comments for question & answers.
 */
export async function findQuestionThreadById(
  questionId: string,
  viewerUserId: string,
  executor: DbOrTx = db,
): Promise<QuestionThreadDetail | undefined> {
  const questionRows = await executor
    .select(questionBaseColumns)
    .from(post)
    .innerJoin(appUser, eq(post.authorId, appUser.id))
    .where(
      and(eq(post.id, questionId), eq(post.postType, 'question'), eq(post.status, 'published')),
    )
    .limit(1);

  const questionRow = questionRows[0];
  if (!questionRow) {
    return undefined;
  }

  const baseAnswers = await findPublishedAnswersByQuestionId(questionId, viewerUserId, executor);
  const parentIds = [questionId, ...baseAnswers.map((answer) => answer.id)];
  const allComments = await findPublishedCommentsByParentIds(parentIds, executor);

  const commentsByParent = new Map<string, CommentDetail[]>();
  for (const comment of allComments) {
    const bucket = commentsByParent.get(comment.parentId) ?? [];
    bucket.push(comment);
    commentsByParent.set(comment.parentId, bucket);
  }

  const answers = baseAnswers.map((answer) => ({
    ...answer,
    comments: commentsByParent.get(answer.id) ?? [],
  }));
  const voteScore = answers.reduce((sum, answer) => sum + answer.voteScore, 0);
  const hasAcceptedAnswer = answers.some((answer) => answer.isAccepted);

  return {
    id: questionRow.id,
    communityId: questionRow.communityId,
    title: questionRow.title ?? '',
    body: questionRow.body ?? '',
    status: questionRow.status,
    threadState: questionRow.threadState ?? 'open',
    createdAt: questionRow.createdAt,
    editedAt: questionRow.editedAt,
    isEdited: questionRow.editedAt !== null,
    author: toPostAuthor(questionRow),
    answerCount: answers.length,
    voteScore,
    hasAcceptedAnswer,
    comments: commentsByParent.get(questionId) ?? [],
    answers,
  };
}
