import { and, asc, desc, eq, isNotNull, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db, type DbOrTx } from '../../../db/index.js';
import { appUser } from '../../../db/schema/auth.js';
import { answerVote, post, type VoteValue } from '../../../db/schema/post.js';
import {
  authorColumns,
  findPublishedCommentsByParentIds,
  toPostAuthor,
  type AuthorRowFields,
  type CommentDetail,
  type PostAuthor,
} from '../comments/comments.repository.js';

export interface AnswerDetail {
  id: string;
  communityId: string;
  questionId: string;
  body: string;
  createdAt: Date;
  editedAt: Date | null;
  isEdited: boolean;
  acceptedAt: Date | null;
  isAccepted: boolean;
  voteScore: number;
  userVote: VoteValue | null;
  author: PostAuthor;
  comments: CommentDetail[];
}

interface AnswerRow extends AuthorRowFields {
  id: string;
  communityId: string;
  parentId: string | null;
  body: string | null;
  createdAt: Date;
  editedAt: Date | null;
  acceptedAt: Date | null;
  voteScore: number;
  userVote: VoteValue | null;
}

function toVoteValue(value: number | null | undefined): VoteValue | null {
  return value === 1 || value === -1 ? value : null;
}

function toAnswerDetail(row: AnswerRow, comments: CommentDetail[]): AnswerDetail {
  return {
    id: row.id,
    communityId: row.communityId,
    questionId: row.parentId ?? '',
    body: row.body ?? '',
    createdAt: row.createdAt,
    editedAt: row.editedAt,
    isEdited: row.editedAt !== null,
    acceptedAt: row.acceptedAt,
    isAccepted: row.acceptedAt !== null,
    voteScore: Number(row.voteScore),
    userVote: toVoteValue(row.userVote),
    author: toPostAuthor(row),
    comments,
  };
}

function buildAnswerVoteScoresSubquery(
  executor: DbOrTx,
  scope: { questionId?: string; answerId?: string },
) {
  const answerPost = alias(post, 'answer_vote_post');
  const conditions: SQL[] = [eq(answerPost.postType, 'answer'), eq(answerPost.status, 'published')];

  if (scope.questionId) {
    conditions.push(eq(answerPost.parentId, scope.questionId));
  }
  if (scope.answerId) {
    conditions.push(eq(answerPost.id, scope.answerId));
  }

  return executor
    .select({
      postId: answerVote.postId,
      voteScore: sql<number>`coalesce(sum(${answerVote.value}), 0)::int`.as('answer_vote_score'),
    })
    .from(answerVote)
    .innerJoin(answerPost, eq(answerPost.id, answerVote.postId))
    .where(and(...conditions))
    .groupBy(answerVote.postId)
    .as('answer_vote_scores');
}

function buildAnswerSelectQuery(
  executor: DbOrTx,
  viewerUserId: string,
  scope: { questionId?: string; answerId?: string },
) {
  const voteScores = buildAnswerVoteScoresSubquery(executor, scope);
  const viewerVote = alias(answerVote, 'viewer_vote');
  const voteScoreExpr = sql<number>`coalesce(${voteScores.voteScore}, 0)::int`;

  const query = executor
    .select({
      id: post.id,
      communityId: post.communityId,
      parentId: post.parentId,
      body: post.body,
      createdAt: post.createdAt,
      editedAt: post.editedAt,
      acceptedAt: post.acceptedAt,
      ...authorColumns,
      voteScore: voteScoreExpr,
      userVote: viewerVote.value,
    })
    .from(post)
    .innerJoin(appUser, eq(post.authorId, appUser.id))
    .leftJoin(voteScores, eq(post.id, voteScores.postId))
    .leftJoin(viewerVote, and(eq(viewerVote.postId, post.id), eq(viewerVote.userId, viewerUserId)));

  return { query, voteScoreExpr };
}

/**
 * Fetches published answers for a question ordered by accepted first, highest vote score, then oldest first.
 * Returns empty `comments` arrays so callers (such as thread loaders) can batch-load comments without N+1 queries.
 */
