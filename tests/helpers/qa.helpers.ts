import type { Express } from 'express';
import request from 'supertest';
import { seedAdmin } from '../../src/db/seed.js';
import { signInAndGetCookie, signUpAndGetCookie } from './auth.helpers.js';

export interface QaFixture {
  adminCookie: string;
  authorCookie: string;
  authorId: string;
  responderCookie: string;
  responderId: string;
  outsiderCookie: string;
  outsiderId: string;
  communityId: string;
}

/**
 * Seeds an admin, creates three users (author, responder, outsider), creates an active course
 * community, and joins `author` and `responder` while leaving `outsider` as a non-member.
 */
export async function setupQaFixture(app: Express): Promise<QaFixture> {
  await seedAdmin({
    email: 'admin@educonnect.edu',
    password: 'AdminPassword123!',
    name: 'Platform Admin',
  });
  const admin = await signInAndGetCookie(app, 'admin@educonnect.edu', 'AdminPassword123!');

  const author = await signUpAndGetCookie(app, {
    name: 'Alice Author',
    email: 'alice@educonnect.edu',
    password: 'Password123!',
    role: 'student',
  });

  const responder = await signUpAndGetCookie(app, {
    name: 'Bob Mentor',
    email: 'bob@educonnect.edu',
    password: 'Password123!',
    role: 'peer_mentor',
  });

  const outsider = await signUpAndGetCookie(app, {
    name: 'Charlie Outsider',
    email: 'charlie@educonnect.edu',
    password: 'Password123!',
    role: 'student',
  });

  const communityRes = await request(app)
    .post('/api/v1/admin/communities')
    .set('Cookie', admin.cookie)
    .send({
      code: 'CS-201',
      name: 'Data Structures & Algorithms',
      description: 'Core undergraduate algorithms course.',
    });

  const communityId = communityRes.body.data.id as string;

  await request(app)
    .post(`/api/v1/communities/${communityId}/membership`)
    .set('Cookie', author.cookie);
  await request(app)
    .post(`/api/v1/communities/${communityId}/membership`)
    .set('Cookie', responder.cookie);

  return {
    adminCookie: admin.cookie,
    authorCookie: author.cookie,
    authorId: author.res.body.user.id as string,
    responderCookie: responder.cookie,
    responderId: responder.res.body.user.id as string,
    outsiderCookie: outsider.cookie,
    outsiderId: outsider.res.body.user.id as string,
    communityId,
  };
}
