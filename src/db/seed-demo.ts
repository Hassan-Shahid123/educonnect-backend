import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { isGeminiConfigured } from '../integrations/gemini.js';
import { uploadFile } from '../integrations/storage.js';
import { drainPendingJobs } from '../jobs/job.runner.js';
import { auth } from '../modules/auth/auth.config.js';
import { revokeUserSessions } from '../modules/auth/auth.service.js';
import { normalizeEmail } from '../modules/auth/lockout.service.js';
import { computeSha256Hex } from '../modules/resources/file-validation.js';
import { indexContent, searchJobHandlers } from '../modules/search/embedding.service.js';
import { closeDb, db } from './index.js';
import { appUser } from './schema/auth.js';
import { community, communityMembership } from './schema/community.js';
import { answerVote, post } from './schema/post.js';
import { storedFile } from './schema/stored-file.js';
import { seedAdmin } from './seed.js';
import {
  DEMO_ANSWERS,
  DEMO_COMMENTS,
  DEMO_COMMUNITIES,
  DEMO_QUESTIONS,
  DEMO_RESOURCES,
  DEMO_USERS,
  DEMO_VOTES,
  type DemoCommunityKey,
  type DemoUserKey,
  type DemoUserSeed,
} from './seed-demo-data.js';

export interface SeedDemoOptions {
  uploadFiles?: boolean;
  generateEmbeddings?: boolean;
}

export interface SeedDemoResult {
  users: Record<DemoUserKey, string>;
  communities: Record<DemoCommunityKey, string>;
  counts: {
    users: number;
    communities: number;
    memberships: number;
    questions: number;
    answers: number;
    comments: number;
    votes: number;
    publishedResources: number;
    draftResources: number;
  };
  storageUploadsAttempted: number;
  storageUploadsSucceeded: number;
  storageUploadsSkipped: boolean;
  embeddingJobsEnqueued: number;
  embeddingJobsProcessed: number;
  embeddingsSkipped: boolean;
}

async function ensureDemoUser(spec: DemoUserSeed): Promise<string> {
  const email = normalizeEmail(spec.email);

  if (spec.role === 'admin') {
    const adminResult = await seedAdmin({
      email,
      password: spec.password,
      name: spec.name,
    });

    await db
      .update(appUser)
      .set({
        name: spec.name,
        role: 'admin',
        status: 'active',
        suspensionReason: null,
        failedLoginCount: 0,
        lockedUntil: null,
        aiRequestCount: 0,
        aiCountDate: null,
      })
      .where(eq(appUser.id, adminResult.userId));
    await revokeUserSessions(adminResult.userId);
    return adminResult.userId;
  }

  const existingRows = await db
    .select({ id: appUser.id })
    .from(appUser)
    .where(eq(appUser.email, email))
    .limit(1);

  let userId = existingRows[0]?.id;
  if (!userId) {
    const created = await auth.api.signUpEmail({
      body: {
        name: spec.name,
        email,
        password: spec.password,
        role: spec.role,
      },
    });
    userId = created.user.id;
  }

  await db
    .update(appUser)
    .set({
      name: spec.name,
      role: spec.role,
      status: spec.status,
      suspensionReason: spec.suspensionReason,
      failedLoginCount: 0,
      lockedUntil: null,
      aiRequestCount: 0,
      aiCountDate: null,
    })
    .where(eq(appUser.id, userId));

  await revokeUserSessions(userId);
  return userId;
}

async function ensureDemoCommunities(): Promise<Record<DemoCommunityKey, string>> {
  const communityIds = {} as Record<DemoCommunityKey, string>;

  for (const spec of DEMO_COMMUNITIES) {
    const existingRows = await db
      .select({ id: community.id })
      .from(community)
      .where(sql`lower(${community.code}) = ${spec.code.toLowerCase()}`)
      .limit(1);

    const existing = existingRows[0];
    if (existing) {
      await db
        .update(community)
        .set({
          code: spec.code,
          name: spec.name,
          description: spec.description,
          status: spec.status,
        })
        .where(eq(community.id, existing.id));
      communityIds[spec.key] = existing.id;
      continue;
    }

    await db
      .insert(community)
      .values({
        id: spec.id,
        code: spec.code,
        name: spec.name,
        description: spec.description,
        status: spec.status,
      })
      .onConflictDoUpdate({
        target: community.id,
        set: {
          code: spec.code,
          name: spec.name,
          description: spec.description,
          status: spec.status,
        },
      });
    communityIds[spec.key] = spec.id;
  }

  return communityIds;
}

/**
 * Idempotently populates realistic EduConnect demo data across all implemented MVP subsystems:
 * users (admin, peer_mentor, students, suspended), active/archived communities, memberships,
 * Q&A threads/answers/comments/votes/accepted answers, resources (published + awaiting_file draft),
 * best-effort Supabase Storage sample files, and background semantic search embeddings.
 */
