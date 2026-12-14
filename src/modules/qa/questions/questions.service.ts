import { MESSAGES } from '../../../constants/messages.js';
import { db, type DbOrTx } from '../../../db/index.js';
import type { UserRole } from '../../../db/schema/auth.js';
import type { PostType, ThreadState } from '../../../db/schema/post.js';
import { conflict, forbidden, notFound } from '../../../utils/app-error.js';
import { getCommunityMembershipState } from '../../communities/community.service.js';
import { indexContent } from '../../search/embedding.service.js';
import type { PostAuthor } from '../comments/comments.repository.js';
import type { CreateQuestionBody, UpdateQuestionBody } from '../qa.schemas.js';
import {
  findPaginatedCommunityQuestions,
  findPostContextById,
  findQuestionSummaryById,
  findQuestionThreadById,
  insertPost,
  softDeletePostById,
  updatePostById,
  type ListCommunityQuestionsOptions,
  type PaginatedResult,
  type PostContext,
  type QuestionSummary,
  type QuestionThreadDetail,
  type UpdatePostValues,
} from './questions.repository.js';

export type {
  ListCommunityQuestionsOptions,
  PaginatedResult,
  PostAuthor,
  QuestionSummary,
  QuestionThreadDetail,
};

export interface QuestionStateResult {
  id: string;
  threadState: ThreadState;
}

/** Verifies the community exists, is active, and that the user is a member (FR-022, BR-2). */
export async function assertActiveCommunityMember(
  userId: string,
  communityId: string,
  executor: DbOrTx,
): Promise<void> {
  const state = await getCommunityMembershipState(userId, communityId, executor);
  if (!state) {
    throw notFound(MESSAGES.COMMUNITY_NOT_FOUND);
  }
  if (state.community.status !== 'active') {
    throw forbidden(MESSAGES.COMMUNITY_ARCHIVED_POST);
  }
  if (!state.isMember) {
    throw forbidden(MESSAGES.COMMUNITY_MEMBERSHIP_REQUIRED);
  }
}

/** Loads a post and verifies it matches the expected type and is currently published. */
export async function requirePublishedPost(
  postId: string,
  expectedType: PostType,
  notFoundMessage: string,
  executor: DbOrTx,
): Promise<PostContext> {
  const found = await findPostContextById(postId, executor);
  if (!found || found.postType !== expectedType || found.status !== 'published') {
    throw notFound(notFoundMessage);
  }
  return found;
}

/** Verifies a child post's `parentId` resolves to a published parent question. */
export async function requirePublishedParentQuestion(
  parentId: string | null,
  notFoundMessage: string,
  executor: DbOrTx,
): Promise<PostContext> {
  if (!parentId) {
    throw notFound(notFoundMessage);
  }
  return requirePublishedPost(parentId, 'question', notFoundMessage, executor);
}

/** Ensures only the original post author can edit or delete their post (FR-030). */
export function assertPostAuthor(target: PostContext, actorUserId: string): void {
  if (target.authorId !== actorUserId) {
    throw forbidden(MESSAGES.POST_AUTHOR_ONLY);
  }
}

/** Rejects mutations on a locked question thread (FR-026). */
export function assertThreadNotLocked(question: PostContext): void {
  if (question.threadState === 'locked') {
    throw conflict(MESSAGES.QUESTION_LOCKED);
  }
}

function runInTx<T>(executor: DbOrTx, fn: (tx: DbOrTx) => Promise<T>): Promise<T> {
  if (executor === db) {
    return db.transaction((tx) => fn(tx));
  }
  return fn(executor);
}

