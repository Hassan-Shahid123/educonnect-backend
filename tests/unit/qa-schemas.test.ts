import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  MAX_POST_BODY_LENGTH,
  MAX_POST_TITLE_LENGTH,
  MIN_POST_TITLE_LENGTH,
} from '../../src/constants/limits.js';
import {
  acceptAnswerBodySchema,
  answerIdParamsSchema,
  castVoteBodySchema,
  commentIdParamsSchema,
  createAnswerBodySchema,
  createCommentBodySchema,
  createQuestionBodySchema,
  listQuestionsQuerySchema,
  questionIdParamsSchema,
  updateAnswerBodySchema,
  updateCommentBodySchema,
  updateQuestionBodySchema,
  updateThreadStateBodySchema,
} from '../../src/modules/qa/qa.schemas.js';

const VALID_UUID = '11111111-1111-4111-8111-111111111111';

describe('qa.schemas', () => {
  describe('UUID param schemas', () => {
    it('accepts valid UUIDs and rejects malformed or missing IDs', () => {
      expect(questionIdParamsSchema.parse({ questionId: VALID_UUID })).toEqual({
        questionId: VALID_UUID,
      });
      expect(answerIdParamsSchema.parse({ answerId: VALID_UUID })).toEqual({
        answerId: VALID_UUID,
      });
      expect(commentIdParamsSchema.parse({ commentId: VALID_UUID })).toEqual({
        commentId: VALID_UUID,
      });

      expect(questionIdParamsSchema.safeParse({ questionId: 'bad-id' }).success).toBe(false);
      expect(answerIdParamsSchema.safeParse({}).success).toBe(false);
      expect(commentIdParamsSchema.safeParse({ commentId: '12345' }).success).toBe(false);
    });
  });

  describe('createQuestionBodySchema & updateQuestionBodySchema', () => {
    it('trims valid question titles and bodies', () => {
      expect(
        createQuestionBodySchema.parse({
          title: '  How does B-tree indexing work?  ',
          body: '  Looking for an explanation of page splits.  ',
        }),
      ).toEqual({
        title: 'How does B-tree indexing work?',
        body: 'Looking for an explanation of page splits.',
      });
    });

    it('rejects too-short, too-long, or whitespace-only titles and bodies', () => {
      expect(
        createQuestionBodySchema.safeParse({
          title: 'a'.repeat(MIN_POST_TITLE_LENGTH - 1),
          body: 'Valid body',
        }).success,
      ).toBe(false);
      expect(
        createQuestionBodySchema.safeParse({
          title: '   a   ',
          body: 'Valid body',
        }).success,
      ).toBe(false);
      expect(
        createQuestionBodySchema.safeParse({
          title: 't'.repeat(MAX_POST_TITLE_LENGTH + 1),
          body: 'Valid body',
        }).success,
      ).toBe(false);
      expect(
        createQuestionBodySchema.safeParse({
          title: 'Valid title',
          body: '   ',
        }).success,
      ).toBe(false);
      expect(
        createQuestionBodySchema.safeParse({
          title: 'Valid title',
          body: 'b'.repeat(MAX_POST_BODY_LENGTH + 1),
        }).success,
      ).toBe(false);
    });

    it('rejects empty question updates and accepts partial title or body updates', () => {
      expect(updateQuestionBodySchema.safeParse({}).success).toBe(false);
      expect(updateQuestionBodySchema.parse({ title: '  Updated title  ' })).toEqual({
        title: 'Updated title',
      });
      expect(updateQuestionBodySchema.parse({ body: '  Updated body  ' })).toEqual({
        body: 'Updated body',
      });
    });
  });

  describe('updateThreadStateBodySchema', () => {
    it('accepts open, closed, and locked and rejects unknown states', () => {
      expect(updateThreadStateBodySchema.parse({ threadState: 'open' })).toEqual({
        threadState: 'open',
      });
      expect(updateThreadStateBodySchema.parse({ threadState: 'closed' })).toEqual({
        threadState: 'closed',
      });
      expect(updateThreadStateBodySchema.parse({ threadState: 'locked' })).toEqual({
        threadState: 'locked',
      });
      expect(updateThreadStateBodySchema.safeParse({ threadState: 'archived' }).success).toBe(
        false,
      );
    });
  });

  describe('answer & comment body schemas', () => {
    it('trims valid bodies and rejects empty or oversized bodies', () => {
      for (const schema of [
        createAnswerBodySchema,
        updateAnswerBodySchema,
        createCommentBodySchema,
        updateCommentBodySchema,
      ]) {
        expect(schema.parse({ body: '  Helpful reply  ' })).toEqual({ body: 'Helpful reply' });
        expect(schema.safeParse({ body: '   ' }).success).toBe(false);
        expect(schema.safeParse({ body: 'x'.repeat(MAX_POST_BODY_LENGTH + 1) }).success).toBe(
          false,
        );
      }
    });
  });

  describe('castVoteBodySchema & acceptAnswerBodySchema', () => {
    it('accepts only 1 or -1 for votes and valid UUID for acceptAnswer', () => {
      expect(castVoteBodySchema.parse({ value: 1 })).toEqual({ value: 1 });
      expect(castVoteBodySchema.parse({ value: -1 })).toEqual({ value: -1 });

      for (const invalid of [0, 2, -2, '1', 1.5, null, undefined]) {
        expect(castVoteBodySchema.safeParse({ value: invalid }).success).toBe(false);
      }

      expect(acceptAnswerBodySchema.parse({ answerId: VALID_UUID })).toEqual({
        answerId: VALID_UUID,
      });
      expect(acceptAnswerBodySchema.safeParse({ answerId: 'invalid' }).success).toBe(false);
    });
  });

  describe('listQuestionsQuerySchema', () => {
    it('applies defaults and safely parses unanswered strings and booleans', () => {
      expect(listQuestionsQuerySchema.parse({})).toEqual({
        sort: 'recent',
        unanswered: false,
        page: 1,
        limit: DEFAULT_PAGE_SIZE,
      });

      expect(
        listQuestionsQuerySchema.parse({
          sort: 'votes',
          unanswered: 'true',
          page: '2',
          limit: '10',
        }),
      ).toEqual({
        sort: 'votes',
        unanswered: true,
        page: 2,
        limit: 10,
      });

      expect(listQuestionsQuerySchema.parse({ unanswered: 'false' }).unanswered).toBe(false);
      expect(listQuestionsQuerySchema.parse({ unanswered: true }).unanswered).toBe(true);
      expect(listQuestionsQuerySchema.parse({ unanswered: false }).unanswered).toBe(false);
    });

    it('rejects invalid sort, invalid unanswered strings, and out-of-range pagination', () => {
      expect(listQuestionsQuerySchema.safeParse({ sort: 'popular' }).success).toBe(false);
      expect(listQuestionsQuerySchema.safeParse({ unanswered: 'yes' }).success).toBe(false);
      expect(listQuestionsQuerySchema.safeParse({ page: '0' }).success).toBe(false);
      expect(listQuestionsQuerySchema.safeParse({ limit: String(MAX_PAGE_SIZE + 1) }).success).toBe(
        false,
      );
    });
  });
});
