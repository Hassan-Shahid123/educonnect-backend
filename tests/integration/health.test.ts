import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const { mockCheckDbHealth } = vi.hoisted(() => ({
  mockCheckDbHealth: vi.fn(),
}));

vi.mock('../../src/db/index.js', () => ({
  db: {},
  checkDbHealth: mockCheckDbHealth,
}));

import { createApp } from '../../src/app.js';
import { ERROR_CODES } from '../../src/constants/error-codes.js';
import { errorMiddleware } from '../../src/middleware/error.middleware.js';
import { validate } from '../../src/middleware/validate.middleware.js';
import { sendCreated, sendNoContent, sendSuccess } from '../../src/utils/api-response.js';

describe('Health and API conventions', () => {
  const app = createApp();

  beforeEach(() => {
    mockCheckDbHealth.mockReset();
  });

  it('GET /api/v1/health returns 200 with DB and pgvector status when healthy', async () => {
    mockCheckDbHealth.mockResolvedValue({ connected: true, pgvector: true });

    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.database).toBe('connected');
    expect(res.body.data.pgvector).toBe(true);
    expect(typeof res.body.data.timestamp).toBe('string');
    expect(typeof res.body.data.uptime).toBe('number');
  });

  it('GET /api/v1/health returns 503 when pgvector extension is missing', async () => {
    mockCheckDbHealth.mockResolvedValue({ connected: true, pgvector: false });

    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      success: false,
      error: {
        code: ERROR_CODES.SERVICE_UNAVAILABLE,
        message: 'Required PostgreSQL extension pgvector is not enabled.',
      },
    });
  });

  it('GET /api/v1/health returns 503 without leaking internal DB errors', async () => {
    mockCheckDbHealth.mockRejectedValue(new Error('connection refused to secret host'));

    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      success: false,
      error: {
        code: ERROR_CODES.SERVICE_UNAVAILABLE,
        message: 'Database connection check failed.',
      },
    });
    expect(JSON.stringify(res.body)).not.toContain('secret host');
  });

  it('returns 404 with standard error envelope for unmatched routes', async () => {
    const res = await request(app).get('/api/v1/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      success: false,
      error: {
        code: ERROR_CODES.NOT_FOUND,
        message: 'The requested resource was not found.',
      },
    });
  });

  it('validates body/query/params and normalizes Zod, PG, and unknown errors', async () => {
    const testApp = express();
    testApp.use(express.json());

    testApp.post(
      '/items/:id',
      validate({
        params: z.object({ id: z.string().uuid() }),
        query: z.object({ page: z.coerce.number().int().min(1).default(1) }),
        body: z.object({ title: z.string().min(3) }),
      }),
      (req, res) => {
        const validated = res.locals.validated as {
          params: { id: string };
          query: { page: number };
          body: { title: string };
        };
        sendSuccess(res, { id: validated.params.id, title: req.body.title }, 200, {
          page: validated.query.page,
          limit: 10,
          total: 1,
        });
      },
    );

    testApp.post('/created', (_req, res) => {
      sendCreated(res, { ok: true });
    });

    testApp.delete('/deleted', (_req, res) => {
      sendNoContent(res);
    });

    testApp.get('/pg-conflict', () => {
      throw Object.assign(new Error('duplicate key'), { code: '23505' });
    });

    testApp.get('/pg-bad-ref', () => {
      throw Object.assign(new Error('invalid uuid'), { code: '22P02' });
    });

    testApp.get('/crash', () => {
      throw new Error('sensitive internal detail');
    });

    testApp.use(errorMiddleware);

    const invalidRes = await request(testApp).post('/items/not-a-uuid').send({ title: 'a' });
    expect(invalidRes.status).toBe(400);
    expect(invalidRes.body.success).toBe(false);
    expect(invalidRes.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    expect(invalidRes.body.error.details).toEqual([
      { field: 'title', message: expect.any(String) },
    ]);

    const validRes = await request(testApp)
      .post('/items/11111111-1111-4111-8111-111111111111?page=2')
      .send({ title: 'Valid Title' });
    expect(validRes.status).toBe(200);
    expect(validRes.body).toEqual({
      success: true,
      data: { id: '11111111-1111-4111-8111-111111111111', title: 'Valid Title' },
      meta: { page: 2, limit: 10, total: 1 },
    });

    const createdRes = await request(testApp).post('/created');
    expect(createdRes.status).toBe(201);
    expect(createdRes.body).toEqual({ success: true, data: { ok: true } });

    const noContentRes = await request(testApp).delete('/deleted');
    expect(noContentRes.status).toBe(204);

    const conflictRes = await request(testApp).get('/pg-conflict');
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.error.code).toBe(ERROR_CODES.CONFLICT);

    const badRefRes = await request(testApp).get('/pg-bad-ref');
    expect(badRefRes.status).toBe(400);
    expect(badRefRes.body.error.code).toBe(ERROR_CODES.BAD_REQUEST);

    const crashRes = await request(testApp).get('/crash');
    expect(crashRes.status).toBe(500);
    expect(crashRes.body.error.code).toBe(ERROR_CODES.INTERNAL_ERROR);
    expect(JSON.stringify(crashRes.body)).not.toContain('sensitive internal detail');
  });
});
