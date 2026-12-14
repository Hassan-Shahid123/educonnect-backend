import { MESSAGES } from '../../../constants/messages.js';
import { db, type DbOrTx } from '../../../db/index.js';
import type { VoteValue } from '../../../db/schema/post.js';
import { conflict, forbidden, notFound } from '../../../utils/app-error.js';
import { extractPgError } from '../../../utils/pg-error.js';
import { indexContent } from '../../search/embedding.service.js';
import type { CreateAnswerBody, UpdateAnswerBody } from '../qa.schemas.js';
import {
  findPostContextById,
  insertPost,
  lockQuestionForUpdate,
  softDeletePostById,
  updatePostById,
} from '../questions/questions.repository.js';
import {
  assertActiveCommunityMember,
  assertPostAuthor,
  assertThreadNotLocked,
  requirePublishedParentQuestion,
  requirePublishedPost,
} from '../questions/questions.service.js';
import {
  clearAcceptedAnswerForQuestion,
  deleteAnswerVote,
  findAnswerDetailById,
  getAnswerVoteScore,
  setAnswerAccepted,
  upsertAnswerVote,
  type AnswerDetail,
} from './answers.repository.js';

export type { AnswerDetail };

export interface AnswerVoteResult {
  answerId: string;
  voteScore: number;
  userVote: VoteValue | null;
}

export interface AcceptedAnswerResult {
  questionId: string;
  answerId: string;
  acceptedAt: Date;
}

/** Posts an answer under an open published question for active community members (FR-026, BR-2). */
export async function createAnswer(
  questionId: string,
  authorId: string,
  input: CreateAnswerBody,
  executor: DbOrTx = db,
): Promise<AnswerDetail> {
  const question = await requirePublishedPost(
    questionId,
    'question',
    MESSAGES.QUESTION_NOT_FOUND,
    executor,
  );
  await assertActiveCommunityMember(authorId, question.communityId, executor);

  if (question.threadState !== 'open') {
    throw conflict(MESSAGES.QUESTION_NOT_OPEN);
  }

  const writeAndIndex = async (tx: DbOrTx): Promise<AnswerDetail> => {
    const created = await insertPost(
      {
        postType: 'answer',
        communityId: question.communityId,
        authorId,
        parentId: questionId,
        title: null,
        body: input.body,
        status: 'published',
        threadState: null,
      },
      tx,
    );
    if (!created) {
      throw new Error('Failed to create answer.');
    }

    await indexContent(created.id, tx);

    const detail = await findAnswerDetailById(created.id, authorId, tx);
    if (!detail) {
      throw new Error('Failed to load created answer.');
    }
    return detail;
  };

  if (executor === db) {
    return db.transaction((tx) => writeAndIndex(tx));
  }
  return writeAndIndex(executor);
}

/** Allows the answer author to edit their own answer when the parent question is not locked (FR-030). */
export async function updateAnswer(
  answerId: string,
  actorUserId: string,
  input: UpdateAnswerBody,
  executor: DbOrTx = db,
): Promise<AnswerDetail> {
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
  assertPostAuthor(answer, actorUserId);
  assertThreadNotLocked(question);

  const updateAndIndex = async (tx: DbOrTx): Promise<AnswerDetail> => {
    await updatePostById(answerId, { body: input.body, editedAt: new Date() }, tx);
    await indexContent(answerId, tx);

    const detail = await findAnswerDetailById(answerId, actorUserId, tx);
    if (!detail) {
      throw notFound(MESSAGES.ANSWER_NOT_FOUND);
    }
    return detail;
  };

  if (executor === db) {
    return db.transaction((tx) => updateAndIndex(tx));
  }
  return updateAndIndex(executor);
}

/** Allows the answer author to soft-delete their own answer and clear its accepted state (FR-030). */
export async function deleteAnswer(
  answerId: string,
  actorUserId: string,
  executor: DbOrTx = db,
): Promise<void> {
  const answer = await requirePublishedPost(
    answerId,
    'answer',
    MESSAGES.ANSWER_NOT_FOUND,
    executor,
  );
  assertPostAuthor(answer, actorUserId);

  await softDeletePostById(answerId, executor);
}

