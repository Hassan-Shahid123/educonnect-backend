import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { ERROR_CODES } from '../../src/constants/error-codes.js';
import { MAX_FAILED_LOGIN_ATTEMPTS } from '../../src/constants/limits.js';
import { MESSAGES } from '../../src/constants/messages.js';
import { closeDb, db } from '../../src/db/index.js';
import { appUser, authSession } from '../../src/db/schema/auth.js';
import { seedAdmin } from '../../src/db/seed.js';

const app = createApp();

function extractCookieHeader(res: request.Response): string {
  const setCookie = res.headers['set-cookie'];
  if (!setCookie) {
    return '';
  }
  const cookies = Array.isArray(setCookie) ? setCookie : [setCookie];
  return cookies
    .map((cookie) => cookie.split(';')[0]?.trim())
    .filter((pair): pair is string => Boolean(pair))
    .join('; ');
}

async function signUpAndGetCookie(payload: {
  name: string;
  email: string;
  password: string;
  role?: string;
}) {
  const res = await request(app).post('/api/v1/auth/sign-up/email').send(payload);
  return { res, cookie: extractCookieHeader(res) };
}

async function signInAndGetCookie(email: string, password: string) {
  const res = await request(app).post('/api/v1/auth/sign-in/email').send({ email, password });
  return { res, cookie: extractCookieHeader(res) };
}

