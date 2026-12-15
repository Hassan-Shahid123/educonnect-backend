import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as GeminiModule from '../../src/integrations/gemini.js';

const {
  mockUploadFile,
  mockDeleteFile,
  mockCreateSignedUrl,
  mockIsGeminiConfigured,
  mockGenerateEmbedding,
} = vi.hoisted(() => ({
  mockUploadFile: vi.fn(),
  mockDeleteFile: vi.fn(),
  mockCreateSignedUrl: vi.fn(),
  mockIsGeminiConfigured: vi.fn<() => boolean>(() => true),
  mockGenerateEmbedding: vi.fn(),
}));

vi.mock('../../src/integrations/storage.js', () => ({
  DEFAULT_SIGNED_URL_EXPIRY_SECONDS: 300,
  uploadFile: mockUploadFile,
  deleteFile: mockDeleteFile,
  deleteFiles: vi.fn(),
  createSignedUrl: mockCreateSignedUrl,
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
  EMBEDDING_DIMENSIONS,
  MAX_RESOURCE_FILE_BYTES,
  RESOURCE_SIGNED_URL_EXPIRY_SECONDS,
} from '../../src/constants/limits.js';
import { MESSAGES } from '../../src/constants/messages.js';
import { closeDb, db } from '../../src/db/index.js';
import { job } from '../../src/db/schema/job.js';
import { post } from '../../src/db/schema/post.js';
import { storedFile, type ResourceMimeType } from '../../src/db/schema/stored-file.js';
import { drainPendingJobs } from '../../src/jobs/job.runner.js';
import { storeFile } from '../../src/modules/resources/resource.service.js';
import { searchJobHandlers } from '../../src/modules/search/embedding.service.js';
import { serviceUnavailable } from '../../src/utils/app-error.js';
import { extractPgError } from '../../src/utils/pg-error.js';
import { setupQaFixture } from '../helpers/qa.helpers.js';

const app = createApp();
const MISSING_UUID = '11111111-1111-4111-8111-111111111111';

const SAMPLE_FILES = {
  pdf: {
    filename: 'avl-slides.pdf',
    contentType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7\n%AVL slides\n'),
  },
  docx: {
    filename: 'study-guide.docx',
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]),
  },
  pptx: {
    filename: 'lecture-deck.pptx',
    contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x08, 0x00]),
  },
  txt: {
    filename: 'notes.txt',
    contentType: 'text/plain',
    buffer: Buffer.from('AVL tree rotation summary and practice problems.\n', 'utf-8'),
  },
  png: {
    filename: 'diagram.png',
    contentType: 'image/png',
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]),
  },
  jpeg: {
    filename: 'whiteboard.jpg',
    contentType: 'image/jpeg',
    buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
  },
  mp4: {
    filename: 'walkthrough.mp4',
    contentType: 'video/mp4',
    buffer: Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]),
  },
} as const;

function makeUnitVector(weights: Record<number, number>): number[] {
  const raw = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, index) => weights[index] ?? 0);
  const norm = Math.hypot(...raw);
  return raw.map((value) => value / norm);
}