export async function seedDemoData(options: SeedDemoOptions = {}): Promise<SeedDemoResult> {
  const userIds = {} as Record<DemoUserKey, string>;
  for (const spec of DEMO_USERS) {
    userIds[spec.key] = await ensureDemoUser(spec);
  }

  const communityIds = await ensureDemoCommunities();

  let membershipCount = 0;
  for (const spec of DEMO_COMMUNITIES) {
    const communityId = communityIds[spec.key];
    for (const memberKey of spec.members) {
      await db
        .insert(communityMembership)
        .values({
          userId: userIds[memberKey],
          communityId,
        })
        .onConflictDoNothing({
          target: [communityMembership.userId, communityMembership.communityId],
        });
      membershipCount += 1;
    }
  }

  for (const q of DEMO_QUESTIONS) {
    await db
      .insert(post)
      .values({
        id: q.id,
        postType: 'question',
        communityId: communityIds[q.communityKey],
        authorId: userIds[q.authorKey],
        parentId: null,
        title: q.title,
        body: q.body,
        status: 'published',
        threadState: q.threadState,
        editedAt: null,
      })
      .onConflictDoUpdate({
        target: post.id,
        set: {
          title: q.title,
          body: q.body,
          status: 'published',
          threadState: q.threadState,
          editedAt: null,
        },
      });
  }

  for (const a of DEMO_ANSWERS) {
    await db
      .insert(post)
      .values({
        id: a.id,
        postType: 'answer',
        communityId: communityIds[a.communityKey],
        authorId: userIds[a.authorKey],
        parentId: a.questionId,
        title: null,
        body: a.body,
        status: 'published',
        threadState: null,
        acceptedAt: null,
        editedAt: null,
      })
      .onConflictDoUpdate({
        target: post.id,
        set: {
          body: a.body,
          status: 'published',
          editedAt: null,
        },
      });
  }

  // Clear conflicting accepted answers before marking demo accepted answers (uq_post_one_accepted).
  for (const a of DEMO_ANSWERS) {
    if (!a.accepted) {
      continue;
    }
    await db
      .update(post)
      .set({ acceptedAt: null })
      .where(and(eq(post.parentId, a.questionId), eq(post.postType, 'answer'), ne(post.id, a.id)));
    await db
      .update(post)
      .set({ acceptedAt: new Date() })
      .where(and(eq(post.id, a.id), isNull(post.acceptedAt)));
  }

  for (const c of DEMO_COMMENTS) {
    await db
      .insert(post)
      .values({
        id: c.id,
        postType: 'comment',
        communityId: communityIds[c.communityKey],
        authorId: userIds[c.authorKey],
        parentId: c.parentId,
        title: null,
        body: c.body,
        status: 'published',
        threadState: null,
        editedAt: null,
      })
      .onConflictDoUpdate({
        target: post.id,
        set: {
          body: c.body,
          status: 'published',
          editedAt: null,
        },
      });
  }

  for (const v of DEMO_VOTES) {
    await db
      .insert(answerVote)
      .values({
        postId: v.answerId,
        userId: userIds[v.voterKey],
        value: v.value,
      })
      .onConflictDoUpdate({
        target: [answerVote.postId, answerVote.userId],
        set: { value: v.value },
      });
  }

  let storageUploadsAttempted = 0;
  let storageUploadsSucceeded = 0;
  let storageUploadsSkipped = false;
  let storageUnavailable = false;
  const canUploadFiles =
    options.uploadFiles !== false &&
    Boolean(env.SUPABASE_URL) &&
    Boolean(env.SUPABASE_SERVICE_ROLE_KEY);

  if (options.uploadFiles === false || !canUploadFiles) {
    storageUploadsSkipped = true;
  }

  let publishedResources = 0;
  let draftResources = 0;

  for (const r of DEMO_RESOURCES) {
    const communityId = communityIds[r.communityKey];
    const authorId = userIds[r.authorKey];

    await db
      .insert(post)
      .values({
        id: r.id,
        postType: 'resource',
        communityId,
        authorId,
        parentId: null,
        title: r.title,
        body: r.description,
        status: r.status,
        threadState: null,
        editedAt: null,
      })
      .onConflictDoUpdate({
        target: post.id,
        set: {
          title: r.title,
          body: r.description,
          status: r.status,
          editedAt: null,
        },
      });

    if (r.status === 'published' && r.file) {
      publishedResources += 1;
      const buffer = r.file.buildBuffer();
      const sha256 = computeSha256Hex(buffer);
      const storagePath = `communities/${communityId}/resources/${r.id}/seed-${r.file.originalName}`;

      await db
        .insert(storedFile)
        .values({
          id: r.file.id,
          ownerId: authorId,
          postId: r.id,
          storagePath,
          originalName: r.file.originalName,
          mimeType: r.file.mimeType,
          sizeBytes: buffer.length,
          sha256,
        })
        .onConflictDoUpdate({
          target: storedFile.id,
          set: {
            ownerId: authorId,
            postId: r.id,
            storagePath,
            originalName: r.file.originalName,
            mimeType: r.file.mimeType,
            sizeBytes: buffer.length,
            sha256,
          },
        });

      if (canUploadFiles && !storageUnavailable) {
        storageUploadsAttempted += 1;
        try {
          await uploadFile({
            path: storagePath,
            body: buffer,
            contentType: r.file.mimeType,
            upsert: true,
          });
          storageUploadsSucceeded += 1;
        } catch (err) {
          storageUnavailable = true;
          storageUploadsSkipped = true;
          logger.warn(
            { err, storagePath },
            'Supabase Storage upload failed during demo seed; DB metadata was still seeded (preview/download signed URLs require an active Supabase Storage bucket)',
          );
        }
      }
    } else {
      draftResources += 1;
    }
  }

  const searchablePostIds = [
    ...DEMO_QUESTIONS.map((q) => q.id),
    ...DEMO_ANSWERS.map((a) => a.id),
    ...DEMO_RESOURCES.filter((r) => r.status === 'published').map((r) => r.id),
  ];

  const unembeddedRows = await db
    .select({ id: post.id })
    .from(post)
    .where(and(inArray(post.id, searchablePostIds), isNull(post.embedding)));

  for (const row of unembeddedRows) {
    await indexContent(row.id);
  }

  let embeddingJobsProcessed = 0;
  let embeddingsSkipped = false;
  if (options.generateEmbeddings !== false && isGeminiConfigured()) {
    try {
      embeddingJobsProcessed = await drainPendingJobs(searchJobHandlers, 50);
    } catch (err) {
      embeddingsSkipped = true;
      logger.warn(
        { err },
        'Failed to drain embedding jobs during demo seed; pending jobs remain queued and keyword fallback search is ready',
      );
    }
  } else {
    embeddingsSkipped = true;
  }

  return {
    users: userIds,
    communities: communityIds,
    counts: {
      users: DEMO_USERS.length,
      communities: DEMO_COMMUNITIES.length,
      memberships: membershipCount,
      questions: DEMO_QUESTIONS.length,
      answers: DEMO_ANSWERS.length,
      comments: DEMO_COMMENTS.length,
      votes: DEMO_VOTES.length,
      publishedResources,
      draftResources,
    },
    storageUploadsAttempted,
    storageUploadsSucceeded,
    storageUploadsSkipped,
    embeddingJobsEnqueued: unembeddedRows.length,
    embeddingJobsProcessed,
    embeddingsSkipped,
  };
}