export async function findPublishedAnswersByQuestionId(
  questionId: string,
  viewerUserId: string,
  executor: DbOrTx = db,
): Promise<AnswerDetail[]> {
  const { query, voteScoreExpr } = buildAnswerSelectQuery(executor, viewerUserId, { questionId });

  const rows = await query
    .where(
      and(eq(post.parentId, questionId), eq(post.postType, 'answer'), eq(post.status, 'published')),
    )
    .orderBy(sql`(${post.acceptedAt} IS NOT NULL) DESC`, desc(voteScoreExpr), asc(post.createdAt));

  return rows.map((row) => toAnswerDetail(row, []));
}

/** Fetches a single published answer with author, vote score, viewer vote, and published comments. */
export async function findAnswerDetailById(
  answerId: string,
  viewerUserId: string,
  executor: DbOrTx = db,
): Promise<AnswerDetail | undefined> {
  const { query } = buildAnswerSelectQuery(executor, viewerUserId, { answerId });

  const rows = await query
    .where(and(eq(post.id, answerId), eq(post.postType, 'answer'), eq(post.status, 'published')))
    .limit(1);

  const row = rows[0];
  if (!row) {
    return undefined;
  }

  const comments = await findPublishedCommentsByParentIds([answerId], executor);
  return toAnswerDetail(row, comments);
}

/** Atomically casts or switches a user's vote on an answer. */
export async function upsertAnswerVote(
  answerId: string,
  userId: string,
  value: VoteValue,
  executor: DbOrTx = db,
): Promise<void> {
  await executor
    .insert(answerVote)
    .values({ postId: answerId, userId, value })
    .onConflictDoUpdate({
      target: [answerVote.postId, answerVote.userId],
      set: { value },
    });
}

/** Deletes a user's vote on an answer and returns whether a vote row was removed. */
export async function deleteAnswerVote(
  answerId: string,
  userId: string,
  executor: DbOrTx = db,
): Promise<boolean> {
  const deleted = await executor
    .delete(answerVote)
    .where(and(eq(answerVote.postId, answerId), eq(answerVote.userId, userId)))
    .returning({ postId: answerVote.postId });
  return Boolean(deleted[0]);
}

/** Returns the current aggregate vote score for an answer. */
export async function getAnswerVoteScore(answerId: string, executor: DbOrTx = db): Promise<number> {
  const rows = await executor
    .select({
      voteScore: sql<number>`coalesce(sum(${answerVote.value}), 0)::int`,
    })
    .from(answerVote)
    .where(eq(answerVote.postId, answerId));
  return Number(rows[0]?.voteScore ?? 0);
}

/** Clears `acceptedAt` on any currently accepted answer belonging to the question. */
export async function clearAcceptedAnswerForQuestion(
  questionId: string,
  executor: DbOrTx = db,
): Promise<void> {
  await executor
    .update(post)
    .set({ acceptedAt: null })
    .where(
      and(eq(post.parentId, questionId), eq(post.postType, 'answer'), isNotNull(post.acceptedAt)),
    );
}

/** Marks a published answer belonging to the question as accepted and returns `{ id, acceptedAt }`. */
export async function setAnswerAccepted(
  answerId: string,
  questionId: string,
  executor: DbOrTx = db,
): Promise<{ id: string; acceptedAt: Date } | undefined> {
  const acceptedAt = new Date();
  const rows = await executor
    .update(post)
    .set({ acceptedAt })
    .where(
      and(
        eq(post.id, answerId),
        eq(post.parentId, questionId),
        eq(post.postType, 'answer'),
        eq(post.status, 'published'),
      ),
    )
    .returning({
      id: post.id,
      acceptedAt: post.acceptedAt,
    });

  const row = rows[0];
  if (!row || !row.acceptedAt) {
    return undefined;
  }

  return { id: row.id, acceptedAt: row.acceptedAt };
}