/** Casts or switches a community member's vote (`1` | `-1`) on an answer, rejecting self-votes (FR-029, BR-3). */
export async function voteOnAnswer(
  answerId: string,
  userId: string,
  value: VoteValue,
  executor: DbOrTx = db,
): Promise<AnswerVoteResult> {
  const answer = await requirePublishedPost(
    answerId,
    'answer',
    MESSAGES.ANSWER_NOT_FOUND,
    executor,
  );
  await requirePublishedParentQuestion(answer.parentId, MESSAGES.ANSWER_NOT_FOUND, executor);

  if (answer.authorId === userId) {
    throw forbidden(MESSAGES.ANSWER_SELF_VOTE_FORBIDDEN);
  }

  await assertActiveCommunityMember(userId, answer.communityId, executor);

  try {
    await upsertAnswerVote(answerId, userId, value, executor);
  } catch (err) {
    const pgErr = extractPgError(err);
    if (pgErr?.code === '23514') {
      if (pgErr.constraint === 'ck_answer_vote_no_self_vote') {
        throw forbidden(MESSAGES.ANSWER_SELF_VOTE_FORBIDDEN);
      }
      if (pgErr.constraint === 'ck_answer_vote_target_answer') {
        throw notFound(MESSAGES.ANSWER_NOT_FOUND);
      }
    }
    throw err;
  }

  const voteScore = await getAnswerVoteScore(answerId, executor);
  return { answerId, voteScore, userVote: value };
}

/** Removes the current user's vote on an answer and returns the updated score (FR-029). */
export async function removeAnswerVote(
  answerId: string,
  userId: string,
  executor: DbOrTx = db,
): Promise<AnswerVoteResult> {
  const answer = await requirePublishedPost(
    answerId,
    'answer',
    MESSAGES.ANSWER_NOT_FOUND,
    executor,
  );
  await requirePublishedParentQuestion(answer.parentId, MESSAGES.ANSWER_NOT_FOUND, executor);

  const removed = await deleteAnswerVote(answerId, userId, executor);
  if (!removed) {
    throw notFound(MESSAGES.ANSWER_VOTE_NOT_FOUND);
  }

  const voteScore = await getAnswerVoteScore(answerId, executor);
  return { answerId, voteScore, userVote: null };
}

async function applyAcceptAnswer(
  tx: DbOrTx,
  questionId: string,
  actorUserId: string,
  answerId: string,
): Promise<AcceptedAnswerResult> {
  const question = await lockQuestionForUpdate(questionId, tx);
  if (!question || question.status !== 'published') {
    throw notFound(MESSAGES.QUESTION_NOT_FOUND);
  }
  if (question.authorId !== actorUserId) {
    throw forbidden(MESSAGES.QUESTION_AUTHOR_ONLY);
  }
  assertThreadNotLocked(question);

  const targetAnswer = await findPostContextById(answerId, tx);
  if (
    !targetAnswer ||
    targetAnswer.postType !== 'answer' ||
    targetAnswer.status !== 'published' ||
    targetAnswer.parentId !== questionId
  ) {
    throw notFound(MESSAGES.ANSWER_NOT_FOUND);
  }

  await clearAcceptedAnswerForQuestion(questionId, tx);

  const accepted = await setAnswerAccepted(answerId, questionId, tx);
  if (!accepted) {
    throw notFound(MESSAGES.ANSWER_NOT_FOUND);
  }

  return {
    questionId,
    answerId: accepted.id,
    acceptedAt: accepted.acceptedAt,
  };
}

/** Atomically marks or switches the single accepted answer for a question (question author only, FR-027). */
export async function acceptAnswer(
  questionId: string,
  actorUserId: string,
  answerId: string,
  executor: DbOrTx = db,
): Promise<AcceptedAnswerResult> {
  if (executor === db) {
    return db.transaction((tx) => applyAcceptAnswer(tx, questionId, actorUserId, answerId));
  }
  return applyAcceptAnswer(executor, questionId, actorUserId, answerId);
}

async function applyUnacceptAnswer(
  tx: DbOrTx,
  questionId: string,
  actorUserId: string,
): Promise<void> {
  const question = await lockQuestionForUpdate(questionId, tx);
  if (!question || question.status !== 'published') {
    throw notFound(MESSAGES.QUESTION_NOT_FOUND);
  }
  if (question.authorId !== actorUserId) {
    throw forbidden(MESSAGES.QUESTION_AUTHOR_ONLY);
  }
  assertThreadNotLocked(question);

  await clearAcceptedAnswerForQuestion(questionId, tx);
}

/** Atomically clears the accepted answer for a question (question author only, FR-027). */
export async function unacceptAnswer(
  questionId: string,
  actorUserId: string,
  executor: DbOrTx = db,
): Promise<void> {
  if (executor === db) {
    await db.transaction((tx) => applyUnacceptAnswer(tx, questionId, actorUserId));
    return;
  }
  await applyUnacceptAnswer(executor, questionId, actorUserId);
}
