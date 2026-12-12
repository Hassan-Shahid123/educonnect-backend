import { sql } from 'drizzle-orm';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { ERROR_CODES } from '../../src/constants/error-codes.js';
import { MESSAGES } from '../../src/constants/messages.js';
import { closeDb, db } from '../../src/db/index.js';
import { seedAdmin } from '../../src/db/seed.js';
import { getAuth, requireAuth } from '../../src/middleware/auth.middleware.js';
import {
  getCommunityContext,
  requireCommunityMember,
} from '../../src/middleware/community-member.middleware.js';
import { errorMiddleware } from '../../src/middleware/error.middleware.js';
import { sendSuccess } from '../../src/utils/api-response.js';
import { signInAndGetCookie, signUpAndGetCookie } from '../helpers/auth.helpers.js';

const app = createApp();
const MISSING_COMMUNITY_ID = '11111111-1111-4111-8111-111111111111';

function createGuardedTestApp() {
  const guardedApp = express();
  guardedApp.use(express.json());
  guardedApp.post(
    '/test/communities/:communityId/posts',
    requireAuth,
    requireCommunityMember,
    (_req, res) => {
      const { user } = getAuth(res);
      const community = getCommunityContext(res);
      sendSuccess(res, { userId: user.id, community });
    },
  );
  guardedApp.use(errorMiddleware);
  return guardedApp;
}

async function setupActors() {
  await seedAdmin({
    email: 'admin@educonnect.edu',
    password: 'AdminPassword123!',
    name: 'Platform Admin',
  });
  const admin = await signInAndGetCookie(app, 'admin@educonnect.edu', 'AdminPassword123!');

  const student = await signUpAndGetCookie(app, {
    name: 'Alice Student',
    email: 'alice@educonnect.edu',
    password: 'Password123!',
    role: 'student',
  });

  const mentor = await signUpAndGetCookie(app, {
    name: 'Bob Mentor',
    email: 'bob@educonnect.edu',
    password: 'Password123!',
    role: 'peer_mentor',
  });

  return {
    adminCookie: admin.cookie,
    studentCookie: student.cookie,
    studentId: student.res.body.user.id as string,
    mentorCookie: mentor.cookie,
    mentorId: mentor.res.body.user.id as string,
  };
}

