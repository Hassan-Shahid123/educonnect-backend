import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as GeminiModule from '../../src/integrations/gemini.js';

const { mockIsGeminiConfigured, mockGenerateEmbedding } = vi.hoisted(() => ({
  mockIsGeminiConfigured: vi.fn<() => boolean>(() => true),
  mockGenerateEmbedding: vi.fn(),
}));

vi.mock('../../src/integrations/gemini.js', async () => {
  const actual = await vi.importActual<typeof GeminiModule>('../../src/integrations/gemini.js');
  return {
    ...actual,
    isGeminiConfigured: mockIsGeminiConfigured,
    generateEmbedding: mockGenerateEmbedding,
  };
});

import { createApp } from '../../src/app.js';
import { ERROR_CODES } from '../../src/constants/error-codes.js';
import {
  DAILY_AI_REQUEST_LIMIT,
  EMBEDDING_DIMENSIONS,
  SEARCH_SNIPPET_MAX_LENGTH,
} from '../../src/constants/limits.js';
import { MESSAGES } from '../../src/constants/messages.js';
import { closeDb, db } from '../../src/db/index.js';
import { appUser } from '../../src/db/schema/auth.js';
import { job } from '../../src/db/schema/job.js';
import { post } from '../../src/db/schema/post.js';
import { reclaimStaleRunningJobs } from '../../src/jobs/job.repository.js';
import { drainPendingJobs } from '../../src/jobs/job.runner.js';
import { indexContent, searchJobHandlers } from '../../src/modules/search/embedding.service.js';
import { serviceUnavailable } from '../../src/utils/app-error.js';
import { setupQaFixture } from '../helpers/qa.helpers.js';

const app = createApp();
const MISSING_UUID = '11111111-1111-4111-8111-111111111111';

/** Builds a deterministic 768-dim L2-normalized topic vector for offline pgvector testing. */
function makeUnitVector(weights: Record<number, number>): number[] {
  const raw = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, index) => weights[index] ?? 0);
  const norm = Math.hypot(...raw);
  return raw.map((value) => value / norm);
}

/** Deterministic topic mapper used by mocked Gemini embeddings in search ranking tests. */
function embedTextDeterministically(text: string): { values: number[]; model: string } {
  const lower = text.toLowerCase();
  if (lower.includes('avl') || lower.includes('tree') || lower.includes('rotation')) {
    return { values: makeUnitVector({ 0: 0.98, 1: 0.2 }), model: 'gemini-embedding-001' };
  }
  if (lower.includes('balance') || lower.includes('bst')) {
    return { values: makeUnitVector({ 0: 0.85, 1: 0.52 }), model: 'gemini-embedding-001' };
  }
  if (lower.includes('quicksort') || lower.includes('pivot') || lower.includes('sort')) {
    return { values: makeUnitVector({ 1: 0.99, 0: 0.1 }), model: 'gemini-embedding-001' };
  }
  if (lower.includes('sql') || lower.includes('index') || lower.includes('database')) {
    return { values: makeUnitVector({ 2: 1 }), model: 'gemini-embedding-001' };
  }
  return { values: makeUnitVector({ 3: 1 }), model: 'gemini-embedding-001' };
}

