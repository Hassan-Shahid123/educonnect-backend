import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from '../../src/constants/error-codes.js';
import { MAX_RESOURCE_FILE_BYTES } from '../../src/constants/limits.js';
import { MESSAGES } from '../../src/constants/messages.js';
import { errorMiddleware } from '../../src/middleware/error.middleware.js';
import { uploadSingleResourceFile } from '../../src/middleware/upload.middleware.js';

function createUploadTestApp() {
  const app = express();
  app.post('/upload', uploadSingleResourceFile, (req, res) => {
    res.status(200).json({
      hasFile: Boolean(req.file),
      originalName: req.file?.originalname ?? null,
      size: req.file?.size ?? 0,
    });
  });
  app.use(errorMiddleware);
  return app;
}

describe('upload.middleware', () => {
  const app = createUploadTestApp();

  it('passes through a valid single multipart file under the "file" field', async () => {
    const res = await request(app).post('/upload').attach('file', Buffer.from('%PDF-1.4\nhello'), {
      filename: 'notes.pdf',
      contentType: 'application/pdf',
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      hasFile: true,
      originalName: 'notes.pdf',
      size: 14,
    });
  });

  it('returns 400 BAD_REQUEST when file is sent under an unexpected field name or multiple files', async () => {
    const wrongField = await request(app)
      .post('/upload')
      .attach('attachment', Buffer.from('%PDF-1.4\nhello'), {
        filename: 'notes.pdf',
        contentType: 'application/pdf',
      });

    expect(wrongField.status).toBe(400);
    expect(wrongField.body.error).toMatchObject({
      code: ERROR_CODES.BAD_REQUEST,
      message: MESSAGES.RESOURCE_FILE_UNEXPECTED_FIELD,
    });

    const multiFiles = await request(app)
      .post('/upload')
      .attach('file', Buffer.from('%PDF-1.4\n1'), {
        filename: 'a.pdf',
        contentType: 'application/pdf',
      })
      .attach('file', Buffer.from('%PDF-1.4\n2'), {
        filename: 'b.pdf',
        contentType: 'application/pdf',
      });

    expect(multiFiles.status).toBe(400);
    expect(multiFiles.body.error).toMatchObject({
      code: ERROR_CODES.BAD_REQUEST,
      message: MESSAGES.RESOURCE_FILE_UNEXPECTED_FIELD,
    });
  });

  it('returns 413 PAYLOAD_TOO_LARGE when file exceeds 25 MB', async () => {
    const oversized = Buffer.alloc(MAX_RESOURCE_FILE_BYTES + 1, 0x25);
    const res = await request(app).post('/upload').attach('file', oversized, {
      filename: 'huge.pdf',
      contentType: 'application/pdf',
    });

    expect(res.status).toBe(413);
    expect(res.body.error).toMatchObject({
      code: ERROR_CODES.PAYLOAD_TOO_LARGE,
      message: MESSAGES.RESOURCE_FILE_TOO_LARGE,
    });
  });

  it('returns 400 BAD_REQUEST on malformed multipart payload', async () => {
    const res = await request(app)
      .post('/upload')
      .set('Content-Type', 'multipart/form-data; boundary=----broken')
      .send('------broken\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(ERROR_CODES.BAD_REQUEST);
  });
});
