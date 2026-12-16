import { count, eq } from 'drizzle-orm';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { db } from '../../src/db/index.js';
import { resetDatabase } from '../../src/db/reset.js';
import { appUser } from '../../src/db/schema/auth.js';
import { community, communityMembership } from '../../src/db/schema/community.js';
import { job } from '../../src/db/schema/job.js';
import { answerVote, post } from '../../src/db/schema/post.js';
import { storedFile } from '../../src/db/schema/stored-file.js';
import {
  DEMO_COMMUNITIES,
  DEMO_IDS,
  DEMO_RESOURCES,
  DEMO_USERS,
} from '../../src/db/seed-demo-data.js';
import { seedDemoData } from '../../src/db/seed-demo.js';
import * as geminiIntegration from '../../src/integrations/gemini.js';
import {
  computeSha256Hex,
  matchesMagicBytes,
} from '../../src/modules/resources/file-validation.js';
import { signInAndGetCookie } from '../helpers/auth.helpers.js';

const app = createApp();

describe('Demo Database Reset & Seed Scripts', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await resetDatabase({ cleanupStorage: false });
  });

  it('validates all generated sample resource buffers against magic-byte and checksum rules', () => {
    const published = DEMO_RESOURCES.filter((r) => r.status === 'published');
    expect(published.length).toBe(4);

    for (const resource of published) {
      expect(resource.file).toBeDefined();
      const buffer = resource.file!.buildBuffer();
      expect(buffer.length).toBeGreaterThan(0);
      expect(matchesMagicBytes(buffer, resource.file!.mimeType)).toBe(true);
      expect(computeSha256Hex(buffer)).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('refuses to reset the database in production mode unless explicitly allowed', async () => {
    const originalEnv = env.NODE_ENV;
    (env as { NODE_ENV: 'development' | 'test' | 'production' }).NODE_ENV = 'production';
    try {
      await expect(resetDatabase({ cleanupStorage: false })).rejects.toThrow(
        /Refusing to reset database in production mode/,
      );
    } finally {
      (env as { NODE_ENV: 'development' | 'test' | 'production' }).NODE_ENV = originalEnv;
    }
  });

  it('seeds realistic data, is idempotent across reruns, and resets cleanly', async () => {
    const first = await seedDemoData({ uploadFiles: false, generateEmbeddings: false });
    expect(first.counts).toEqual({
      users: 5,
      communities: 4,
      memberships: 8,
      questions: 6,
      answers: 4,
      comments: 3,
      votes: 5,
      publishedResources: 4,
      draftResources: 1,
    });
    expect(first.storageUploadsSkipped).toBe(true);
    expect(first.embeddingsSkipped).toBe(true);
    expect(first.embeddingJobsEnqueued).toBe(14);

    // Mutate state (switch accepted answer and lock a question) before rerunning without reset.
    await db
      .update(post)
      .set({ acceptedAt: null })
      .where(eq(post.id, DEMO_IDS.answers.avlMentorAccepted));
    await db
      .update(post)
      .set({ acceptedAt: new Date() })
      .where(eq(post.id, DEMO_IDS.answers.avlPeerBenchmarks));
    await db
      .update(post)
      .set({ threadState: 'locked' })
      .where(eq(post.id, DEMO_IDS.questions.avlVsRedBlack));

    const second = await seedDemoData({ uploadFiles: false, generateEmbeddings: false });
    expect(second.users).toEqual(first.users);
    expect(second.communities).toEqual(first.communities);

    const [userCount] = await db.select({ total: count() }).from(appUser);
    const [communityCount] = await db.select({ total: count() }).from(community);
    const [membershipCount] = await db.select({ total: count() }).from(communityMembership);
    const [postCount] = await db.select({ total: count() }).from(post);
    const [voteCount] = await db.select({ total: count() }).from(answerVote);
    const [fileCount] = await db.select({ total: count() }).from(storedFile);
    const [jobCount] = await db.select({ total: count() }).from(job);

    expect(Number(userCount?.total)).toBe(DEMO_USERS.length);
    expect(Number(communityCount?.total)).toBe(DEMO_COMMUNITIES.length);
    expect(Number(membershipCount?.total)).toBe(8);
    expect(Number(postCount?.total)).toBe(18);
    expect(Number(voteCount?.total)).toBe(5);
    expect(Number(fileCount?.total)).toBe(4);
    expect(Number(jobCount?.total)).toBe(14);

    // Verify reset clears all tables and can be run twice safely on empty tables.
    const resetResult = await resetDatabase({ cleanupStorage: false });
    expect(resetResult.clearedTables).toHaveLength(10);

    const [remainingUsers] = await db.select({ total: count() }).from(appUser);
    const [remainingPosts] = await db.select({ total: count() }).from(post);
    expect(Number(remainingUsers?.total)).toBe(0);
    expect(Number(remainingPosts?.total)).toBe(0);

    await expect(resetDatabase({ cleanupStorage: false })).resolves.toMatchObject({
      clearedTables: resetResult.clearedTables,
    });
  });

  it('supports real API login, RBAC, communities, Q&A, resources, and keyword search on seeded data', async () => {
    vi.spyOn(geminiIntegration, 'isGeminiConfigured').mockReturnValue(false);
    await seedDemoData({ uploadFiles: false, generateEmbeddings: false });

    const adminLogin = await signInAndGetCookie(app, 'admin@educonnect.edu', 'Admin1234!');
    expect(adminLogin.res.status).toBe(200);

    const mentorLogin = await signInAndGetCookie(app, 'bilal.mentor@educonnect.edu', 'Mentor1234!');
    expect(mentorLogin.res.status).toBe(200);

    const ayeshaLogin = await signInAndGetCookie(
      app,
      'ayesha.student@educonnect.edu',
      'Student1234!',
    );
    expect(ayeshaLogin.res.status).toBe(200);

    const omarLogin = await signInAndGetCookie(app, 'omar.student@educonnect.edu', 'Student1234!');
    expect(omarLogin.res.status).toBe(200);

    // Suspended demo account is blocked on sign-in.
    const suspendedLogin = await request(app).post('/api/v1/auth/sign-in/email').send({
      email: 'zara.suspended@educonnect.edu',
      password: 'Student1234!',
    });
    expect(suspendedLogin.status).toBe(403);
    expect(suspendedLogin.body.message).toContain('academic integrity');

    // Profile check for admin and peer mentor.
    const adminMe = await request(app).get('/api/v1/users/me').set('Cookie', adminLogin.cookie);
    expect(adminMe.status).toBe(200);
    expect(adminMe.body.data.role).toBe('admin');

    const mentorMe = await request(app).get('/api/v1/users/me').set('Cookie', mentorLogin.cookie);
    expect(mentorMe.status).toBe(200);
    expect(mentorMe.body.data.role).toBe('peer_mentor');

    // Active communities listing and Ayesha's archived community membership.
    const activeCommunities = await request(app)
      .get('/api/v1/communities')
      .set('Cookie', ayeshaLogin.cookie);
    expect(activeCommunities.status).toBe(200);
    expect(activeCommunities.body.data).toHaveLength(3);

    const archivedMine = await request(app)
      .get('/api/v1/communities/me?status=archived')
      .set('Cookie', ayeshaLogin.cookie);
    expect(archivedMine.status).toBe(200);
    expect(archivedMine.body.data).toHaveLength(1);
    expect(archivedMine.body.data[0].code).toBe('CS-100');

    // Seeded Q&A thread has accepted answer first, vote totals, and comments.
    const thread = await request(app)
      .get(`/api/v1/questions/${DEMO_IDS.questions.avlVsRedBlack}`)
      .set('Cookie', ayeshaLogin.cookie);
    expect(thread.status).toBe(200);
    expect(thread.body.data.hasAcceptedAnswer).toBe(true);
    expect(thread.body.data.answers[0].id).toBe(DEMO_IDS.answers.avlMentorAccepted);
    expect(thread.body.data.answers[0].voteScore).toBe(2);
    expect(thread.body.data.comments).toHaveLength(1);

    // Resource filtering & draft privacy.
    const pdfResources = await request(app)
      .get(`/api/v1/communities/${DEMO_IDS.communities.cs201}/resources?type=pdf`)
      .set('Cookie', ayeshaLogin.cookie);
    expect(pdfResources.status).toBe(200);
    expect(pdfResources.body.data).toHaveLength(1);
    expect(pdfResources.body.data[0].id).toBe(DEMO_IDS.resources.cs201TreesPdf);

    const draftAsAuthor = await request(app)
      .get(`/api/v1/resources/${DEMO_IDS.resources.cs201DpDraft}`)
      .set('Cookie', ayeshaLogin.cookie);
    expect(draftAsAuthor.status).toBe(200);
    expect(draftAsAuthor.body.data.status).toBe('awaiting_file');

    const draftAsPeer = await request(app)
      .get(`/api/v1/resources/${DEMO_IDS.resources.cs201DpDraft}`)
      .set('Cookie', omarLogin.cookie);
    expect(draftAsPeer.status).toBe(404);

    // Keyword fallback search finds seeded questions, answers, and published resources (not drafts/comments).
    const search = await request(app).get('/api/v1/search?q=AVL').set('Cookie', ayeshaLogin.cookie);
    expect(search.status).toBe(200);
    expect(search.body.data.mode).toBe('keyword_fallback');
    expect(search.body.data.items.length).toBeGreaterThanOrEqual(3);
  });
});