describe('Phase 5: Semantic Search, Embeddings & Keyword Fallback Integration', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mockIsGeminiConfigured.mockReturnValue(true);
    mockGenerateEmbedding.mockImplementation(async (text: string) =>
      embedTextDeterministically(text),
    );
    await db.execute(sql`TRUNCATE TABLE job, answer_vote, post, community, app_user CASCADE`);
  });

  afterAll(async () => {
    await db.execute(sql`TRUNCATE TABLE job, answer_vote, post, community, app_user CASCADE`);
    await closeDb();
  });

  describe('Auth & Query Validation (NFR-16)', () => {
    it('returns 401 when unauthenticated, 400 on invalid query params, and 404 on unknown communityId', async () => {
      const fx = await setupQaFixture(app);

      expect((await request(app).get('/api/v1/search?q=trees')).status).toBe(401);

      const missingQ = await request(app).get('/api/v1/search').set('Cookie', fx.authorCookie);
      expect(missingQ.status).toBe(400);
      expect(missingQ.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const shortQ = await request(app).get('/api/v1/search?q=a').set('Cookie', fx.authorCookie);
      expect(shortQ.status).toBe(400);

      const commentType = await request(app)
        .get('/api/v1/search?q=trees&type=comment')
        .set('Cookie', fx.authorCookie);
      expect(commentType.status).toBe(400);

      const badCommunity = await request(app)
        .get('/api/v1/search?q=trees&communityId=not-a-uuid')
        .set('Cookie', fx.authorCookie);
      expect(badCommunity.status).toBe(400);

      const missingCommunity = await request(app)
        .get(`/api/v1/search?q=trees&communityId=${MISSING_UUID}`)
        .set('Cookie', fx.authorCookie);
      expect(missingCommunity.status).toBe(404);
      expect(missingCommunity.body.error.message).toBe(MESSAGES.COMMUNITY_NOT_FOUND);
    });
  });

  describe('Async Embedding Queue, Coalescing, Retries & PII Stripping (NFR-7, FR-042, FR-039)', () => {
    it('enqueues embed_content on Q&A create/edit (not comments), strips PII, retries failures, and skips removed posts', async () => {
      const fx = await setupQaFixture(app);

      const qRes = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/questions`)
        .set('Cookie', fx.authorCookie)
        .send({
          title: 'How do AVL tree rotations work?',
          body: 'Email me at alice@nu.edu.pk or call 0300-1234567 for rotation diagrams.',
        });
      expect(qRes.status).toBe(201);
      const questionId = qRes.body.data.id as string;

      // Rapid edit before worker runs should coalesce with existing pending job
      const editRes = await request(app)
        .patch(`/api/v1/questions/${questionId}`)
        .set('Cookie', fx.authorCookie)
        .send({
          body: 'Updated: email alice@nu.edu.pk or 0300-1234567 about AVL tree balancing.',
        });
      expect(editRes.status).toBe(200);

      const pendingAfterEdit = await db.select().from(job).where(eq(job.status, 'pending'));
      expect(pendingAfterEdit).toHaveLength(1);

      // Creating an answer enqueues a job; creating a comment does NOT
      const aRes = await request(app)
        .post(`/api/v1/questions/${questionId}/answers`)
        .set('Cookie', fx.responderCookie)
        .send({ body: 'Left-right rotation restores AVL balance factor.' });
      expect(aRes.status).toBe(201);
      const answerId = aRes.body.data.id as string;

      const cRes = await request(app)
        .post(`/api/v1/questions/${questionId}/comments`)
        .set('Cookie', fx.authorCookie)
        .send({ body: 'Thanks for the quick note!' });
      expect(cRes.status).toBe(201);

      const allPending = await db.select().from(job).where(eq(job.status, 'pending'));
      expect(allPending).toHaveLength(2);

      // Drain jobs and verify PII was stripped before reaching Gemini
      const processed = await drainPendingJobs(searchJobHandlers);
      expect(processed).toBe(2);
      expect(mockGenerateEmbedding).toHaveBeenCalledTimes(2);

      const firstSentText = mockGenerateEmbedding.mock.calls[0]?.[0] as string;
      expect(firstSentText).toContain('[redacted-email]');
      expect(firstSentText).toContain('[redacted-phone]');
      expect(firstSentText).not.toContain('alice@nu.edu.pk');
      expect(firstSentText).not.toContain('0300-1234567');

      const [embeddedQuestion] = await db
        .select({ embedding: post.embedding, embeddingModel: post.embeddingModel })
        .from(post)
        .where(eq(post.id, questionId));
      expect(embeddedQuestion?.embedding).toHaveLength(EMBEDDING_DIMENSIONS);
      expect(embeddedQuestion?.embeddingModel).toBe('gemini-embedding-001');

      // Transient Gemini error -> retry with backoff -> succeed on retry
      mockGenerateEmbedding.mockRejectedValueOnce(serviceUnavailable('Temporary Gemini outage'));
      await indexContent(answerId);
      await drainPendingJobs(searchJobHandlers);

      const [retriedJob] = await db
        .select()
        .from(job)
        .where(sql`${job.payload}->>'postId' = ${answerId} AND ${job.status} = 'pending'`);
      expect(retriedJob?.attempts).toBe(1);
      expect(retriedJob?.lastError).toContain('Temporary Gemini outage');
      expect(retriedJob!.runAfter.getTime()).toBeGreaterThan(Date.now());

      // Make retried job immediately due and re-drain -> completes
      await db
        .update(job)
        .set({ runAfter: new Date(Date.now() - 1000) })
        .where(eq(job.id, retriedJob!.id));
      await drainPendingJobs(searchJobHandlers);

      const [completedRetry] = await db.select().from(job).where(eq(job.id, retriedJob!.id));
      expect(completedRetry?.status).toBe('completed');
      expect(completedRetry?.completedAt).not.toBeNull();

      // Reclaim stale running job after worker interruption
      const [staleRow] = await db
        .insert(job)
        .values({
          jobType: 'embed_content',
          payload: { postId: answerId },
          status: 'running',
          attempts: 1,
          maxAttempts: 3,
          startedAt: new Date(Date.now() - 10 * 60 * 1000),
        })
        .returning();
      const reclaimed = await reclaimStaleRunningJobs(5);
      expect(reclaimed).toBe(1);

      const [reclaimedRow] = await db.select().from(job).where(eq(job.id, staleRow!.id));
      expect(reclaimedRow?.status).toBe('pending');

      // Exhaust max_attempts -> permanently failed
      await db.update(job).set({ attempts: 2, maxAttempts: 3 }).where(eq(job.id, staleRow!.id));
      mockGenerateEmbedding.mockRejectedValueOnce(serviceUnavailable('Hard failure'));
      await drainPendingJobs(searchJobHandlers);

      const [failedRow] = await db.select().from(job).where(eq(job.id, staleRow!.id));
      expect(failedRow?.status).toBe('failed');
      expect(failedRow?.completedAt).not.toBeNull();

      // Soft-deleting a post before its queued job runs skips Gemini
      const delQuestionRes = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/questions`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'Will be deleted before indexing', body: 'Temporary body' });
      const deletedQuestionId = delQuestionRes.body.data.id as string;

      await request(app)
        .delete(`/api/v1/questions/${deletedQuestionId}`)
        .set('Cookie', fx.authorCookie);

      mockGenerateEmbedding.mockClear();
      await drainPendingJobs(searchJobHandlers);
      expect(mockGenerateEmbedding).not.toHaveBeenCalled();
    });
  });

  describe('Semantic Search Ranking, Filters, Pagination & FR-039 Exclusions (FR-032, FR-039)', () => {
    it('ranks published questions, answers, and resources by similarity, respects filters, and excludes removed/orphaned/comment posts', async () => {
      const fx = await setupQaFixture(app);

      // Create a second course community (DB-301) and join author
      const dbCommRes = await request(app)
        .post('/api/v1/admin/communities')
        .set('Cookie', fx.adminCookie)
        .send({
          code: 'DB-301',
          name: 'Database Systems',
          description: 'Relational databases and indexing.',
        });
      const dbCommunityId = dbCommRes.body.data.id as string;
      await request(app)
        .post(`/api/v1/communities/${dbCommunityId}/membership`)
        .set('Cookie', fx.authorCookie);

      // 1. Primary AVL question in CS-201 (with long body to verify snippet truncation)
      const longBody = `AVL tree rotation guide: ${'balance '.repeat(45)}height invariants.`;
      const avlQ = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/questions`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'How do AVL tree rotations work?', body: longBody });
      const avlQuestionId = avlQ.body.data.id as string;

      // 2. Answer to AVL question (should include parentTitle)
      const avlA = await request(app)
        .post(`/api/v1/questions/${avlQuestionId}/answers`)
        .set('Cookie', fx.responderCookie)
        .send({ body: 'A BST balance factor outside [-1, 1] triggers a rotation.' });
      const avlAnswerId = avlA.body.data.id as string;

      // 3. Comment on AVL question (must NEVER appear in search)
      await request(app)
        .post(`/api/v1/questions/${avlQuestionId}/comments`)
        .set('Cookie', fx.authorCookie)
        .send({ body: 'AVL tree comment should be excluded.' });

      // 4. Published resource in CS-201 + awaiting_file resource (excluded)
      const [publishedResource] = await db
        .insert(post)
        .values({
          postType: 'resource',
          communityId: fx.communityId,
          authorId: fx.authorId,
          parentId: null,
          title: 'AVL Tree Rotation Cheat Sheet',
          body: 'Visual guide to AVL tree single and double rotations.',
          status: 'published',
        })
        .returning();
      await indexContent(publishedResource!.id);

      const [awaitingResource] = await db
        .insert(post)
        .values({
          postType: 'resource',
          communityId: fx.communityId,
          authorId: fx.authorId,
          parentId: null,
          title: 'Unfinished AVL Tree Upload',
          body: 'AVL tree draft awaiting file upload.',
          status: 'awaiting_file',
        })
        .returning();
      await indexContent(awaitingResource!.id);

      // 5. Question in DB-301 (different community & topic)
      const sqlQ = await request(app)
        .post(`/api/v1/communities/${dbCommunityId}/questions`)
        .set('Cookie', fx.authorCookie)
        .send({
          title: 'How do PostgreSQL SQL GIN indexes work?',
          body: 'Explaining inverted index postings lists in database systems.',
        });
      const sqlQuestionId = sqlQ.body.data.id as string;

      // 6. Removed question + its published child answer (orphaned answer -> excluded per FR-039!)
      const doomedQ = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/questions`)
        .set('Cookie', fx.authorCookie)
        .send({
          title: 'Removed AVL tree question',
          body: 'AVL tree content that will be removed.',
        });
      const doomedQuestionId = doomedQ.body.data.id as string;

      const orphanedA = await request(app)
        .post(`/api/v1/questions/${doomedQuestionId}/answers`)
        .set('Cookie', fx.responderCookie)
        .send({ body: 'Orphaned AVL tree answer under a removed question.' });
      const orphanedAnswerId = orphanedA.body.data.id as string;

      // Drain embeddings while doomedQ is still published so doomedQ & orphanedA even have vectors!
      await drainPendingJobs(searchJobHandlers);

      // Now soft-delete doomedQ -> both doomedQ and orphanedA must be excluded from search!
      await request(app)
        .delete(`/api/v1/questions/${doomedQuestionId}`)
        .set('Cookie', fx.authorCookie);

      // Semantic search for AVL trees across all communities
      const res = await request(app)
        .get('/api/v1/search?q=AVL+tree+rotations')
        .set('Cookie', fx.outsiderCookie);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.mode).toBe('semantic');
      expect(res.body.data.fallbackReason).toBeNull();
      expect(res.body.data.notice).toBeNull();
      expect(res.body.data.aiQuota).toEqual({
        limit: DAILY_AI_REQUEST_LIMIT,
        used: 1,
        remaining: DAILY_AI_REQUEST_LIMIT - 1,
      });

      const returnedIds = (res.body.data.items as Array<{ id: string }>).map((item) => item.id);
      expect(returnedIds).toContain(avlQuestionId);
      expect(returnedIds).toContain(avlAnswerId);
      expect(returnedIds).toContain(publishedResource!.id);
      expect(returnedIds).not.toContain(doomedQuestionId);
      expect(returnedIds).not.toContain(orphanedAnswerId);
      expect(returnedIds).not.toContain(awaitingResource!.id);
      expect(returnedIds).not.toContain(sqlQuestionId);
      expect(res.body.meta.total).toBe(3);

      // Verify snippet truncation on long question body & parentTitle on answer
      const questionHit = (
        res.body.data.items as Array<{ id: string; snippet: string; score: number }>
      ).find((item) => item.id === avlQuestionId);
      expect(questionHit?.snippet.length).toBeLessThanOrEqual(SEARCH_SNIPPET_MAX_LENGTH);
      expect(questionHit?.snippet.endsWith('...')).toBe(true);

      const answerHit = (
        res.body.data.items as Array<{
          id: string;
          parentId: string | null;
          parentTitle: string | null;
        }>
      ).find((item) => item.id === avlAnswerId);
      expect(answerHit?.parentId).toBe(avlQuestionId);
      expect(answerHit?.parentTitle).toBe('How do AVL tree rotations work?');

      // Filter by type=resource
      const resourceOnly = await request(app)
        .get('/api/v1/search?q=AVL+tree&type=resource')
        .set('Cookie', fx.outsiderCookie);
      expect(resourceOnly.status).toBe(200);
      expect(resourceOnly.body.data.items).toHaveLength(1);
      expect(resourceOnly.body.data.items[0].id).toBe(publishedResource!.id);

      // Filter by communityId (DB-301) for SQL query
      const dbOnly = await request(app)
        .get(`/api/v1/search?q=SQL+GIN+index&communityId=${dbCommunityId}`)
        .set('Cookie', fx.outsiderCookie);
      expect(dbOnly.status).toBe(200);
      expect(dbOnly.body.data.items).toHaveLength(1);
      expect(dbOnly.body.data.items[0].id).toBe(sqlQuestionId);

      // Pagination check
      const page1 = await request(app)
        .get('/api/v1/search?q=AVL+tree&page=1&limit=2')
        .set('Cookie', fx.outsiderCookie);
      expect(page1.body.data.items).toHaveLength(2);
      expect(page1.body.meta).toEqual({ page: 1, limit: 2, total: 3 });

      const page2 = await request(app)
        .get('/api/v1/search?q=AVL+tree&page=2&limit=2')
        .set('Cookie', fx.outsiderCookie);
      expect(page2.body.data.items).toHaveLength(1);
      expect(page2.body.meta).toEqual({ page: 2, limit: 2, total: 3 });

      // Keyword fallback ALSO excludes removed/orphaned/awaiting/comment posts (FR-039)
      mockIsGeminiConfigured.mockReturnValue(false);
      const kwRes = await request(app)
        .get('/api/v1/search?q=AVL+tree')
        .set('Cookie', fx.outsiderCookie);
      expect(kwRes.status).toBe(200);
      const kwIds = (kwRes.body.data.items as Array<{ id: string }>).map((item) => item.id);
      expect(kwIds).toContain(avlQuestionId);
      expect(kwIds).toContain(publishedResource!.id);
      expect(kwIds).not.toContain(doomedQuestionId);
      expect(kwIds).not.toContain(orphanedAnswerId);
      expect(kwIds).not.toContain(awaitingResource!.id);
    });
  });

  describe('Daily 50-Request AI Quota & Transparent Keyword Fallback (FR-040, BR-10)', () => {
    it('falls back without burning quota when Gemini is unconfigured or errors, enforces 50/day limit, and resets on a new UTC day', async () => {
      const fx = await setupQaFixture(app);

      const qRes = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/questions`)
        .set('Cookie', fx.authorCookie)
        .send({
          title: 'Understanding Quicksort Partitioning',
          body: 'Comparing Lomuto and Hoare partitioning for quicksort pivots.',
        });
      const questionId = qRes.body.data.id as string;
      await drainPendingJobs(searchJobHandlers);

      // 1. Unconfigured Gemini -> keyword fallback, quota stays 0
      mockIsGeminiConfigured.mockReturnValue(false);
      const unconfiguredRes = await request(app)
        .get('/api/v1/search?q=quicksort+partitioning')
        .set('Cookie', fx.outsiderCookie);

      expect(unconfiguredRes.status).toBe(200);
      expect(unconfiguredRes.body.data.mode).toBe('keyword_fallback');
      expect(unconfiguredRes.body.data.fallbackReason).toBe('ai_unavailable');
      expect(unconfiguredRes.body.data.notice).toBe(MESSAGES.SEARCH_FALLBACK_UNAVAILABLE);
      expect(unconfiguredRes.body.data.aiQuota).toEqual({
        limit: DAILY_AI_REQUEST_LIMIT,
        used: 0,
        remaining: DAILY_AI_REQUEST_LIMIT,
      });
      expect(unconfiguredRes.body.data.items[0].id).toBe(questionId);

      // 2. Runtime Gemini error -> keyword fallback AND quota refunded to 0
      mockIsGeminiConfigured.mockReturnValue(true);
      mockGenerateEmbedding.mockRejectedValueOnce(serviceUnavailable('Gemini 503'));

      const runtimeErrRes = await request(app)
        .get('/api/v1/search?q=quicksort+partitioning')
        .set('Cookie', fx.outsiderCookie);

      expect(runtimeErrRes.status).toBe(200);
      expect(runtimeErrRes.body.data.mode).toBe('keyword_fallback');
      expect(runtimeErrRes.body.data.fallbackReason).toBe('ai_unavailable');
      expect(runtimeErrRes.body.data.notice).toBe(MESSAGES.SEARCH_FALLBACK_UNAVAILABLE);
      expect(runtimeErrRes.body.data.aiQuota).toEqual({
        limit: DAILY_AI_REQUEST_LIMIT,
        used: 0,
        remaining: DAILY_AI_REQUEST_LIMIT,
      });
      expect(runtimeErrRes.body.data.items[0].id).toBe(questionId);

      // 3. Daily 50-request quota reached -> skips Gemini and falls back with quota_exceeded
      await db.execute(sql`
        UPDATE app_user
        SET ai_request_count = ${DAILY_AI_REQUEST_LIMIT},
            ai_count_date = (now() AT TIME ZONE 'UTC')::date
        WHERE id = ${fx.outsiderId}
      `);
      mockGenerateEmbedding.mockClear();

      const quotaRes = await request(app)
        .get('/api/v1/search?q=quicksort')
        .set('Cookie', fx.outsiderCookie);

      expect(quotaRes.status).toBe(200);
      expect(mockGenerateEmbedding).not.toHaveBeenCalled();
      expect(quotaRes.body.data.mode).toBe('keyword_fallback');
      expect(quotaRes.body.data.fallbackReason).toBe('quota_exceeded');
      expect(quotaRes.body.data.notice).toBe(MESSAGES.SEARCH_FALLBACK_QUOTA_EXCEEDED);
      expect(quotaRes.body.data.aiQuota).toEqual({
        limit: DAILY_AI_REQUEST_LIMIT,
        used: DAILY_AI_REQUEST_LIMIT,
        remaining: 0,
      });
      expect(quotaRes.body.data.items[0].id).toBe(questionId);

      // 4. New UTC day resets daily counter to 1 and runs semantic search again
      await db.execute(sql`
        UPDATE app_user
        SET ai_request_count = ${DAILY_AI_REQUEST_LIMIT},
            ai_count_date = ((now() AT TIME ZONE 'UTC')::date - 1)
        WHERE id = ${fx.outsiderId}
      `);

      const nextDayRes = await request(app)
        .get('/api/v1/search?q=quicksort')
        .set('Cookie', fx.outsiderCookie);

      expect(nextDayRes.status).toBe(200);
      expect(nextDayRes.body.data.mode).toBe('semantic');
      expect(nextDayRes.body.data.fallbackReason).toBeNull();
      expect(nextDayRes.body.data.aiQuota).toEqual({
        limit: DAILY_AI_REQUEST_LIMIT,
        used: 1,
        remaining: DAILY_AI_REQUEST_LIMIT - 1,
      });

      const [updatedUser] = await db
        .select({ aiRequestCount: appUser.aiRequestCount })
        .from(appUser)
        .where(eq(appUser.id, fx.outsiderId));
      expect(updatedUser?.aiRequestCount).toBe(1);
    });
  });
});