describe('Phase 2: Authentication & Server-Side RBAC Integration', () => {
  beforeEach(async () => {
    await db.execute(sql`TRUNCATE TABLE app_user CASCADE`);
  });

  afterAll(async () => {
    await db.execute(sql`TRUNCATE TABLE app_user CASCADE`);
    await closeDb();
  });

  describe('Registration (FR-001, FR-002, BR-1, NFR-14)', () => {
    it('registers a student immediately without email verification and grants active session', async () => {
      const { res, cookie } = await signUpAndGetCookie({
        name: 'Alice Student',
        email: 'Alice.Student@EduConnect.edu',
        password: 'Password123!',
        role: 'student',
      });

      expect(res.status).toBe(200);
      expect(cookie).toContain('better-auth.session_token=');

      const meRes = await request(app).get('/api/v1/users/me').set('Cookie', cookie);
      expect(meRes.status).toBe(200);
      expect(meRes.body).toEqual({
        success: true,
        data: {
          id: expect.any(String),
          name: 'Alice Student',
          email: 'alice.student@educonnect.edu',
          role: 'student',
          status: 'active',
        },
      });
    });

    it('defaults omitted role to student and allows peer_mentor registration', async () => {
      const defaultRes = await signUpAndGetCookie({
        name: 'Default Role User',
        email: 'default@educonnect.edu',
        password: 'Password123!',
      });
      expect(defaultRes.res.status).toBe(200);

      const defaultMe = await request(app).get('/api/v1/users/me').set('Cookie', defaultRes.cookie);
      expect(defaultMe.status).toBe(200);
      expect(defaultMe.body.data.role).toBe('student');

      const mentorRes = await signUpAndGetCookie({
        name: 'Peer Mentor User',
        email: 'mentor@educonnect.edu',
        password: 'Password123!',
        role: 'peer_mentor',
      });
      expect(mentorRes.res.status).toBe(200);

      const mentorMe = await request(app).get('/api/v1/users/me').set('Cookie', mentorRes.cookie);
      expect(mentorMe.status).toBe(200);
      expect(mentorMe.body.data.role).toBe('peer_mentor');
    });

    it('rejects self-registration as admin or invalid role', async () => {
      const adminAttempt = await signUpAndGetCookie({
        name: 'Sneaky Admin',
        email: 'sneaky@educonnect.edu',
        password: 'Password123!',
        role: 'admin',
      });
      expect(adminAttempt.res.status).toBe(400);
      expect(adminAttempt.res.body.message).toBe(MESSAGES.INVALID_REGISTRATION_ROLE);

      const unknownAttempt = await signUpAndGetCookie({
        name: 'Unknown Role',
        email: 'unknown@educonnect.edu',
        password: 'Password123!',
        role: 'superuser',
      });
      expect(unknownAttempt.res.status).toBe(400);
      expect(unknownAttempt.res.body.message).toBe(MESSAGES.INVALID_REGISTRATION_ROLE);
    });

    it('rejects invalid email, blank name, short password, and duplicate email', async () => {
      const shortPw = await signUpAndGetCookie({
        name: 'Short Pw',
        email: 'short@educonnect.edu',
        password: 'short',
      });
      expect(shortPw.res.status).toBe(400);

      const badEmail = await signUpAndGetCookie({
        name: 'Bad Email',
        email: 'not-an-email',
        password: 'Password123!',
      });
      expect(badEmail.res.status).toBe(400);

      const blankName = await signUpAndGetCookie({
        name: '   ',
        email: 'blank@educonnect.edu',
        password: 'Password123!',
      });
      expect(blankName.res.status).toBe(400);

      const first = await signUpAndGetCookie({
        name: 'First User',
        email: 'dup@educonnect.edu',
        password: 'Password123!',
      });
      expect(first.res.status).toBe(200);

      const duplicate = await signUpAndGetCookie({
        name: 'Second User',
        email: 'DUP@educonnect.edu',
        password: 'Password123!',
      });
      expect([400, 409, 422]).toContain(duplicate.res.status);
    });
  });

  describe('Login, Generic Errors & Brute-Force Lockout (FR-005, FR-006, NFR-15)', () => {
    it('returns identical generic 401 errors for wrong password and unknown email', async () => {
      await signUpAndGetCookie({
        name: 'Bob Student',
        email: 'bob@educonnect.edu',
        password: 'Password123!',
      });

      const wrongPw = await signInAndGetCookie('bob@educonnect.edu', 'WrongPassword1!');
      const missingUser = await signInAndGetCookie('nobody@educonnect.edu', 'WrongPassword1!');

      expect(wrongPw.res.status).toBe(401);
      expect(missingUser.res.status).toBe(401);
      expect(wrongPw.res.body.message).toBe(MESSAGES.INVALID_CREDENTIALS);
      expect(missingUser.res.body.message).toBe(MESSAGES.INVALID_CREDENTIALS);
    });

    it('locks login for 15 minutes after 5 consecutive failures and recovers after expiry', async () => {
      await signUpAndGetCookie({
        name: 'Locked User',
        email: 'locked@educonnect.edu',
        password: 'Password123!',
      });

      for (let attempt = 1; attempt <= MAX_FAILED_LOGIN_ATTEMPTS; attempt += 1) {
        const failed = await signInAndGetCookie('locked@educonnect.edu', `WrongPass${attempt}!`);
        expect(failed.res.status).toBe(401);
        expect(failed.res.body.message).toBe(MESSAGES.INVALID_CREDENTIALS);
      }

      const [lockedUser] = await db
        .select({
          failedLoginCount: appUser.failedLoginCount,
          lockedUntil: appUser.lockedUntil,
        })
        .from(appUser)
        .where(eq(appUser.email, 'locked@educonnect.edu'));

      expect(lockedUser?.failedLoginCount).toBe(MAX_FAILED_LOGIN_ATTEMPTS);
      expect(lockedUser?.lockedUntil).not.toBeNull();
      expect(lockedUser?.lockedUntil!.getTime()).toBeGreaterThan(Date.now());

      // Even the correct password is blocked while locked out
      const blocked = await signInAndGetCookie('locked@educonnect.edu', 'Password123!');
      expect(blocked.res.status).toBe(429);
      expect(blocked.res.body.message).toBe(MESSAGES.LOGIN_LOCKED_OUT);

      // Simulate 15-minute lockout expiry
      await db
        .update(appUser)
        .set({ lockedUntil: new Date(Date.now() - 1000) })
        .where(eq(appUser.email, 'locked@educonnect.edu'));

      const recovered = await signInAndGetCookie('locked@educonnect.edu', 'Password123!');
      expect(recovered.res.status).toBe(200);
      expect(recovered.cookie).toContain('better-auth.session_token=');

      const [afterRecovery] = await db
        .select({
          failedLoginCount: appUser.failedLoginCount,
          lockedUntil: appUser.lockedUntil,
        })
        .from(appUser)
        .where(eq(appUser.email, 'locked@educonnect.edu'));

      expect(afterRecovery).toEqual({ failedLoginCount: 0, lockedUntil: null });
    });
  });

  describe('Logout & 30-Minute Session Inactivity Timeout (FR-008, NFR-15)', () => {
    it('immediately invalidates session on logout', async () => {
      const { cookie } = await signUpAndGetCookie({
        name: 'Logout User',
        email: 'logout@educonnect.edu',
        password: 'Password123!',
      });

      const beforeLogout = await request(app).get('/api/v1/users/me').set('Cookie', cookie);
      expect(beforeLogout.status).toBe(200);

      const logoutRes = await request(app)
        .post('/api/v1/auth/sign-out')
        .set('Cookie', cookie)
        .send({});
      expect(logoutRes.status).toBe(200);

      const afterLogout = await request(app).get('/api/v1/users/me').set('Cookie', cookie);
      expect(afterLogout.status).toBe(401);
      expect(afterLogout.body.error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });

    it('rejects sessions that have expired after 30 minutes of inactivity', async () => {
      const { res, cookie } = await signUpAndGetCookie({
        name: 'Idle User',
        email: 'idle@educonnect.edu',
        password: 'Password123!',
      });
      const userId = res.body.user.id as string;

      // Verify initial session expiry is ~30 minutes
      const [sessionRow] = await db
        .select({ expiresAt: authSession.expiresAt })
        .from(authSession)
        .where(eq(authSession.userId, userId));
      const ttlMs = sessionRow!.expiresAt.getTime() - Date.now();
      expect(ttlMs).toBeGreaterThan(29 * 60_000);
      expect(ttlMs).toBeLessThanOrEqual(31 * 60_000);

      // Simulate 30-minute idle timeout
      await db
        .update(authSession)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(authSession.userId, userId));

      const expiredRes = await request(app).get('/api/v1/users/me').set('Cookie', cookie);
      expect(expiredRes.status).toBe(401);
      expect(expiredRes.body.error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });
  });

  describe('Suspended Accounts, Admin Status Management & RBAC (FR-007, FR-011, NFR-16)', () => {
    it('enforces 401/403 RBAC matrix and suspends/reactivates users with immediate session revocation', async () => {
      // Seed admin and sign in
      const seeded = await seedAdmin({
        email: 'admin@educonnect.edu',
        password: 'AdminPassword123!',
        name: 'Platform Admin',
      });
      expect(seeded.created).toBe(true);

      const adminLogin = await signInAndGetCookie('admin@educonnect.edu', 'AdminPassword123!');
      expect(adminLogin.res.status).toBe(200);

      // Register student and peer mentor
      const student = await signUpAndGetCookie({
        name: 'Student One',
        email: 'student1@educonnect.edu',
        password: 'Password123!',
        role: 'student',
      });
      const studentId = student.res.body.user.id as string;

      const mentor = await signUpAndGetCookie({
        name: 'Mentor One',
        email: 'mentor1@educonnect.edu',
        password: 'Password123!',
        role: 'peer_mentor',
      });

      // Unauthenticated requests -> 401
      const unauthMe = await request(app).get('/api/v1/users/me');
      expect(unauthMe.status).toBe(401);

      const unauthAdmin = await request(app)
        .patch(`/api/v1/admin/users/${studentId}/status`)
        .send({ status: 'suspended' });
      expect(unauthAdmin.status).toBe(401);

      // Student & Peer Mentor calling Admin endpoint -> 403
      const studentForbidden = await request(app)
        .patch(`/api/v1/admin/users/${studentId}/status`)
        .set('Cookie', student.cookie)
        .send({ status: 'suspended' });
      expect(studentForbidden.status).toBe(403);
      expect(studentForbidden.body.error.code).toBe(ERROR_CODES.FORBIDDEN);

      const mentorForbidden = await request(app)
        .patch(`/api/v1/admin/users/${studentId}/status`)
        .set('Cookie', mentor.cookie)
        .send({ status: 'suspended' });
      expect(mentorForbidden.status).toBe(403);
      expect(mentorForbidden.body.error.code).toBe(ERROR_CODES.FORBIDDEN);

      // Admin cannot suspend themselves -> 400
      const selfSuspend = await request(app)
        .patch(`/api/v1/admin/users/${seeded.userId}/status`)
        .set('Cookie', adminLogin.cookie)
        .send({ status: 'suspended' });
      expect(selfSuspend.status).toBe(400);

      // Invalid UUID -> 400; non-existent UUID -> 404
      const badUuid = await request(app)
        .patch('/api/v1/admin/users/not-a-uuid/status')
        .set('Cookie', adminLogin.cookie)
        .send({ status: 'suspended' });
      expect(badUuid.status).toBe(400);

      const missingUser = await request(app)
        .patch('/api/v1/admin/users/11111111-1111-4111-8111-111111111111/status')
        .set('Cookie', adminLogin.cookie)
        .send({ status: 'suspended' });
      expect(missingUser.status).toBe(404);

      // Admin suspends student -> 200 and revokes student's active session immediately
      const suspendRes = await request(app)
        .patch(`/api/v1/admin/users/${studentId}/status`)
        .set('Cookie', adminLogin.cookie)
        .send({ status: 'suspended', suspensionReason: 'Academic integrity violation' });
      expect(suspendRes.status).toBe(200);
      expect(suspendRes.body.data).toMatchObject({
        id: studentId,
        status: 'suspended',
        suspensionReason: 'Academic integrity violation',
      });

      // Student's existing session is gone -> 401
      const studentAfterSuspend = await request(app)
        .get('/api/v1/users/me')
        .set('Cookie', student.cookie);
      expect(studentAfterSuspend.status).toBe(401);

      // Suspended student cannot log in -> 403 with suspension message
      const suspendedLogin = await signInAndGetCookie('student1@educonnect.edu', 'Password123!');
      expect(suspendedLogin.res.status).toBe(403);
      expect(suspendedLogin.res.body.message).toBe(
        'Your account has been suspended: Academic integrity violation',
      );

      // Admin reactivates student -> student can log in again
      const reactivateRes = await request(app)
        .patch(`/api/v1/admin/users/${studentId}/status`)
        .set('Cookie', adminLogin.cookie)
        .send({ status: 'active' });
      expect(reactivateRes.status).toBe(200);
      expect(reactivateRes.body.data).toMatchObject({
        id: studentId,
        status: 'active',
        suspensionReason: null,
      });

      const loginAgain = await signInAndGetCookie('student1@educonnect.edu', 'Password123!');
      expect(loginAgain.res.status).toBe(200);

      // Defensive requireAuth suspension guard: if suspended directly in DB while holding a session
      await db
        .update(appUser)
        .set({ status: 'suspended', suspensionReason: 'Direct DB suspension' })
        .where(eq(appUser.id, studentId));

      const blockedInMiddleware = await request(app)
        .get('/api/v1/users/me')
        .set('Cookie', loginAgain.cookie);
      expect(blockedInMiddleware.status).toBe(403);
      expect(blockedInMiddleware.body.error.message).toBe(
        'Your account has been suspended: Direct DB suspension',
      );

      // Session was revoked by requireAuth
      const remainingSessions = await db
        .select({ id: authSession.id })
        .from(authSession)
        .where(eq(authSession.userId, studentId));
      expect(remainingSessions).toHaveLength(0);
    });
  });

  describe('Admin Seed (seedAdmin)', () => {
    it('creates an admin account idempotently and rejects short passwords', async () => {
      const first = await seedAdmin({
        email: 'Admin.Seed@EduConnect.edu',
        password: 'AdminPassword123!',
        name: 'Seeded Admin',
      });
      expect(first.created).toBe(true);
      expect(first.email).toBe('admin.seed@educonnect.edu');

      const second = await seedAdmin({
        email: 'admin.seed@educonnect.edu',
        password: 'AdminPassword123!',
        name: 'Seeded Admin',
      });
      expect(second.created).toBe(false);
      expect(second.userId).toBe(first.userId);

      const login = await signInAndGetCookie('admin.seed@educonnect.edu', 'AdminPassword123!');
      expect(login.res.status).toBe(200);

      const me = await request(app).get('/api/v1/users/me').set('Cookie', login.cookie);
      expect(me.status).toBe(200);
      expect(me.body.data.role).toBe('admin');

      await expect(
        seedAdmin({ email: 'bad@educonnect.edu', password: 'short', name: 'Bad Admin' }),
      ).rejects.toThrow(/at least 8 characters/);
    });
  });
});