describe('Phase 3: Course Communities Integration', () => {
  beforeEach(async () => {
    await db.execute(sql`TRUNCATE TABLE community, app_user CASCADE`);
  });

  afterAll(async () => {
    await db.execute(sql`TRUNCATE TABLE community, app_user CASCADE`);
    await closeDb();
  });

  describe('Admin Community Management & RBAC (FR-024, NFR-16)', () => {
    it('enforces 401/403 RBAC across admin community endpoints', async () => {
      const { studentCookie, mentorCookie } = await setupActors();

      // Unauthenticated -> 401
      expect((await request(app).get('/api/v1/admin/communities')).status).toBe(401);
      expect(
        (
          await request(app)
            .post('/api/v1/admin/communities')
            .send({ code: 'CS-101', name: 'Intro to CS' })
        ).status,
      ).toBe(401);
      expect(
        (
          await request(app)
            .patch(`/api/v1/admin/communities/${MISSING_COMMUNITY_ID}`)
            .send({ name: 'Updated' })
        ).status,
      ).toBe(401);
      expect(
        (await request(app).patch(`/api/v1/admin/communities/${MISSING_COMMUNITY_ID}/archive`))
          .status,
      ).toBe(401);

      // Student and Peer Mentor -> 403
      for (const cookie of [studentCookie, mentorCookie]) {
        const listRes = await request(app).get('/api/v1/admin/communities').set('Cookie', cookie);
        expect(listRes.status).toBe(403);
        expect(listRes.body.error.code).toBe(ERROR_CODES.FORBIDDEN);

        const createRes = await request(app)
          .post('/api/v1/admin/communities')
          .set('Cookie', cookie)
          .send({ code: 'CS-101', name: 'Intro to CS' });
        expect(createRes.status).toBe(403);

        const editRes = await request(app)
          .patch(`/api/v1/admin/communities/${MISSING_COMMUNITY_ID}`)
          .set('Cookie', cookie)
          .send({ name: 'Updated' });
        expect(editRes.status).toBe(403);

        const archiveRes = await request(app)
          .patch(`/api/v1/admin/communities/${MISSING_COMMUNITY_ID}/archive`)
          .set('Cookie', cookie);
        expect(archiveRes.status).toBe(403);
      }
    });

    it('allows admins to create, edit, list, and archive communities while rejecting duplicate codes', async () => {
      const { adminCookie } = await setupActors();

      // Create community (normalizes code to uppercase)
      const createRes = await request(app)
        .post('/api/v1/admin/communities')
        .set('Cookie', adminCookie)
        .send({
          code: '  cs-101  ',
          name: '  Introduction to Computer Science  ',
          description: '  Foundations of computing  ',
        });
      expect(createRes.status).toBe(201);
      expect(createRes.body.data).toMatchObject({
        id: expect.any(String),
        code: 'CS-101',
        name: 'Introduction to Computer Science',
        description: 'Foundations of computing',
        status: 'active',
      });
      const cs101Id = createRes.body.data.id as string;

      // Duplicate code (case-insensitive) -> 409 CONFLICT
      const dupCreate = await request(app)
        .post('/api/v1/admin/communities')
        .set('Cookie', adminCookie)
        .send({ code: 'cs-101', name: 'Duplicate CS' });
      expect(dupCreate.status).toBe(409);
      expect(dupCreate.body.error).toMatchObject({
        code: ERROR_CODES.CONFLICT,
        message: MESSAGES.COMMUNITY_CODE_CONFLICT,
      });

      // Create second community
      const createSecond = await request(app)
        .post('/api/v1/admin/communities')
        .set('Cookie', adminCookie)
        .send({ code: 'MATH-201', name: 'Linear Algebra' });
      expect(createSecond.status).toBe(201);
      const mathId = createSecond.body.data.id as string;

      // Edit community (update name, code, and clear description to null)
      const editRes = await request(app)
        .patch(`/api/v1/admin/communities/${cs101Id}`)
        .set('Cookie', adminCookie)
        .send({ code: 'cs-102', name: 'Data Structures', description: null });
      expect(editRes.status).toBe(200);
      expect(editRes.body.data).toMatchObject({
        id: cs101Id,
        code: 'CS-102',
        name: 'Data Structures',
        description: null,
        status: 'active',
      });

      // Edit to duplicate code -> 409 CONFLICT
      const dupEdit = await request(app)
        .patch(`/api/v1/admin/communities/${mathId}`)
        .set('Cookie', adminCookie)
        .send({ code: 'cs-102' });
      expect(dupEdit.status).toBe(409);
      expect(dupEdit.body.error.message).toBe(MESSAGES.COMMUNITY_CODE_CONFLICT);

      // Validation errors -> 400; missing ID -> 404
      expect(
        (
          await request(app)
            .patch(`/api/v1/admin/communities/${cs101Id}`)
            .set('Cookie', adminCookie)
            .send({})
        ).status,
      ).toBe(400);
      expect(
        (
          await request(app)
            .patch('/api/v1/admin/communities/not-a-uuid')
            .set('Cookie', adminCookie)
            .send({ name: 'Valid' })
        ).status,
      ).toBe(400);
      expect(
        (
          await request(app)
            .patch(`/api/v1/admin/communities/${MISSING_COMMUNITY_ID}`)
            .set('Cookie', adminCookie)
            .send({ name: 'Valid' })
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .patch(`/api/v1/admin/communities/${MISSING_COMMUNITY_ID}/archive`)
            .set('Cookie', adminCookie)
        ).status,
      ).toBe(404);

      // Archive community (idempotent)
      const archiveRes = await request(app)
        .patch(`/api/v1/admin/communities/${mathId}/archive`)
        .set('Cookie', adminCookie);
      expect(archiveRes.status).toBe(200);
      expect(archiveRes.body.data.status).toBe('archived');

      const archiveAgain = await request(app)
        .patch(`/api/v1/admin/communities/${mathId}/archive`)
        .set('Cookie', adminCookie);
      expect(archiveAgain.status).toBe(200);
      expect(archiveAgain.body.data.status).toBe('archived');

      // Duplicate code against an archived community is still rejected (uq_community_code)
      const dupArchived = await request(app)
        .post('/api/v1/admin/communities')
        .set('Cookie', adminCookie)
        .send({ code: 'math-201', name: 'New Linear Algebra' });
      expect(dupArchived.status).toBe(409);
      expect(dupArchived.body.error.message).toBe(MESSAGES.COMMUNITY_CODE_CONFLICT);

      // Admin list supports active, archived, and all status filters
      const allList = await request(app)
        .get('/api/v1/admin/communities')
        .set('Cookie', adminCookie);
      expect(allList.status).toBe(200);
      expect(allList.body.meta).toEqual({ page: 1, limit: 20, total: 2 });

      const archivedList = await request(app)
        .get('/api/v1/admin/communities?status=archived')
        .set('Cookie', adminCookie);
      expect(archivedList.status).toBe(200);
      expect(archivedList.body.data).toHaveLength(1);
      expect(archivedList.body.data[0].code).toBe('MATH-201');
    });
  });

  describe('Browse, Search & Community Detail (FR-018)', () => {
    it('lists/searches active communities with member counts, escapes wildcards, paginates, and returns detail', async () => {
      const { adminCookie, studentCookie, mentorCookie } = await setupActors();

      // Unauthenticated browse -> 401
      expect((await request(app).get('/api/v1/communities')).status).toBe(401);

      const cs101 = (
        await request(app).post('/api/v1/admin/communities').set('Cookie', adminCookie).send({
          code: 'CS-101',
          name: 'Algorithms & 100% Proof Techniques',
          description: 'Core algorithms',
        })
      ).body.data.id as string;

      const phys101 = (
        await request(app).post('/api/v1/admin/communities').set('Cookie', adminCookie).send({
          code: 'PHYS-101',
          name: 'Classical Mechanics',
          description: 'Newtonian physics',
        })
      ).body.data.id as string;

      const archivedId = (
        await request(app)
          .post('/api/v1/admin/communities')
          .set('Cookie', adminCookie)
          .send({ code: 'HIST-100', name: 'Archived History' })
      ).body.data.id as string;
      await request(app)
        .patch(`/api/v1/admin/communities/${archivedId}/archive`)
        .set('Cookie', adminCookie);

      // Mentor joins CS-101 so memberCount = 1 while student isMember = false
      await request(app)
        .post(`/api/v1/communities/${cs101}/membership`)
        .set('Cookie', mentorCookie);

      // Student browses active communities (archived excluded)
      const listRes = await request(app).get('/api/v1/communities').set('Cookie', studentCookie);
      expect(listRes.status).toBe(200);
      expect(listRes.body.meta).toEqual({ page: 1, limit: 20, total: 2 });
      expect(listRes.body.data).toEqual([
        expect.objectContaining({
          id: cs101,
          code: 'CS-101',
          description: 'Core algorithms',
          memberCount: 1,
          isMember: false,
        }),
        expect.objectContaining({
          id: phys101,
          code: 'PHYS-101',
          description: 'Newtonian physics',
          memberCount: 0,
          isMember: false,
        }),
      ]);

      // Search by course code (case-insensitive)
      const codeSearch = await request(app)
        .get('/api/v1/communities?search=phys')
        .set('Cookie', studentCookie);
      expect(codeSearch.status).toBe(200);
      expect(codeSearch.body.data).toHaveLength(1);
      expect(codeSearch.body.data[0].code).toBe('PHYS-101');

      // Search by literal '%' wildcard is safely escaped (matches only "100%", not all rows)
      const wildcardSearch = await request(app)
        .get('/api/v1/communities?search=100%25')
        .set('Cookie', studentCookie);
      expect(wildcardSearch.status).toBe(200);
      expect(wildcardSearch.body.data).toHaveLength(1);
      expect(wildcardSearch.body.data[0].code).toBe('CS-101');

      // Pagination
      const page2 = await request(app)
        .get('/api/v1/communities?page=2&limit=1')
        .set('Cookie', studentCookie);
      expect(page2.status).toBe(200);
      expect(page2.body.meta).toEqual({ page: 2, limit: 1, total: 2 });
      expect(page2.body.data).toHaveLength(1);
      expect(page2.body.data[0].code).toBe('PHYS-101');

      // Single community detail (including mentor seeing isMember: true and archived detail readable)
      const mentorDetail = await request(app)
        .get(`/api/v1/communities/${cs101}`)
        .set('Cookie', mentorCookie);
      expect(mentorDetail.status).toBe(200);
      expect(mentorDetail.body.data).toMatchObject({
        id: cs101,
        memberCount: 1,
        isMember: true,
      });

      const archivedDetail = await request(app)
        .get(`/api/v1/communities/${archivedId}`)
        .set('Cookie', studentCookie);
      expect(archivedDetail.status).toBe(200);
      expect(archivedDetail.body.data.status).toBe('archived');

      expect(
        (
          await request(app)
            .get(`/api/v1/communities/${MISSING_COMMUNITY_ID}`)
            .set('Cookie', studentCookie)
        ).status,
      ).toBe(404);
    });
  });

  describe('Join, Leave & "My Courses" (FR-019, FR-020)', () => {
    it('supports joining, duplicate/archived rejection, "My Courses" listing, and leaving', async () => {
      const { adminCookie, studentCookie, studentId, mentorCookie } = await setupActors();

      const csId = (
        await request(app)
          .post('/api/v1/admin/communities')
          .set('Cookie', adminCookie)
          .send({ code: 'CS-101', name: 'Intro to CS' })
      ).body.data.id as string;

      const bioId = (
        await request(app)
          .post('/api/v1/admin/communities')
          .set('Cookie', adminCookie)
          .send({ code: 'BIO-101', name: 'General Biology' })
      ).body.data.id as string;

      const archivedId = (
        await request(app)
          .post('/api/v1/admin/communities')
          .set('Cookie', adminCookie)
          .send({ code: 'OLD-101', name: 'Archived Course' })
      ).body.data.id as string;
      await request(app)
        .patch(`/api/v1/admin/communities/${archivedId}/archive`)
        .set('Cookie', adminCookie);

      // Student joins CS-101 and BIO-101
      const joinCs = await request(app)
        .post(`/api/v1/communities/${csId}/membership`)
        .set('Cookie', studentCookie);
      expect(joinCs.status).toBe(201);
      expect(joinCs.body.data).toMatchObject({
        userId: studentId,
        communityId: csId,
        joinedAt: expect.any(String),
      });

      // Duplicate join -> 409 CONFLICT
      const dupJoin = await request(app)
        .post(`/api/v1/communities/${csId}/membership`)
        .set('Cookie', studentCookie);
      expect(dupJoin.status).toBe(409);
      expect(dupJoin.body.error.message).toBe(MESSAGES.COMMUNITY_ALREADY_MEMBER);

      // Joining archived community -> 409 CONFLICT
      const joinArchived = await request(app)
        .post(`/api/v1/communities/${archivedId}/membership`)
        .set('Cookie', studentCookie);
      expect(joinArchived.status).toBe(409);
      expect(joinArchived.body.error.message).toBe(MESSAGES.COMMUNITY_ARCHIVED_JOIN);

      // Joining missing community -> 404 NOT_FOUND
      expect(
        (
          await request(app)
            .post(`/api/v1/communities/${MISSING_COMMUNITY_ID}/membership`)
            .set('Cookie', studentCookie)
        ).status,
      ).toBe(404);

      // Peer Mentor also joins CS-101 -> memberCount becomes 2; Student joins BIO-101
      expect(
        (
          await request(app)
            .post(`/api/v1/communities/${csId}/membership`)
            .set('Cookie', mentorCookie)
        ).status,
      ).toBe(201);
      expect(
        (
          await request(app)
            .post(`/api/v1/communities/${bioId}/membership`)
            .set('Cookie', studentCookie)
        ).status,
      ).toBe(201);

      // Archive BIO-101 after student joined so we verify My Courses status filtering & leaving archived
      await request(app)
        .patch(`/api/v1/admin/communities/${bioId}/archive`)
        .set('Cookie', adminCookie);

      // "My Courses" lists both joined courses with accurate memberCount and joinedAt
      const myAll = await request(app).get('/api/v1/communities/me').set('Cookie', studentCookie);
      expect(myAll.status).toBe(200);
      expect(myAll.body.meta).toEqual({ page: 1, limit: 20, total: 2 });
      expect(myAll.body.data).toEqual([
        expect.objectContaining({
          id: bioId,
          code: 'BIO-101',
          status: 'archived',
          memberCount: 1,
          isMember: true,
          joinedAt: expect.any(String),
        }),
        expect.objectContaining({
          id: csId,
          code: 'CS-101',
          status: 'active',
          memberCount: 2,
          isMember: true,
          joinedAt: expect.any(String),
        }),
      ]);

      const myActive = await request(app)
        .get('/api/v1/communities/me?status=active')
        .set('Cookie', studentCookie);
      expect(myActive.status).toBe(200);
      expect(myActive.body.data).toHaveLength(1);
      expect(myActive.body.data[0].id).toBe(csId);

      // Leave an archived community -> 204
      const leaveArchived = await request(app)
        .delete(`/api/v1/communities/${bioId}/membership`)
        .set('Cookie', studentCookie);
      expect(leaveArchived.status).toBe(204);

      // Leave active community -> 204 and decrements memberCount
      const leaveCs = await request(app)
        .delete(`/api/v1/communities/${csId}/membership`)
        .set('Cookie', studentCookie);
      expect(leaveCs.status).toBe(204);

      const csDetailAfterLeave = await request(app)
        .get(`/api/v1/communities/${csId}`)
        .set('Cookie', studentCookie);
      expect(csDetailAfterLeave.body.data).toMatchObject({
        memberCount: 1,
        isMember: false,
      });

      // Leaving again when not a member -> 404 NOT_FOUND; missing community -> 404
      const leaveNotMember = await request(app)
        .delete(`/api/v1/communities/${csId}/membership`)
        .set('Cookie', studentCookie);
      expect(leaveNotMember.status).toBe(404);
      expect(leaveNotMember.body.error.message).toBe(MESSAGES.COMMUNITY_NOT_MEMBER);

      expect(
        (
          await request(app)
            .delete(`/api/v1/communities/${MISSING_COMMUNITY_ID}/membership`)
            .set('Cookie', studentCookie)
        ).status,
      ).toBe(404);
    });
  });

  describe('requireCommunityMember Guard End-to-End (FR-022, BR-2)', () => {
    it('enforces authentication, membership, and active community status against real sessions and DB rows', async () => {
      const guardedApp = createGuardedTestApp();
      const { adminCookie, studentCookie, studentId } = await setupActors();

      const communityId = (
        await request(app)
          .post('/api/v1/admin/communities')
          .set('Cookie', adminCookie)
          .send({ code: 'CS-301', name: 'Operating Systems' })
      ).body.data.id as string;

      // Unauthenticated -> 401
      expect(
        (await request(guardedApp).post(`/test/communities/${communityId}/posts`)).status,
      ).toBe(401);

      // Invalid UUID -> 400
      expect(
        (
          await request(guardedApp)
            .post('/test/communities/not-a-uuid/posts')
            .set('Cookie', studentCookie)
        ).status,
      ).toBe(400);

      // Missing community -> 404
      expect(
        (
          await request(guardedApp)
            .post(`/test/communities/${MISSING_COMMUNITY_ID}/posts`)
            .set('Cookie', studentCookie)
        ).status,
      ).toBe(404);

      // Non-member student and non-member admin -> 403
      const nonMemberStudent = await request(guardedApp)
        .post(`/test/communities/${communityId}/posts`)
        .set('Cookie', studentCookie);
      expect(nonMemberStudent.status).toBe(403);
      expect(nonMemberStudent.body.error.message).toBe(MESSAGES.COMMUNITY_MEMBERSHIP_REQUIRED);

      const nonMemberAdmin = await request(guardedApp)
        .post(`/test/communities/${communityId}/posts`)
        .set('Cookie', adminCookie);
      expect(nonMemberAdmin.status).toBe(403);

      // Student joins -> 200 with community context attached
      await request(app)
        .post(`/api/v1/communities/${communityId}/membership`)
        .set('Cookie', studentCookie);

      const memberAllowed = await request(guardedApp)
        .post(`/test/communities/${communityId}/posts`)
        .set('Cookie', studentCookie);
      expect(memberAllowed.status).toBe(200);
      expect(memberAllowed.body.data).toEqual({
        userId: studentId,
        community: {
          id: communityId,
          code: 'CS-301',
          name: 'Operating Systems',
          status: 'active',
        },
      });

      // Archiving blocks existing members from posting -> 403
      await request(app)
        .patch(`/api/v1/admin/communities/${communityId}/archive`)
        .set('Cookie', adminCookie);

      const archivedBlocked = await request(guardedApp)
        .post(`/test/communities/${communityId}/posts`)
        .set('Cookie', studentCookie);
      expect(archivedBlocked.status).toBe(403);
      expect(archivedBlocked.body.error.message).toBe(MESSAGES.COMMUNITY_ARCHIVED_POST);

      // Leaving another active community revokes posting access -> 403
      const activeId = (
        await request(app)
          .post('/api/v1/admin/communities')
          .set('Cookie', adminCookie)
          .send({ code: 'CS-302', name: 'Computer Networks' })
      ).body.data.id as string;

      await request(app)
        .post(`/api/v1/communities/${activeId}/membership`)
        .set('Cookie', studentCookie);
      await request(app)
        .delete(`/api/v1/communities/${activeId}/membership`)
        .set('Cookie', studentCookie);

      const afterLeave = await request(guardedApp)
        .post(`/test/communities/${activeId}/posts`)
        .set('Cookie', studentCookie);
      expect(afterLeave.status).toBe(403);
      expect(afterLeave.body.error.message).toBe(MESSAGES.COMMUNITY_MEMBERSHIP_REQUIRED);
    });
  });
});
