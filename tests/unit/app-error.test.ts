import { describe, expect, it, vi } from 'vitest';
import { parseEnv } from '../../src/config/env.js';
import { ERROR_CODES } from '../../src/constants/error-codes.js';
import {
  AppError,
  badRequest,
  conflict,
  forbidden,
  internalError,
  notFound,
  serviceUnavailable,
  tooManyRequests,
  unauthorized,
} from '../../src/utils/app-error.js';

describe('AppError and factory helpers', () => {
  it('constructs an AppError with statusCode, code, message, and optional details', () => {
    const err = new AppError(422, ERROR_CODES.VALIDATION_ERROR, 'Invalid input', [
      { field: 'email', message: 'Required' },
    ]);

    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('AppError');
    expect(err.statusCode).toBe(422);
    expect(err.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    expect(err.message).toBe('Invalid input');
    expect(err.details).toEqual([{ field: 'email', message: 'Required' }]);
  });

  it('creates expected errors from factory helpers', () => {
    expect(badRequest('Bad', [{ field: 'name', message: 'Too short' }])).toMatchObject({
      statusCode: 400,
      code: ERROR_CODES.BAD_REQUEST,
      message: 'Bad',
    });
    expect(unauthorized()).toMatchObject({ statusCode: 401, code: ERROR_CODES.UNAUTHORIZED });
    expect(forbidden()).toMatchObject({ statusCode: 403, code: ERROR_CODES.FORBIDDEN });
    expect(notFound()).toMatchObject({ statusCode: 404, code: ERROR_CODES.NOT_FOUND });
    expect(conflict()).toMatchObject({ statusCode: 409, code: ERROR_CODES.CONFLICT });
    expect(tooManyRequests()).toMatchObject({
      statusCode: 429,
      code: ERROR_CODES.TOO_MANY_REQUESTS,
    });
    expect(serviceUnavailable()).toMatchObject({
      statusCode: 503,
      code: ERROR_CODES.SERVICE_UNAVAILABLE,
    });
    expect(internalError()).toMatchObject({ statusCode: 500, code: ERROR_CODES.INTERNAL_ERROR });
  });
});

describe('parseEnv', () => {
  it('parses valid environment variables with defaults', () => {
    const parsed = parseEnv({
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/educonnect',
    });

    expect(parsed).toEqual({
      NODE_ENV: 'development',
      PORT: 4000,
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/educonnect',
      CORS_ORIGIN: 'http://localhost:3000',
      LOG_LEVEL: 'info',
      BETTER_AUTH_URL: 'http://localhost:4000',
      SUPABASE_STORAGE_BUCKET: 'educonnect-resources',
      GEMINI_EMBEDDING_MODEL: 'gemini-embedding-001',
    });
  });

  it('throws when DATABASE_URL is missing', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => parseEnv({})).toThrow('Invalid environment configuration');
    expect(errorSpy).toHaveBeenCalledOnce();

    errorSpy.mockRestore();
  });
});