/** Creates a published open question in an active community (FR-025). */
export async function createQuestion(
  communityId: string,
  authorId: string,
  input: CreateQuestionBody,
  executor: DbOrTx = db,
): Promise<QuestionSummary> {
  return runInTx(executor, async (tx) => {
    const created = await insertPost(
      {
        postType: 'question',
        communityId,
        authorId,
        parentId: null,
        title: input.title,
        body: input.body,
        status: 'published',
        threadState: 'open',
      },
      tx,
    );
    if (!created) {
      throw new Error('Failed to create question.');
    }

    await indexContent(created.id, tx);

    const summary = await findQuestionSummaryById(created.id, tx);
    if (!summary) {
      throw new Error('Failed to load created question.');
    }
    return summary;
  });
}

/** Lists paginated published questions in a community with sort and unanswered filter (FR-030). */
export async function listCommunityQuestions(
  communityId: string,
  viewerUserId: string,
  options: ListCommunityQuestionsOptions,
  executor: DbOrTx = db,
): Promise<PaginatedResult<QuestionSummary>> {
  const state = await getCommunityMembershipState(viewerUserId, communityId, executor);
  if (!state) {
    throw notFound(MESSAGES.COMMUNITY_NOT_FOUND);
  }

  return findPaginatedCommunityQuestions(communityId, options, executor);
}

/** Fetches a published question thread with answers, vote totals, viewer votes, and comments. */
export async function getQuestionThread(
  questionId: string,
  viewerUserId: string,
  executor: DbOrTx = db,
): Promise<QuestionThreadDetail> {
  const thread = await findQuestionThreadById(questionId, viewerUserId, executor);
  if (!thread) {
    throw notFound(MESSAGES.QUESTION_NOT_FOUND);
  }
  return thread;
}

/** Allows the question author to edit their own unlocked question, setting `editedAt` (FR-030). */
export async function updateQuestion(
  questionId: string,
  actorUserId: string,
  input: UpdateQuestionBody,
  executor: DbOrTx = db,
): Promise<QuestionSummary> {
  const question = await requirePublishedPost(
    questionId,
    'question',
    MESSAGES.QUESTION_NOT_FOUND,
    executor,
  );
  assertPostAuthor(question, actorUserId);
  assertThreadNotLocked(question);

  const updates: UpdatePostValues = { editedAt: new Date() };
  if (input.title !== undefined) {
    updates.title = input.title;
  }
  if (input.body !== undefined) {
    updates.body = input.body;
  }

  return runInTx(executor, async (tx) => {
    await updatePostById(questionId, updates, tx);
    await indexContent(questionId, tx);

    const summary = await findQuestionSummaryById(questionId, tx);
    if (!summary) {
      throw notFound(MESSAGES.QUESTION_NOT_FOUND);
    }
    return summary;
  });
}

/** Allows the question author to soft-delete their own question (`status = 'removed'`, FR-030). */
export async function deleteQuestion(
  questionId: string,
  actorUserId: string,
  executor: DbOrTx = db,
): Promise<void> {
  const question = await requirePublishedPost(
    questionId,
    'question',
    MESSAGES.QUESTION_NOT_FOUND,
    executor,
  );
  assertPostAuthor(question, actorUserId);

  await softDeletePostById(questionId, executor);
}

/**
 * Updates a question's `threadState` (`open` | `closed` | `locked`, FR-026).
 * Admins may set any state; question authors may toggle between `open` and `closed` unless locked.
 */
export async function updateQuestionState(
  questionId: string,
  actor: { id: string; role: UserRole },
  threadState: ThreadState,
  executor: DbOrTx = db,
): Promise<QuestionStateResult> {
  const question = await requirePublishedPost(
    questionId,
    'question',
    MESSAGES.QUESTION_NOT_FOUND,
    executor,
  );

  if (actor.role !== 'admin') {
    const isAuthor = question.authorId === actor.id;
    const touchesLock = question.threadState === 'locked' || threadState === 'locked';
    if (!isAuthor || touchesLock) {
      throw forbidden(MESSAGES.QUESTION_STATE_FORBIDDEN);
    }
  }

  await updatePostById(questionId, { threadState }, executor);
  return { id: questionId, threadState };
}