function printDemoSummary(result: SeedDemoResult): void {
  console.log('\n=== EduConnect Demo Data Seeded ===');
  console.log('\nDemo Accounts:');
  for (const spec of DEMO_USERS) {
    console.log(
      `  [${spec.role.padEnd(11)}] ${spec.email.padEnd(32)} | password: ${spec.password.padEnd(12)} | status: ${spec.status.padEnd(9)} | id: ${result.users[spec.key]}`,
    );
  }
  console.log('\nDemo Communities:');
  for (const spec of DEMO_COMMUNITIES) {
    console.log(
      `  [${spec.status.padEnd(8)}] ${spec.code.padEnd(8)} — ${spec.name.padEnd(34)} | id: ${result.communities[spec.key]}`,
    );
  }
  console.log('\nSeed Summary:');
  console.log(
    `  Questions: ${result.counts.questions}, Answers: ${result.counts.answers}, Comments: ${result.counts.comments}, Votes: ${result.counts.votes}`,
  );
  console.log(
    `  Resources: ${result.counts.publishedResources} published, ${result.counts.draftResources} awaiting_file draft`,
  );
  console.log(
    `  Storage uploads: ${result.storageUploadsSucceeded}/${result.storageUploadsAttempted} succeeded${result.storageUploadsSkipped ? ' (skipped/unavailable — check Supabase project status)' : ''}`,
  );
  console.log(
    `  Embeddings: ${result.embeddingJobsEnqueued} queued, ${result.embeddingJobsProcessed} processed${result.embeddingsSkipped ? ' (skipped — keyword fallback active)' : ''}\n`,
  );
}

const isMainModule =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  seedDemoData()
    .then((result) => {
      printDemoSummary(result);
    })
    .catch((err: unknown) => {
      logger.error({ err }, 'Failed to seed demo data');
      process.exitCode = 1;
    })
    .finally(async () => {
      await closeDb();
    });
}