describe('Phase 6: Academic Resources Integration', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mockUploadFile.mockImplementation(async (input: { path: string }) => ({
      path: input.path,
      fullPath: `educonnect-resources/${input.path}`,
    }));
    mockDeleteFile.mockResolvedValue(undefined);
    mockCreateSignedUrl.mockImplementation(
      async (path: string, options?: { download?: string | boolean }) =>
        `https://test-project.supabase.co/storage/v1/object/sign/educonnect-resources/${encodeURIComponent(path)}${options?.download ? `?download=${encodeURIComponent(String(options.download))}` : ''}`,
    );
    mockIsGeminiConfigured.mockReturnValue(true);
    mockGenerateEmbedding.mockImplementation(async (text: string) => {
      const lower = text.toLowerCase();
      if (lower.includes('avl') || lower.includes('tree') || lower.includes('rotation')) {
        return { values: makeUnitVector({ 0: 0.98, 1: 0.2 }), model: 'gemini-embedding-001' };
      }
      return { values: makeUnitVector({ 2: 1 }), model: 'gemini-embedding-001' };
    });

    await db.execute(
      sql`TRUNCATE TABLE stored_file, job, answer_vote, post, community, app_user CASCADE`,
    );
  });

  afterAll(async () => {
    await db.execute(
      sql`TRUNCATE TABLE stored_file, job, answer_vote, post, community, app_user CASCADE`,
    );
    await closeDb();
  });

  describe('Auth, Membership, Ownership & Archived Community Guards (FR-022, BR-2, NFR-16, NFR-18)', () => {
    it('enforces 401 unauthenticated, 403 non-member/non-author/archived guards, and allows authenticated reads', async () => {
      const fx = await setupQaFixture(app);

      // All 8 endpoints return 401 when unauthenticated
      expect(
        (await request(app).get(`/api/v1/communities/${fx.communityId}/resources`)).status,
      ).toBe(401);
      expect(
        (
          await request(app)
            .post(`/api/v1/communities/${fx.communityId}/resources`)
            .send({ title: 'Unauthenticated resource' })
        ).status,
      ).toBe(401);
      expect((await request(app).get(`/api/v1/resources/${MISSING_UUID}`)).status).toBe(401);
      expect(
        (
          await request(app)
            .post(`/api/v1/resources/${MISSING_UUID}/file`)
            .attach('file', SAMPLE_FILES.pdf.buffer, {
              filename: SAMPLE_FILES.pdf.filename,
              contentType: SAMPLE_FILES.pdf.contentType,
            })
        ).status,
      ).toBe(401);
      expect(
        (
          await request(app)
            .patch(`/api/v1/resources/${MISSING_UUID}`)
            .send({ title: 'Updated title' })
        ).status,
      ).toBe(401);
      expect((await request(app).delete(`/api/v1/resources/${MISSING_UUID}`)).status).toBe(401);
      expect((await request(app).get(`/api/v1/resources/${MISSING_UUID}/preview`)).status).toBe(
        401,
      );
      expect((await request(app).get(`/api/v1/resources/${MISSING_UUID}/download`)).status).toBe(
        401,
      );

      // Non-member blocked from Step 1
      const outsiderDraft = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/resources`)
        .set('Cookie', fx.outsiderCookie)
        .send({ title: 'Outsider resource draft' });
      expect(outsiderDraft.status).toBe(403);
      expect(outsiderDraft.body.error.message).toBe(MESSAGES.COMMUNITY_MEMBERSHIP_REQUIRED);

      // Author creates Step 1 draft
      const draftRes = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/resources`)
        .set('Cookie', fx.authorCookie)
        .send({
          title: 'Week 2 Recursion Notes',
          description: 'Master theorem and recurrence trees.',
        });
      expect(draftRes.status).toBe(201);
      const resourceId = draftRes.body.data.id as string;
      expect(draftRes.body.data.status).toBe('awaiting_file');
      expect(draftRes.body.data.file).toBeNull();

      // Draft visible to uploader, hidden (404) from other authenticated users
      expect(
        (await request(app).get(`/api/v1/resources/${resourceId}`).set('Cookie', fx.authorCookie))
          .status,
      ).toBe(200);
      expect(
        (
          await request(app)
            .get(`/api/v1/resources/${resourceId}`)
            .set('Cookie', fx.responderCookie)
        ).status,
      ).toBe(404);

      // Non-author blocked from Step 2, edit, and delete (403)
      const responderUpload = await request(app)
        .post(`/api/v1/resources/${resourceId}/file`)
        .set('Cookie', fx.responderCookie)
        .attach('file', SAMPLE_FILES.pdf.buffer, {
          filename: SAMPLE_FILES.pdf.filename,
          contentType: SAMPLE_FILES.pdf.contentType,
        });
      expect(responderUpload.status).toBe(403);
      expect(responderUpload.body.error.message).toBe(MESSAGES.RESOURCE_AUTHOR_ONLY);

      expect(
        (
          await request(app)
            .patch(`/api/v1/resources/${resourceId}`)
            .set('Cookie', fx.responderCookie)
            .send({ title: 'Hijacked title' })
        ).status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .delete(`/api/v1/resources/${resourceId}`)
            .set('Cookie', fx.responderCookie)
        ).status,
      ).toBe(403);

      // Uploader leaves community -> blocked from Step 2 (403), then rejoins and succeeds
      await request(app)
        .delete(`/api/v1/communities/${fx.communityId}/membership`)
        .set('Cookie', fx.authorCookie);
      const leftUpload = await request(app)
        .post(`/api/v1/resources/${resourceId}/file`)
        .set('Cookie', fx.authorCookie)
        .attach('file', SAMPLE_FILES.pdf.buffer, {
          filename: SAMPLE_FILES.pdf.filename,
          contentType: SAMPLE_FILES.pdf.contentType,
        });
      expect(leftUpload.status).toBe(403);
      expect(leftUpload.body.error.message).toBe(MESSAGES.COMMUNITY_MEMBERSHIP_REQUIRED);

      await request(app)
        .post(`/api/v1/communities/${fx.communityId}/membership`)
        .set('Cookie', fx.authorCookie);
      const publishRes = await request(app)
        .post(`/api/v1/resources/${resourceId}/file`)
        .set('Cookie', fx.authorCookie)
        .attach('file', SAMPLE_FILES.pdf.buffer, {
          filename: SAMPLE_FILES.pdf.filename,
          contentType: SAMPLE_FILES.pdf.contentType,
        });
      expect(publishRes.status).toBe(201);

      // Authenticated non-member can list, view, preview, and download published resources
      expect(
        (
          await request(app)
            .get(`/api/v1/communities/${fx.communityId}/resources`)
            .set('Cookie', fx.outsiderCookie)
        ).status,
      ).toBe(200);
      expect(
        (await request(app).get(`/api/v1/resources/${resourceId}`).set('Cookie', fx.outsiderCookie))
          .status,
      ).toBe(200);
      expect(
        (
          await request(app)
            .get(`/api/v1/resources/${resourceId}/preview`)
            .set('Cookie', fx.outsiderCookie)
        ).status,
      ).toBe(200);
      expect(
        (
          await request(app)
            .get(`/api/v1/resources/${resourceId}/download`)
            .set('Cookie', fx.outsiderCookie)
        ).status,
      ).toBe(200);

      // Archiving community blocks both Step 1 and Step 2 on existing drafts
      const secondDraft = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/resources`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'Draft Before Archive' });
      expect(secondDraft.status).toBe(201);

      await request(app)
        .patch(`/api/v1/admin/communities/${fx.communityId}/archive`)
        .set('Cookie', fx.adminCookie);

      const archivedStep1 = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/resources`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'Blocked Archived Draft' });
      expect(archivedStep1.status).toBe(403);
      expect(archivedStep1.body.error.message).toBe(MESSAGES.COMMUNITY_ARCHIVED_POST);

      const archivedStep2 = await request(app)
        .post(`/api/v1/resources/${secondDraft.body.data.id}/file`)
        .set('Cookie', fx.authorCookie)
        .attach('file', SAMPLE_FILES.pdf.buffer, {
          filename: SAMPLE_FILES.pdf.filename,
          contentType: SAMPLE_FILES.pdf.contentType,
        });
      expect(archivedStep2.status).toBe(403);
      expect(archivedStep2.body.error.message).toBe(MESSAGES.COMMUNITY_ARCHIVED_POST);
    });
  });

  describe('Two-Step Upload Across All 7 Formats & Validation Rejections (FR-043, FR-044, NFR-18)', () => {
    it('uploads and publishes all 7 supported formats without leaking storagePath', async () => {
      const fx = await setupQaFixture(app);

      for (const [fileType, sample] of Object.entries(SAMPLE_FILES)) {
        const draftRes = await request(app)
          .post(`/api/v1/communities/${fx.communityId}/resources`)
          .set('Cookie', fx.authorCookie)
          .send({
            title: `Sample ${fileType.toUpperCase()} Resource`,
            description: `Description for ${fileType}`,
          });
        expect(draftRes.status).toBe(201);
        const resourceId = draftRes.body.data.id as string;

        const uploadRes = await request(app)
          .post(`/api/v1/resources/${resourceId}/file`)
          .set('Cookie', fx.authorCookie)
          .attach('file', sample.buffer, {
            filename: sample.filename,
            contentType: sample.contentType,
          });

        expect(uploadRes.status).toBe(201);
        expect(uploadRes.body.data).toMatchObject({
          id: resourceId,
          status: 'published',
          file: {
            originalName: sample.filename,
            mimeType: sample.contentType,
            fileType,
            sizeBytes: sample.buffer.length,
          },
        });
        expect(uploadRes.body.data.file.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(uploadRes.body.data.file.storagePath).toBeUndefined();

        const [fileRow] = await db
          .select()
          .from(storedFile)
          .where(eq(storedFile.postId, resourceId));
        expect(fileRow).toBeDefined();
        expect(fileRow?.mimeType).toBe(sample.contentType);
        expect(fileRow?.sizeBytes).toBe(sample.buffer.length);
        expect(fileRow?.storagePath).toContain(
          `communities/${fx.communityId}/resources/${resourceId}/`,
        );
      }
    });

    it('rejects invalid metadata, unsupported formats, spoofed signatures, empty/missing/oversized files while preserving draft', async () => {
      const fx = await setupQaFixture(app);

      const badTitle = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/resources`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'No' });
      expect(badTitle.status).toBe(400);
      expect(badTitle.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);

      const draftRes = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/resources`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'Validation Target Resource' });
      const resourceId = draftRes.body.data.id as string;

      // Missing file
      const missingFile = await request(app)
        .post(`/api/v1/resources/${resourceId}/file`)
        .set('Cookie', fx.authorCookie);
      expect(missingFile.status).toBe(400);
      expect(missingFile.body.error.message).toBe(MESSAGES.RESOURCE_FILE_REQUIRED);

      // Empty file
      const emptyFile = await request(app)
        .post(`/api/v1/resources/${resourceId}/file`)
        .set('Cookie', fx.authorCookie)
        .attach('file', Buffer.alloc(0), { filename: 'empty.pdf', contentType: 'application/pdf' });
      expect(emptyFile.status).toBe(400);
      expect(emptyFile.body.error.message).toBe(MESSAGES.RESOURCE_FILE_EMPTY);

      // Unsupported MIME
      const unsupported = await request(app)
        .post(`/api/v1/resources/${resourceId}/file`)
        .set('Cookie', fx.authorCookie)
        .attach('file', Buffer.from('<html>hi</html>'), {
          filename: 'page.html',
          contentType: 'text/html',
        });
      expect(unsupported.status).toBe(400);
      expect(unsupported.body.error.message).toBe(MESSAGES.RESOURCE_FILE_UNSUPPORTED_TYPE);

      // Spoofed PDF signature
      const spoofed = await request(app)
        .post(`/api/v1/resources/${resourceId}/file`)
        .set('Cookie', fx.authorCookie)
        .attach('file', Buffer.from('<script>alert(1)</script>'), {
          filename: 'evil.pdf',
          contentType: 'application/pdf',
        });
      expect(spoofed.status).toBe(400);
      expect(spoofed.body.error.message).toBe(MESSAGES.RESOURCE_FILE_SIGNATURE_MISMATCH);

      // Wrong field name
      const wrongField = await request(app)
        .post(`/api/v1/resources/${resourceId}/file`)
        .set('Cookie', fx.authorCookie)
        .attach('attachment', SAMPLE_FILES.pdf.buffer, {
          filename: SAMPLE_FILES.pdf.filename,
          contentType: SAMPLE_FILES.pdf.contentType,
        });
      expect(wrongField.status).toBe(400);
      expect(wrongField.body.error.message).toBe(MESSAGES.RESOURCE_FILE_UNEXPECTED_FIELD);

      // Oversized (> 25 MB)
      const oversized = await request(app)
        .post(`/api/v1/resources/${resourceId}/file`)
        .set('Cookie', fx.authorCookie)
        .attach('file', Buffer.alloc(MAX_RESOURCE_FILE_BYTES + 1, 0x25), {
          filename: 'huge.pdf',
          contentType: 'application/pdf',
        });
      expect(oversized.status).toBe(413);
      expect(oversized.body.error.code).toBe(ERROR_CODES.PAYLOAD_TOO_LARGE);

      // Draft remains untouched and ready for a valid upload
      expect(mockUploadFile).not.toHaveBeenCalled();
      const stillDraft = await request(app)
        .get(`/api/v1/resources/${resourceId}`)
        .set('Cookie', fx.authorCookie);
      expect(stillDraft.status).toBe(200);
      expect(stillDraft.body.data.status).toBe('awaiting_file');
      expect(stillDraft.body.data.title).toBe('Validation Target Resource');
    });
  });

  describe('Upload Failure, Retry Preserving Metadata & Compensating Cleanup (FR-045)', () => {
    it('preserves awaiting_file metadata on storage 503 failure, succeeds on retry, rejects duplicate upload, and cleans up storage on DB failure', async () => {
      const fx = await setupQaFixture(app);

      const draftRes = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/resources`)
        .set('Cookie', fx.authorCookie)
        .send({
          title: 'Midterm Review Cheat Sheet',
          description: 'Covers Big-O, heaps, and graph traversal.',
        });
      expect(draftRes.status).toBe(201);
      const resourceId = draftRes.body.data.id as string;

      // Simulate Supabase Storage outage
      mockUploadFile.mockRejectedValueOnce(serviceUnavailable('Failed to upload file to storage.'));

      const failedRes = await request(app)
        .post(`/api/v1/resources/${resourceId}/file`)
        .set('Cookie', fx.authorCookie)
        .attach('file', SAMPLE_FILES.pdf.buffer, {
          filename: SAMPLE_FILES.pdf.filename,
          contentType: SAMPLE_FILES.pdf.contentType,
        });
      expect(failedRes.status).toBe(503);
      expect(failedRes.body.error.code).toBe(ERROR_CODES.SERVICE_UNAVAILABLE);

      // Metadata preserved, no stored_file, no embed_content job
      const draftCheck = await request(app)
        .get(`/api/v1/resources/${resourceId}`)
        .set('Cookie', fx.authorCookie);
      expect(draftCheck.status).toBe(200);
      expect(draftCheck.body.data).toMatchObject({
        id: resourceId,
        title: 'Midterm Review Cheat Sheet',
        description: 'Covers Big-O, heaps, and graph traversal.',
        status: 'awaiting_file',
        file: null,
      });
      expect(
        await db.select().from(storedFile).where(eq(storedFile.postId, resourceId)),
      ).toHaveLength(0);
      expect(await db.select().from(job)).toHaveLength(0);

      // Retry without re-entering metadata succeeds
      const retryRes = await request(app)
        .post(`/api/v1/resources/${resourceId}/file`)
        .set('Cookie', fx.authorCookie)
        .attach('file', SAMPLE_FILES.pdf.buffer, {
          filename: SAMPLE_FILES.pdf.filename,
          contentType: SAMPLE_FILES.pdf.contentType,
        });
      expect(retryRes.status).toBe(201);
      expect(retryRes.body.data).toMatchObject({
        id: resourceId,
        title: 'Midterm Review Cheat Sheet',
        description: 'Covers Big-O, heaps, and graph traversal.',
        status: 'published',
      });

      // Uploading again to already-published resource -> 409 without calling storage
      mockUploadFile.mockClear();
      const duplicateRes = await request(app)
        .post(`/api/v1/resources/${resourceId}/file`)
        .set('Cookie', fx.authorCookie)
        .attach('file', SAMPLE_FILES.pdf.buffer, {
          filename: SAMPLE_FILES.pdf.filename,
          contentType: SAMPLE_FILES.pdf.contentType,
        });
      expect(duplicateRes.status).toBe(409);
      expect(duplicateRes.body.error.message).toBe(MESSAGES.RESOURCE_FILE_ALREADY_UPLOADED);
      expect(mockUploadFile).not.toHaveBeenCalled();

      // Compensating deleteFile when DB transaction fails after uploadFile succeeds
      const draft2Res = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/resources`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'Compensating Cleanup Test' });
      const draft2Id = draft2Res.body.data.id as string;

      mockUploadFile.mockImplementationOnce(async (input: { path: string }) => {
        // Soft-delete the draft concurrently while storage upload is in flight
        await db.update(post).set({ status: 'removed' }).where(eq(post.id, draft2Id));
        return { path: input.path, fullPath: `educonnect-resources/${input.path}` };
      });

      await expect(
        storeFile(draft2Id, fx.authorId, {
          fieldname: 'file',
          originalname: SAMPLE_FILES.pdf.filename,
          encoding: '7bit',
          mimetype: SAMPLE_FILES.pdf.contentType,
          size: SAMPLE_FILES.pdf.buffer.length,
          buffer: SAMPLE_FILES.pdf.buffer,
          stream: undefined as unknown as Express.Multer.File['stream'],
          destination: '',
          filename: '',
          path: '',
        }),
      ).rejects.toMatchObject({ statusCode: 404 });

      expect(mockDeleteFile).toHaveBeenCalledOnce();
    });
  });

  describe('Listing, File-Type Filtering, Pagination, Preview & Download Signed URLs (FR-048, FR-050, NFR-18)', () => {
    it('lists published resources filtered by type, paginates cleanly, and issues preview/download signed URLs', async () => {
      const fx = await setupQaFixture(app);

      // Create 1 unpublished draft (must be excluded from listing)
      const draftOnly = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/resources`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'Unpublished Draft Resource' });
      const draftOnlyId = draftOnly.body.data.id as string;

      // Publish 1 PDF and 1 MP4
      const pdfDraft = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/resources`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'Lecture 1 PDF Notes' });
      const pdfId = pdfDraft.body.data.id as string;
      await request(app)
        .post(`/api/v1/resources/${pdfId}/file`)
        .set('Cookie', fx.authorCookie)
        .attach('file', SAMPLE_FILES.pdf.buffer, {
          filename: SAMPLE_FILES.pdf.filename,
          contentType: SAMPLE_FILES.pdf.contentType,
        });

      const mp4Draft = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/resources`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'Sorting Visualization Video' });
      const mp4Id = mp4Draft.body.data.id as string;
      await request(app)
        .post(`/api/v1/resources/${mp4Id}/file`)
        .set('Cookie', fx.authorCookie)
        .attach('file', SAMPLE_FILES.mp4.buffer, {
          filename: SAMPLE_FILES.mp4.filename,
          contentType: SAMPLE_FILES.mp4.contentType,
        });

      // List all published resources (excludes awaiting_file draft)
      const allRes = await request(app)
        .get(`/api/v1/communities/${fx.communityId}/resources?page=1&limit=1`)
        .set('Cookie', fx.outsiderCookie);
      expect(allRes.status).toBe(200);
      expect(allRes.body.data).toHaveLength(1);
      expect(allRes.body.meta).toEqual({ page: 1, limit: 1, total: 2 });

      // Filter by type=pdf and type=mp4
      const pdfOnly = await request(app)
        .get(`/api/v1/communities/${fx.communityId}/resources?type=pdf`)
        .set('Cookie', fx.outsiderCookie);
      expect(pdfOnly.status).toBe(200);
      expect(pdfOnly.body.data).toHaveLength(1);
      expect(pdfOnly.body.data[0].id).toBe(pdfId);
      expect(pdfOnly.body.data[0].file.fileType).toBe('pdf');

      const mp4Only = await request(app)
        .get(`/api/v1/communities/${fx.communityId}/resources?type=mp4`)
        .set('Cookie', fx.outsiderCookie);
      expect(mp4Only.status).toBe(200);
      expect(mp4Only.body.data).toHaveLength(1);
      expect(mp4Only.body.data[0].id).toBe(mp4Id);

      // Invalid type filter -> 400; missing community -> 404
      expect(
        (
          await request(app)
            .get(`/api/v1/communities/${fx.communityId}/resources?type=exe`)
            .set('Cookie', fx.outsiderCookie)
        ).status,
      ).toBe(400);
      expect(
        (
          await request(app)
            .get(`/api/v1/communities/${MISSING_UUID}/resources`)
            .set('Cookie', fx.outsiderCookie)
        ).status,
      ).toBe(404);

      // Preview vs Download signed URLs
      mockCreateSignedUrl.mockClear();
      const previewRes = await request(app)
        .get(`/api/v1/resources/${pdfId}/preview`)
        .set('Cookie', fx.outsiderCookie);
      expect(previewRes.status).toBe(200);
      expect(previewRes.body.data).toMatchObject({
        resourceId: pdfId,
        expiresInSeconds: RESOURCE_SIGNED_URL_EXPIRY_SECONDS,
        disposition: 'preview',
        file: {
          originalName: SAMPLE_FILES.pdf.filename,
          mimeType: SAMPLE_FILES.pdf.contentType,
          fileType: 'pdf',
          sizeBytes: SAMPLE_FILES.pdf.buffer.length,
        },
      });
      expect(previewRes.body.data.url).toContain('https://test-project.supabase.co/');
      expect(mockCreateSignedUrl).toHaveBeenLastCalledWith(expect.any(String), {
        expiresInSeconds: RESOURCE_SIGNED_URL_EXPIRY_SECONDS,
      });

      const downloadRes = await request(app)
        .get(`/api/v1/resources/${pdfId}/download`)
        .set('Cookie', fx.outsiderCookie);
      expect(downloadRes.status).toBe(200);
      expect(downloadRes.body.data.disposition).toBe('download');
      expect(mockCreateSignedUrl).toHaveBeenLastCalledWith(expect.any(String), {
        expiresInSeconds: RESOURCE_SIGNED_URL_EXPIRY_SECONDS,
        download: SAMPLE_FILES.pdf.filename,
      });

      // Preview/download on unpublished draft -> 404
      expect(
        (
          await request(app)
            .get(`/api/v1/resources/${draftOnlyId}/preview`)
            .set('Cookie', fx.authorCookie)
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .get(`/api/v1/resources/${draftOnlyId}/download`)
            .set('Cookie', fx.authorCookie)
        ).status,
      ).toBe(404);
    });
  });

  describe('Edit Metadata, Soft-Delete & Phase 5 Search Indexing (FR-051, FR-032, FR-039, FR-040)', () => {
    it('supports author edit/soft-delete and indexes published resources for semantic and keyword search', async () => {
      const fx = await setupQaFixture(app);

      // Step 1 draft + draft metadata edit (does not enqueue embed_content)
      const draftRes = await request(app)
        .post(`/api/v1/communities/${fx.communityId}/resources`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'Initial Draft Title', description: 'Draft description' });
      const resourceId = draftRes.body.data.id as string;

      const editDraftRes = await request(app)
        .patch(`/api/v1/resources/${resourceId}`)
        .set('Cookie', fx.authorCookie)
        .send({
          title: 'AVL Tree Rotations Guide',
          description: 'Detailed guide to LL, RR, LR, and RL tree rotations.',
        });
      expect(editDraftRes.status).toBe(200);
      expect(editDraftRes.body.data.title).toBe('AVL Tree Rotations Guide');
      expect(editDraftRes.body.data.isEdited).toBe(true);
      expect(await db.select().from(job)).toHaveLength(0);

      // Unpublished draft is excluded from search
      const beforePublishSearch = await request(app)
        .get('/api/v1/search?q=AVL%20rotations&type=resource')
        .set('Cookie', fx.outsiderCookie);
      expect(beforePublishSearch.status).toBe(200);
      expect(beforePublishSearch.body.data.items).toHaveLength(0);

      // Publish resource -> enqueues embed_content -> drain job runner
      const publishRes = await request(app)
        .post(`/api/v1/resources/${resourceId}/file`)
        .set('Cookie', fx.authorCookie)
        .attach('file', SAMPLE_FILES.txt.buffer, {
          filename: SAMPLE_FILES.txt.filename,
          contentType: SAMPLE_FILES.txt.contentType,
        });
      expect(publishRes.status).toBe(201);

      const processed = await drainPendingJobs(searchJobHandlers);
      expect(processed).toBe(1);

      // Semantic search finds the published resource
      const semanticRes = await request(app)
        .get('/api/v1/search?q=AVL%20tree%20rotations&type=resource')
        .set('Cookie', fx.outsiderCookie);
      expect(semanticRes.status).toBe(200);
      expect(semanticRes.body.data.mode).toBe('semantic');
      expect(semanticRes.body.data.items).toHaveLength(1);
      expect(semanticRes.body.data.items[0]).toMatchObject({
        id: resourceId,
        postType: 'resource',
        title: 'AVL Tree Rotations Guide',
      });

      // Keyword fallback also finds the published resource when Gemini is unavailable
      mockIsGeminiConfigured.mockReturnValue(false);
      const keywordRes = await request(app)
        .get('/api/v1/search?q=AVL%20rotations&type=resource')
        .set('Cookie', fx.outsiderCookie);
      expect(keywordRes.status).toBe(200);
      expect(keywordRes.body.data.mode).toBe('keyword_fallback');
      expect(keywordRes.body.data.items).toHaveLength(1);
      expect(keywordRes.body.data.items[0].id).toBe(resourceId);
      mockIsGeminiConfigured.mockReturnValue(true);

      // Editing published resource updates metadata and enqueues a fresh embed_content job
      const editPublishedRes = await request(app)
        .patch(`/api/v1/resources/${resourceId}`)
        .set('Cookie', fx.authorCookie)
        .send({ title: 'AVL Tree Rotations Complete Guide' });
      expect(editPublishedRes.status).toBe(200);
      expect(editPublishedRes.body.data.title).toBe('AVL Tree Rotations Complete Guide');
      expect(await drainPendingJobs(searchJobHandlers)).toBe(1);

      // Soft-delete removes resource from listing, detail, signed URLs, and search
      const deleteRes = await request(app)
        .delete(`/api/v1/resources/${resourceId}`)
        .set('Cookie', fx.authorCookie);
      expect(deleteRes.status).toBe(204);

      expect(
        (await request(app).get(`/api/v1/resources/${resourceId}`).set('Cookie', fx.authorCookie))
          .status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .get(`/api/v1/resources/${resourceId}/preview`)
            .set('Cookie', fx.authorCookie)
        ).status,
      ).toBe(404);
      const listAfterDelete = await request(app)
        .get(`/api/v1/communities/${fx.communityId}/resources`)
        .set('Cookie', fx.outsiderCookie);
      expect(listAfterDelete.body.data).toHaveLength(0);

      const searchAfterDelete = await request(app)
        .get('/api/v1/search?q=AVL%20rotations&type=resource')
        .set('Cookie', fx.outsiderCookie);
      expect(searchAfterDelete.status).toBe(200);
      expect(searchAfterDelete.body.data.items).toHaveLength(0);
    });
  });

  describe('Database CHECK Constraints on stored_file (FR-044, NFR-18)', () => {
    it('enforces mime_type, size_bytes (<= 25 MB), and sha256 constraints at the PostgreSQL layer', async () => {
      const fx = await setupQaFixture(app);
      const validSha = 'a'.repeat(64);

      // Invalid MIME type
      let err: unknown;
      try {
        await db.insert(storedFile).values({
          ownerId: fx.authorId,
          postId: null,
          storagePath: 'test/bad-mime.html',
          originalName: 'bad.html',
          mimeType: 'text/html' as ResourceMimeType,
          sizeBytes: 100,
          sha256: validSha,
        });
      } catch (caught) {
        err = caught;
      }
      expect(extractPgError(err)?.code).toBe('23514');
      expect(extractPgError(err)?.constraint).toBe('ck_stored_file_mime_type');

      // Zero size_bytes
      err = undefined;
      try {
        await db.insert(storedFile).values({
          ownerId: fx.authorId,
          postId: null,
          storagePath: 'test/zero-size.pdf',
          originalName: 'zero.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 0,
          sha256: validSha,
        });
      } catch (caught) {
        err = caught;
      }
      expect(extractPgError(err)?.code).toBe('23514');
      expect(extractPgError(err)?.constraint).toBe('ck_stored_file_size_bytes');

      // Oversized (> 25 MB)
      err = undefined;
      try {
        await db.insert(storedFile).values({
          ownerId: fx.authorId,
          postId: null,
          storagePath: 'test/huge.pdf',
          originalName: 'huge.pdf',
          mimeType: 'application/pdf',
          sizeBytes: MAX_RESOURCE_FILE_BYTES + 1,
          sha256: validSha,
        });
      } catch (caught) {
        err = caught;
      }
      expect(extractPgError(err)?.code).toBe('23514');
      expect(extractPgError(err)?.constraint).toBe('ck_stored_file_size_bytes');

      // Invalid sha256 (non-hex)
      err = undefined;
      try {
        await db.insert(storedFile).values({
          ownerId: fx.authorId,
          postId: null,
          storagePath: 'test/bad-sha.pdf',
          originalName: 'bad-sha.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 100,
          sha256: 'Z'.repeat(64),
        });
      } catch (caught) {
        err = caught;
      }
      expect(extractPgError(err)?.code).toBe('23514');
      expect(extractPgError(err)?.constraint).toBe('ck_stored_file_sha256');
    });
  });
});
