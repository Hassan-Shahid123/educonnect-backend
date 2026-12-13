import { MESSAGES } from '../../../constants/messages.js';
import { db, type DbOrTx } from '../../../db/index.js';
import { notFound } from '../../../utils/app-error.js';
import type { CreateCommentBody, UpdateCommentBody } from '../qa.schemas.js';
import {
  findPostContextById,
  insertPost,
  softDeletePostById,
  updatePostById,
  type PostContext,
} from '../questions/questions.repository.js';
import {
  assertActiveCommunityMember,
  assertPostAuthor,
  assertThreadNotLocked,
  requirePublishedParentQuestion,
  requirePublishedPost,
} from '../questions/questions.service.js';
import { findCommentDetailById, type CommentDetail } from './comments.repository.js';

export type { CommentDetail };

async function resolveRootQuestionForComment(
  comment: PostContext,
  executor: DbOrTx,
): Promise<PostContext> {
  if (!comment.parentId) {
    throw notFound(MESSAGES.COMMENT_NOT_FOUND);
  }

  const parent = await findPostContextById(comment.parentId, executor);
  if (!parent || parent.status !== 'published') {
    throw notFound(MESSAGES.COMMENT_NOT_FOUND);
  }

  if (parent.postType === 'question') {
    return parent;
  }

  if (parent.postType === 'answer') {
    return requirePublishedParentQuestion(parent.parentId, MESSAGES.COMMENT_NOT_FOUND, executor);
  }

  throw notFound(MESSAGES.COMMENT_NOT_FOUND);
}

/** Posts a comment under a non-locked published question for active community members (FR-026, BR-2). */
export async function createCommentOnQuestion(
  questionId: string,
  authorId: string,
  input: CreateCommentBody,
  executor: DbOrTx = db,
): Promise<CommentDetail> {
  const question = await requirePublishedPost(
    questionId,
    'question',
    MESSAGES.QUESTION_NOT_FOUND,
    executor,
  );
  await assertActiveCommunityMember(authorId, question.communityId, executor);
  assertThreadNotLocked(question);

  const created = await insertPost(
    {
      postType: 'comment',
      communityId: question.communityId,
      authorId,
      parentId: questionId,
      title: null,
      body: input.body,
      status: 'published',
      threadState: null,
    },
    executor,
  );
  if (!created) {
    throw new Error('Failed to create comment.');
  }

  const detail = await findCommentDetailById(created.id, executor);
  if (!detail) {
    throw new Error('Failed to load created comment.');
  }
  return detail;
}

/** Posts a comment under a published answer whose parent question is not locked (FR-026, BR-2). */
export async function createCommentOnAnswer(
  answerId: string,
  authorId: string,
  input: CreateCommentBody,
  executor: DbOrTx = db,
): Promise<CommentDetail> {
  const answer = await requirePublishedPost(
    answerId,
    'answer',
    MESSAGES.ANSWER_NOT_FOUND,
    executor,
  );
  const question = await requirePublishedParentQuestion(
    answer.parentId,
    MESSAGES.ANSWER_NOT_FOUND,
    executor,
  );
  await assertActiveCommunityMember(authorId, answer.communityId, executor);
  assertThreadNotLocked(question);

  const created = await insertPost(
    {
      postType: 'comment',
      communityId: answer.communityId,
      authorId,
      parentId: answerId,
      title: null,
      body: input.body,
      status: 'published',
      threadState: null,
    },
    executor,
  );
  if (!created) {
    throw new Error('Failed to create comment.');
  }

  const detail = await findCommentDetailById(created.id, executor);
  if (!detail) {
    throw new Error('Failed to load created comment.');
  }
  return detail;
}

/** Allows the comment author to edit their own comment when the root thread is not locked (FR-030). */
export async function updateComment(
  commentId: string,
  actorUserId: string,
  input: UpdateCommentBody,
  executor: DbOrTx = db,
): Promise<CommentDetail> {
  const comment = await requirePublishedPost(
    commentId,
    'comment',
    MESSAGES.COMMENT_NOT_FOUND,
    executor,
  );
  const rootQuestion = await resolveRootQuestionForComment(comment, executor);
  assertPostAuthor(comment, actorUserId);
  assertThreadNotLocked(rootQuestion);

  await updatePostById(commentId, { body: input.body, editedAt: new Date() }, executor);

  const detail = await findCommentDetailById(commentId, executor);
  if (!detail) {
    throw notFound(MESSAGES.COMMENT_NOT_FOUND);
  }
  return detail;
}

/** Allows the comment author to soft-delete their own comment (FR-030). */
export async function deleteComment(
  commentId: string,
  actorUserId: string,
  executor: DbOrTx = db,
): Promise<void> {
  const comment = await requirePublishedPost(
    commentId,
    'comment',
    MESSAGES.COMMENT_NOT_FOUND,
    executor,
  );
  assertPostAuthor(comment, actorUserId);

  await softDeletePostById(commentId, executor);
}
