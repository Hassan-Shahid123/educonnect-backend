import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { ERROR_CODES } from '../../src/constants/error-codes.js';
import { MESSAGES } from '../../src/constants/messages.js';
import { closeDb, db } from '../../src/db/index.js';
import { answerVote } from '../../src/db/schema/post.js';
import { extractPgError } from '../../src/utils/pg-error.js';
import { setupQaFixture } from '../helpers/qa.helpers.js';

const app = createApp();
const MISSING_UUID = '11111111-1111-4111-8111-111111111111';

describe('Phase 4: Academic Q&A Integration', () => {
  beforeEach(async () => {
    await db.execute(sql`TRUNCATE TABLE job, answer_vote, post, community, app_user CASCADE`);
  });

  afterAll(async () => {
    await db.execute(sql`TRUNCATE TABLE job, answer_vote, post, community, app_user CASCADE`);
    await closeDb();
  });

  describe('Auth, Membership & Archived Community Guards (FR-022, BR-2, NFR-16)', () => {
    it('enforces 401 unauthenticated, 403 non-member/archived write guards, and allows authenticated reads', async () => {
      const fx = await setupQaFixture(app);

      // Unauthenticated requests -> 401
      expect(
        (await request(app).get(`/api/v1/communities/${fx.communityId}/questions`)).status,
      ).toBe(401);
      expect(
        (
          await request(app)
            .post(`/api/v1/communities/${fx.communityId}/questions`)
            .send({ title: 'Valid title', body: 'Valid body' })
        ).status,
      ).toBe(401);
      expect((await request(app).get(`/api/v1/questions/${MISSING_UUID}`)).status).toBe(401);
      expect(
        (await request(app).post(`/api/v1/questions/${MISSING_UUID}/answers`).send({ body: 'Hi' }))
          .status,
      ).toBe(401);
      expect(
        (await request(app).put(`/api/v1/answers/${MISSING_UUID}/vote`).send({ value: 1 })).status,
      ).toBe(401);
      expect(
        (await request(app).patch(`/api/v1/comments/${MISSING_UUID}`).send({ body: 'Edit' }))
          .status,
      ).toBe(401);

      // Author creates a question and responder posts an answer
      const qRes = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/questions`)
        .set('Cookie', fx.authorCookie)
        .send({
          title: 'How does quicksort pivot selection work?',
          body: 'Explain Lomuto vs Hoare.',
        });
      expect(qRes.status).toBe(201);
      const questionId = qRes.body.data.id as string;

      const aRes = await request(app)
        .post(`/api/v1/questions/${questionId}/answers`)
        .set('Cookie', fx.responderCookie)
        .send({ body: 'Hoare partitioning performs fewer swaps on average.' });
      expect(aRes.status).toBe(201);
      const answerId = aRes.body.data.id as string;

      // Non-member can read community questions and thread detail
      const listRes = await request(app)
        .get(`/api/v1/communities/${fx.communityId}/questions`)
        .set('Cookie', fx.outsiderCookie);
      expect(listRes.status).toBe(200);
      expect(listRes.body.data).toHaveLength(1);

      const detailRes = await request(app)
        .get(`/api/v1/questions/${questionId}`)
        .set('Cookie', fx.outsiderCookie);
      expect(detailRes.status).toBe(200);
      expect(detailRes.body.data.answers).toHaveLength(1);

      // Non-member blocked from posting questions, answers, comments, and votes (403)
      const outsiderQuestion = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/questions`)
        .set('Cookie', fx.outsiderCookie)
        .send({ title: 'Outsider question title', body: 'Should be blocked' });
      expect(outsiderQuestion.status).toBe(403);
      expect(outsiderQuestion.body.error.message).toBe(MESSAGES.COMMUNITY_MEMBERSHIP_REQUIRED);

      const outsiderAnswer = await request(app)
        .post(`/api/v1/questions/${questionId}/answers`)
        .set('Cookie', fx.outsiderCookie)
        .send({ body: 'Blocked answer' });
      expect(outsiderAnswer.status).toBe(403);
      expect(outsiderAnswer.body.error.message).toBe(MESSAGES.COMMUNITY_MEMBERSHIP_REQUIRED);

      const outsiderQComment = await request(app)
        .post(`/api/v1/questions/${questionId}/comments`)
        .set('Cookie', fx.outsiderCookie)
        .send({ body: 'Blocked question comment' });
      expect(outsiderQComment.status).toBe(403);

      const outsiderAComment = await request(app)
        .post(`/api/v1/answers/${answerId}/comments`)
        .set('Cookie', fx.outsiderCookie)
        .send({ body: 'Blocked answer comment' });
      expect(outsiderAComment.status).toBe(403);

      const outsiderVote = await request(app)
        .put(`/api/v1/answers/${answerId}/vote`)
        .set('Cookie', fx.outsiderCookie)
        .send({ value: 1 });
      expect(outsiderVote.status).toBe(403);
      expect(outsiderVote.body.error.message).toBe(MESSAGES.COMMUNITY_MEMBERSHIP_REQUIRED);

      // Missing resources return 404
      expect(
        (
          await request(app)
            .get(`/api/v1/communities/${MISSING_UUID}/questions`)
            .set('Cookie', fx.authorCookie)
        ).status,
      ).toBe(404);
      expect(
        (await request(app).get(`/api/v1/questions/${MISSING_UUID}`).set('Cookie', fx.authorCookie))
          .status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .patch(`/api/v1/answers/${MISSING_UUID}`)
            .set('Cookie', fx.authorCookie)
            .send({ body: 'Updated' })
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .delete(`/api/v1/comments/${MISSING_UUID}`)
            .set('Cookie', fx.authorCookie)
        ).status,
      ).toBe(404);

      // Archiving community blocks joined members from new Q&A writes (403)
      await request(app)
        .patch(`/api/v1/admin/communities/${fx.communityId}/archive`)
        .set('Cookie', fx.adminCookie);

      const archivedQuestion = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/questions`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'Archived community post', body: 'Should fail' });
      expect(archivedQuestion.status).toBe(403);
      expect(archivedQuestion.body.error.message).toBe(MESSAGES.COMMUNITY_ARCHIVED_POST);

      const archivedAnswer = await request(app)
        .post(`/api/v1/questions/${questionId}/answers`)
        .set('Cookie', fx.responderCookie)
        .send({ body: 'Should fail' });
      expect(archivedAnswer.status).toBe(403);
      expect(archivedAnswer.body.error.message).toBe(MESSAGES.COMMUNITY_ARCHIVED_POST);

      const archivedVote = await request(app)
        .put(`/api/v1/answers/${answerId}/vote`)
        .set('Cookie', fx.authorCookie)
        .send({ value: 1 });
      expect(archivedVote.status).toBe(403);
      expect(archivedVote.body.error.message).toBe(MESSAGES.COMMUNITY_ARCHIVED_POST);
    });
  });

  describe('Question Lifecycle, Sort, Filter & Pagination (FR-025, FR-030)', () => {
    it('supports create, validation, author edit/soft-delete, sort=recent|votes, unanswered filter, and pagination', async () => {
      const fx = await setupQaFixture(app);

      // Validation errors -> 400
      const badCreate = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/questions`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'Hi', body: '' });
      expect(badCreate.status).toBe(400);
      expect(badCreate.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      // Create 3 questions
      const q1Res = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/questions`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'Question One: Binary Heap Complexity', body: 'Why is build-heap O(n)?' });
      expect(q1Res.status).toBe(201);
      expect(q1Res.body.data.isEdited).toBe(false);
      expect(q1Res.body.data.editedAt).toBeNull();
      expect(q1Res.body.data.threadState).toBe('open');
      const q1Id = q1Res.body.data.id as string;

      const q2Res = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/questions`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'Question Two: Dijkstra Negative Edges', body: 'Why does Dijkstra fail?' });
      const q2Id = q2Res.body.data.id as string;

      const q3Res = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/questions`)
        .set('Cookie', fx.authorCookie)
        .send({
          title: 'Question Three: Unanswered DP Question',
          body: 'Memoization vs tabulation',
        });
      const q3Id = q3Res.body.data.id as string;

      // Author edits q1 -> editedAt & isEdited set; non-author blocked (403)
      const nonAuthorEdit = await request(app)
        .patch(`/api/v1/questions/${q1Id}`)
        .set('Cookie', fx.responderCookie)
        .send({ title: 'Hijacked title' });
      expect(nonAuthorEdit.status).toBe(403);

      const editRes = await request(app)
        .patch(`/api/v1/questions/${q1Id}`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'Question One: Build-Heap O(n) Proof' });
      expect(editRes.status).toBe(200);
      expect(editRes.body.data.title).toBe('Question One: Build-Heap O(n) Proof');
      expect(editRes.body.data.isEdited).toBe(true);
      expect(editRes.body.data.editedAt).toBeTruthy();

      // Answer q1 (with +1 vote) and q2 (with -1 vote); leave q3 unanswered
      const q1Answer = await request(app)
        .post(`/api/v1/questions/${q1Id}/answers`)
        .set('Cookie', fx.responderCookie)
        .send({ body: 'Because most nodes are near the leaves.' });
      const q1AnswerId = q1Answer.body.data.id as string;

      await request(app)
        .put(`/api/v1/answers/${q1AnswerId}/vote`)
        .set('Cookie', fx.authorCookie)
        .send({ value: 1 });

      const q2Answer = await request(app)
        .post(`/api/v1/questions/${q2Id}/answers`)
        .set('Cookie', fx.responderCookie)
        .send({ body: 'Greedy relaxation assumes non-negative weights.' });
      const q2AnswerId = q2Answer.body.data.id as string;

      await request(app)
        .put(`/api/v1/answers/${q2AnswerId}/vote`)
        .set('Cookie', fx.authorCookie)
        .send({ value: -1 });

      // sort=recent -> q3, q2, q1
      const recentRes = await request(app)
        .get(`/api/v1/communities/${fx.communityId}/questions?sort=recent`)
        .set('Cookie', fx.authorCookie);
      expect(recentRes.status).toBe(200);
      expect(recentRes.body.data.map((q: { id: string }) => q.id)).toEqual([q3Id, q2Id, q1Id]);
      expect(recentRes.body.meta).toEqual({ page: 1, limit: 20, total: 3 });

      // sort=votes -> q1 (+1), q3 (0), q2 (-1)
      const votesRes = await request(app)
        .get(`/api/v1/communities/${fx.communityId}/questions?sort=votes`)
        .set('Cookie', fx.authorCookie);
      expect(votesRes.status).toBe(200);
      expect(votesRes.body.data.map((q: { id: string }) => q.id)).toEqual([q1Id, q3Id, q2Id]);
      expect(votesRes.body.data[0].voteScore).toBe(1);
      expect(votesRes.body.data[0].answerCount).toBe(1);

      // unanswered=true -> only q3
      const unansweredRes = await request(app)
        .get(`/api/v1/communities/${fx.communityId}/questions?unanswered=true`)
        .set('Cookie', fx.authorCookie);
      expect(unansweredRes.status).toBe(200);
      expect(unansweredRes.body.data.map((q: { id: string }) => q.id)).toEqual([q3Id]);
      expect(unansweredRes.body.meta.total).toBe(1);

      // Pagination (page=2, limit=2)
      const page2Res = await request(app)
        .get(`/api/v1/communities/${fx.communityId}/questions?sort=recent&page=2&limit=2`)
        .set('Cookie', fx.authorCookie);
      expect(page2Res.status).toBe(200);
      expect(page2Res.body.data).toHaveLength(1);
      expect(page2Res.body.meta).toEqual({ page: 2, limit: 2, total: 3 });

      // Non-author cannot delete q1; author soft-deletes q1 -> hidden from list, detail & child routes 404
      expect(
        (await request(app).delete(`/api/v1/questions/${q1Id}`).set('Cookie', fx.responderCookie))
          .status,
      ).toBe(403);

      const delRes = await request(app)
        .delete(`/api/v1/questions/${q1Id}`)
        .set('Cookie', fx.authorCookie);
      expect(delRes.status).toBe(204);

      expect(
        (await request(app).get(`/api/v1/questions/${q1Id}`).set('Cookie', fx.authorCookie)).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .put(`/api/v1/answers/${q1AnswerId}/vote`)
            .set('Cookie', fx.authorCookie)
            .send({ value: 1 })
        ).status,
      ).toBe(404);
    });
  });

  describe('Answers, Comments & Thread State Rules (FR-026, FR-030)', () => {
    it('supports answer/comment CRUD and enforces closed vs locked thread states', async () => {
      const fx = await setupQaFixture(app);

      const qRes = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/questions`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'How do red-black trees rebalance?', body: 'Rotations and recoloring.' });
      const questionId = qRes.body.data.id as string;

      const aRes = await request(app)
        .post(`/api/v1/questions/${questionId}/answers`)
        .set('Cookie', fx.responderCookie)
        .send({ body: 'Initial answer body.' });
      expect(aRes.status).toBe(201);
      const answerId = aRes.body.data.id as string;

      // Comments on question and answer
      const qCommentRes = await request(app)
        .post(`/api/v1/questions/${questionId}/comments`)
        .set('Cookie', fx.responderCookie)
        .send({ body: 'Could you clarify insertion vs deletion?' });
      expect(qCommentRes.status).toBe(201);
      const qCommentId = qCommentRes.body.data.id as string;

      const aCommentRes = await request(app)
        .post(`/api/v1/answers/${answerId}/comments`)
        .set('Cookie', fx.authorCookie)
        .send({ body: 'Thanks, could you add a complexity note?' });
      expect(aCommentRes.status).toBe(201);
      const aCommentId = aCommentRes.body.data.id as string;

      // Edit own answer & comment; reject non-author edit/delete
      expect(
        (
          await request(app)
            .patch(`/api/v1/answers/${answerId}`)
            .set('Cookie', fx.authorCookie)
            .send({ body: 'Unauthorized edit' })
        ).status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .patch(`/api/v1/comments/${aCommentId}`)
            .set('Cookie', fx.responderCookie)
            .send({ body: 'Unauthorized edit' })
        ).status,
      ).toBe(403);

      const editedAnswer = await request(app)
        .patch(`/api/v1/answers/${answerId}`)
        .set('Cookie', fx.responderCookie)
        .send({ body: 'Updated answer with O(log n) guarantee.' });
      expect(editedAnswer.status).toBe(200);
      expect(editedAnswer.body.data.isEdited).toBe(true);

      const editedComment = await request(app)
        .patch(`/api/v1/comments/${aCommentId}`)
        .set('Cookie', fx.authorCookie)
        .send({ body: 'Thanks! Edited comment.' });
      expect(editedComment.status).toBe(200);
      expect(editedComment.body.data.isEdited).toBe(true);

      // Author closes question: new answers -> 409, comments -> 201
      const closeRes = await request(app)
        .patch(`/api/v1/questions/${questionId}/state`)
        .set('Cookie', fx.authorCookie)
        .send({ threadState: 'closed' });
      expect(closeRes.status).toBe(200);
      expect(closeRes.body.data).toEqual({ id: questionId, threadState: 'closed' });

      const closedAnswer = await request(app)
        .post(`/api/v1/questions/${questionId}/answers`)
        .set('Cookie', fx.responderCookie)
        .send({ body: 'Should be blocked on closed thread' });
      expect(closedAnswer.status).toBe(409);
      expect(closedAnswer.body.error.message).toBe(MESSAGES.QUESTION_NOT_OPEN);

      const closedComment = await request(app)
        .post(`/api/v1/questions/${questionId}/comments`)
        .set('Cookie', fx.authorCookie)
        .send({ body: 'Clarifying comment still allowed on closed thread' });
      expect(closedComment.status).toBe(201);

      // Author cannot lock; non-author cannot change state
      expect(
        (
          await request(app)
            .patch(`/api/v1/questions/${questionId}/state`)
            .set('Cookie', fx.authorCookie)
            .send({ threadState: 'locked' })
        ).status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .patch(`/api/v1/questions/${questionId}/state`)
            .set('Cookie', fx.responderCookie)
            .send({ threadState: 'open' })
        ).status,
      ).toBe(403);

      // Admin locks question: answers, comments, edits, and acceptance all -> 409; author cannot unlock
      const lockRes = await request(app)
        .patch(`/api/v1/questions/${questionId}/state`)
        .set('Cookie', fx.adminCookie)
        .send({ threadState: 'locked' });
      expect(lockRes.status).toBe(200);

      expect(
        (
          await request(app)
            .post(`/api/v1/questions/${questionId}/answers`)
            .set('Cookie', fx.responderCookie)
            .send({ body: 'Blocked' })
        ).status,
      ).toBe(409);
      expect(
        (
          await request(app)
            .post(`/api/v1/questions/${questionId}/comments`)
            .set('Cookie', fx.authorCookie)
            .send({ body: 'Blocked' })
        ).status,
      ).toBe(409);
      expect(
        (
          await request(app)
            .post(`/api/v1/answers/${answerId}/comments`)
            .set('Cookie', fx.authorCookie)
            .send({ body: 'Blocked' })
        ).status,
      ).toBe(409);
      expect(
        (
          await request(app)
            .patch(`/api/v1/questions/${questionId}`)
            .set('Cookie', fx.authorCookie)
            .send({ body: 'Blocked edit' })
        ).status,
      ).toBe(409);
      expect(
        (
          await request(app)
            .patch(`/api/v1/answers/${answerId}`)
            .set('Cookie', fx.responderCookie)
            .send({ body: 'Blocked edit' })
        ).status,
      ).toBe(409);
      expect(
        (
          await request(app)
            .patch(`/api/v1/comments/${aCommentId}`)
            .set('Cookie', fx.authorCookie)
            .send({ body: 'Blocked edit' })
        ).status,
      ).toBe(409);
      expect(
        (
          await request(app)
            .put(`/api/v1/questions/${questionId}/accepted-answer`)
            .set('Cookie', fx.authorCookie)
            .send({ answerId })
        ).status,
      ).toBe(409);
      expect(
        (
          await request(app)
            .patch(`/api/v1/questions/${questionId}/state`)
            .set('Cookie', fx.authorCookie)
            .send({ threadState: 'open' })
        ).status,
      ).toBe(403);

      // Admin unlocks; soft-deleting comment removes it from thread detail
      expect(
        (
          await request(app)
            .patch(`/api/v1/questions/${questionId}/state`)
            .set('Cookie', fx.adminCookie)
            .send({ threadState: 'open' })
        ).status,
      ).toBe(200);

      expect(
        (
          await request(app)
            .delete(`/api/v1/comments/${qCommentId}`)
            .set('Cookie', fx.responderCookie)
        ).status,
      ).toBe(204);

      const threadRes = await request(app)
        .get(`/api/v1/questions/${questionId}`)
        .set('Cookie', fx.authorCookie);
      expect(threadRes.status).toBe(200);
      expect(threadRes.body.data.comments).toHaveLength(1);
      expect(threadRes.body.data.answers[0].comments).toHaveLength(1);
    });
  });

  describe('Answer Voting, Self-Vote Rejection & DB Trigger (FR-029, BR-3, NFR-26)', () => {
    it('casts, switches, removes votes, rejects self-votes, and enforces DB trigger integrity', async () => {
      const fx = await setupQaFixture(app);

      // Join outsider as a third voting member
      await request(app)
        .post(`/api/v1/communities/${fx.communityId}/membership`)
        .set('Cookie', fx.outsiderCookie);

      const qRes = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/questions`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'Difference between BFS and DFS?', body: 'Queue vs stack traversal.' });
      const questionId = qRes.body.data.id as string;

      const aRes = await request(app)
        .post(`/api/v1/questions/${questionId}/answers`)
        .set('Cookie', fx.responderCookie)
        .send({ body: 'BFS finds shortest path in unweighted graphs.' });
      const answerId = aRes.body.data.id as string;

      // Self-vote rejected via API (403)
      const selfVote = await request(app)
        .put(`/api/v1/answers/${answerId}/vote`)
        .set('Cookie', fx.responderCookie)
        .send({ value: 1 });
      expect(selfVote.status).toBe(403);
      expect(selfVote.body.error.message).toBe(MESSAGES.ANSWER_SELF_VOTE_FORBIDDEN);

      // Cast +1, repeat +1 idempotently, switch to -1, second voter casts +1
      const up = await request(app)
        .put(`/api/v1/answers/${answerId}/vote`)
        .set('Cookie', fx.authorCookie)
        .send({ value: 1 });
      expect(up.status).toBe(200);
      expect(up.body.data).toEqual({ answerId, voteScore: 1, userVote: 1 });

      const repeatUp = await request(app)
        .put(`/api/v1/answers/${answerId}/vote`)
        .set('Cookie', fx.authorCookie)
        .send({ value: 1 });
      expect(repeatUp.body.data).toEqual({ answerId, voteScore: 1, userVote: 1 });

      const down = await request(app)
        .put(`/api/v1/answers/${answerId}/vote`)
        .set('Cookie', fx.authorCookie)
        .send({ value: -1 });
      expect(down.body.data).toEqual({ answerId, voteScore: -1, userVote: -1 });

      const secondVote = await request(app)
        .put(`/api/v1/answers/${answerId}/vote`)
        .set('Cookie', fx.outsiderCookie)
        .send({ value: 1 });
      expect(secondVote.body.data).toEqual({ answerId, voteScore: 0, userVote: 1 });

      // Thread detail reflects viewer's own userVote
      const threadRes = await request(app)
        .get(`/api/v1/questions/${questionId}`)
        .set('Cookie', fx.authorCookie);
      expect(threadRes.body.data.answers[0].voteScore).toBe(0);
      expect(threadRes.body.data.answers[0].userVote).toBe(-1);

      // Remove vote -> 200 with updated score; second remove -> 404
      const removeRes = await request(app)
        .delete(`/api/v1/answers/${answerId}/vote`)
        .set('Cookie', fx.authorCookie);
      expect(removeRes.status).toBe(200);
      expect(removeRes.body.data).toEqual({ answerId, voteScore: 1, userVote: null });

      const removeAgain = await request(app)
        .delete(`/api/v1/answers/${answerId}/vote`)
        .set('Cookie', fx.authorCookie);
      expect(removeAgain.status).toBe(404);
      expect(removeAgain.body.error.message).toBe(MESSAGES.ANSWER_VOTE_NOT_FOUND);

      // Direct DB trigger checks (bypassing service layer)
      let selfVoteErr: unknown;
      try {
        await db.insert(answerVote).values({ postId: answerId, userId: fx.responderId, value: 1 });
      } catch (err) {
        selfVoteErr = err;
      }
      expect(extractPgError(selfVoteErr)).toMatchObject({
        code: '23514',
        constraint: 'ck_answer_vote_no_self_vote',
      });

      let questionVoteErr: unknown;
      try {
        await db
          .insert(answerVote)
          .values({ postId: questionId, userId: fx.responderId, value: 1 });
      } catch (err) {
        questionVoteErr = err;
      }
      expect(extractPgError(questionVoteErr)).toMatchObject({
        code: '23514',
        constraint: 'ck_answer_vote_target_answer',
      });
    });
  });

  describe('Single Accepted Answer Selection (FR-027)', () => {
    it('allows only question author to accept, atomically switch, unaccept, and recover after soft-delete', async () => {
      const fx = await setupQaFixture(app);

      const q1Res = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/questions`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'Best approach for topological sort?', body: 'Kahn vs DFS.' });
      const q1Id = q1Res.body.data.id as string;

      const q2Res = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/questions`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'Second unrelated question title', body: 'Another topic.' });
      const q2Id = q2Res.body.data.id as string;

      const a1Res = await request(app)
        .post(`/api/v1/questions/${q1Id}/answers`)
        .set('Cookie', fx.responderCookie)
        .send({ body: 'Answer 1: Kahn algorithm with in-degree queue.' });
      const a1Id = a1Res.body.data.id as string;

      const a2Res = await request(app)
        .post(`/api/v1/questions/${q1Id}/answers`)
        .set('Cookie', fx.responderCookie)
        .send({ body: 'Answer 2: Post-order DFS reversed.' });
      const a2Id = a2Res.body.data.id as string;

      const otherAnswerRes = await request(app)
        .post(`/api/v1/questions/${q2Id}/answers`)
        .set('Cookie', fx.responderCookie)
        .send({ body: 'Belongs to question 2.' });
      const otherAnswerId = otherAnswerRes.body.data.id as string;

      // Non-author (responder & admin) cannot accept or unaccept -> 403
      expect(
        (
          await request(app)
            .put(`/api/v1/questions/${q1Id}/accepted-answer`)
            .set('Cookie', fx.responderCookie)
            .send({ answerId: a1Id })
        ).status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .put(`/api/v1/questions/${q1Id}/accepted-answer`)
            .set('Cookie', fx.adminCookie)
            .send({ answerId: a1Id })
        ).status,
      ).toBe(403);

      // Cross-question answerId -> 404
      expect(
        (
          await request(app)
            .put(`/api/v1/questions/${q1Id}/accepted-answer`)
            .set('Cookie', fx.authorCookie)
            .send({ answerId: otherAnswerId })
        ).status,
      ).toBe(404);

      // Upvote a1 so we can also verify accepted answer sorts above higher-voted answers
      await request(app)
        .put(`/api/v1/answers/${a1Id}/vote`)
        .set('Cookie', fx.authorCookie)
        .send({ value: 1 });

      // Accept a2 -> a2 appears first despite a1 having higher voteScore
      const acceptA2 = await request(app)
        .put(`/api/v1/questions/${q1Id}/accepted-answer`)
        .set('Cookie', fx.authorCookie)
        .send({ answerId: a2Id });
      expect(acceptA2.status).toBe(200);
      expect(acceptA2.body.data.answerId).toBe(a2Id);
      expect(acceptA2.body.data.acceptedAt).toBeTruthy();

      const threadAfterA2 = await request(app)
        .get(`/api/v1/questions/${q1Id}`)
        .set('Cookie', fx.authorCookie);
      expect(threadAfterA2.body.data.hasAcceptedAnswer).toBe(true);
      expect(threadAfterA2.body.data.answers.map((a: { id: string }) => a.id)).toEqual([
        a2Id,
        a1Id,
      ]);
      expect(threadAfterA2.body.data.answers[0].isAccepted).toBe(true);
      expect(threadAfterA2.body.data.answers[1].isAccepted).toBe(false);

      // Switch accepted answer to a1 -> atomically unaccepts a2
      const acceptA1 = await request(app)
        .put(`/api/v1/questions/${q1Id}/accepted-answer`)
        .set('Cookie', fx.authorCookie)
        .send({ answerId: a1Id });
      expect(acceptA1.status).toBe(200);

      const threadAfterSwitch = await request(app)
        .get(`/api/v1/questions/${q1Id}`)
        .set('Cookie', fx.authorCookie);
      expect(
        threadAfterSwitch.body.data.answers.filter((a: { isAccepted: boolean }) => a.isAccepted),
      ).toHaveLength(1);
      expect(threadAfterSwitch.body.data.answers[0].id).toBe(a1Id);

      // Soft-deleting the accepted answer clears acceptance so a2 can be accepted again
      expect(
        (await request(app).delete(`/api/v1/answers/${a1Id}`).set('Cookie', fx.responderCookie))
          .status,
      ).toBe(204);

      expect(
        (
          await request(app)
            .put(`/api/v1/questions/${q1Id}/accepted-answer`)
            .set('Cookie', fx.authorCookie)
            .send({ answerId: a2Id })
        ).status,
      ).toBe(200);

      // Unaccept idempotently -> 204
      expect(
        (
          await request(app)
            .delete(`/api/v1/questions/${q1Id}/accepted-answer`)
            .set('Cookie', fx.authorCookie)
        ).status,
      ).toBe(204);
      expect(
        (
          await request(app)
            .delete(`/api/v1/questions/${q1Id}/accepted-answer`)
            .set('Cookie', fx.authorCookie)
        ).status,
      ).toBe(204);

      const finalThread = await request(app)
        .get(`/api/v1/questions/${q1Id}`)
        .set('Cookie', fx.authorCookie);
      expect(finalThread.body.data.hasAcceptedAnswer).toBe(false);
    });
  });
});
