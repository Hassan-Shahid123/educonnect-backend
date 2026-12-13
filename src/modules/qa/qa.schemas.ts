import { z } from 'zod';
import {
  MAX_POST_BODY_LENGTH,
  MAX_POST_TITLE_LENGTH,
  MIN_POST_BODY_LENGTH,
  MIN_POST_TITLE_LENGTH,
} from '../../constants/limits.js';
import { THREAD_STATES } from '../../db/schema/post.js';
import { paginationQueryFields } from '../../utils/pagination.js';

export const QUESTION_SORTS = ['recent', 'votes'] as const;
export type QuestionSort = (typeof QUESTION_SORTS)[number];

export const questionIdParamsSchema = z.object({
  questionId: z.uuid('Question ID must be a valid UUID.'),
});

export const answerIdParamsSchema = z.object({
  answerId: z.uuid('Answer ID must be a valid UUID.'),
});

export const commentIdParamsSchema = z.object({
  commentId: z.uuid('Comment ID must be a valid UUID.'),
});

const postTitleSchema = z
  .string()
  .trim()
  .min(MIN_POST_TITLE_LENGTH, `Title must be at least ${MIN_POST_TITLE_LENGTH} characters.`)
  .max(MAX_POST_TITLE_LENGTH, `Title must be ${MAX_POST_TITLE_LENGTH} characters or fewer.`);

const postBodySchema = z
  .string()
  .trim()
  .min(MIN_POST_BODY_LENGTH, `Body must be at least ${MIN_POST_BODY_LENGTH} character.`)
  .max(MAX_POST_BODY_LENGTH, `Body must be ${MAX_POST_BODY_LENGTH} characters or fewer.`);

export const createQuestionBodySchema = z.object({
  title: postTitleSchema,
  body: postBodySchema,
});

export const updateQuestionBodySchema = z
  .object({
    title: postTitleSchema.optional(),
    body: postBodySchema.optional(),
  })
  .refine((data) => data.title !== undefined || data.body !== undefined, {
    message: 'At least one field (title or body) must be provided.',
  });

export const updateThreadStateBodySchema = z.object({
  threadState: z.enum(THREAD_STATES),
});

export const createAnswerBodySchema = z.object({
  body: postBodySchema,
});

export const updateAnswerBodySchema = z.object({
  body: postBodySchema,
});

export const createCommentBodySchema = z.object({
  body: postBodySchema,
});

export const updateCommentBodySchema = z.object({
  body: postBodySchema,
});

export const castVoteBodySchema = z.object({
  value: z.union([z.literal(1), z.literal(-1)], {
    error: 'Vote value must be 1 (upvote) or -1 (downvote).',
  }),
});

export const acceptAnswerBodySchema = z.object({
  answerId: z.uuid('Answer ID must be a valid UUID.'),
});

const unansweredQuerySchema = z
  .union([z.boolean(), z.enum(['true', 'false'])])
  .transform((value) => (typeof value === 'boolean' ? value : value === 'true'))
  .default(false);

export const listQuestionsQuerySchema = z.object({
  sort: z.enum(QUESTION_SORTS).default('recent'),
  unanswered: unansweredQuerySchema,
  ...paginationQueryFields,
});

export type QuestionIdParams = z.infer<typeof questionIdParamsSchema>;
export type AnswerIdParams = z.infer<typeof answerIdParamsSchema>;
export type CommentIdParams = z.infer<typeof commentIdParamsSchema>;
export type CreateQuestionBody = z.infer<typeof createQuestionBodySchema>;
export type UpdateQuestionBody = z.infer<typeof updateQuestionBodySchema>;
export type UpdateThreadStateBody = z.infer<typeof updateThreadStateBodySchema>;
export type CreateAnswerBody = z.infer<typeof createAnswerBodySchema>;
export type UpdateAnswerBody = z.infer<typeof updateAnswerBodySchema>;
export type CreateCommentBody = z.infer<typeof createCommentBodySchema>;
export type UpdateCommentBody = z.infer<typeof updateCommentBodySchema>;
export type CastVoteBody = z.infer<typeof castVoteBodySchema>;
export type AcceptAnswerBody = z.infer<typeof acceptAnswerBodySchema>;
export type ListQuestionsQuery = z.infer<typeof listQuestionsQuerySchema>;
