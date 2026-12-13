import { describe, expect, it, vi } from 'vitest';
import { parseEnv } from '../../src/config/env.js';

const BASE_DEV_ENV = {
  DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/educonnect',
};

const FULL_PROD_ENV = {
  ...BASE_DEV_ENV,
  NODE_ENV: 'production',
  BETTER_AUTH_SECRET: 'super-secret-production-key-at-least-32-chars',
  SUPABASE_URL: 'https://example-project.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  SUPABASE_STORAGE_BUCKET: 'educonnect-resources',
  GEMINI_API_KEY: 'gemini-key',
  RESEND_API_KEY: 'resend-key',
};

describe('parseEnv', () => {
  it('parses minimal development environment with expected defaults', () => {
    const parsed = parseEnv(BASE_DEV_ENV);

    expect(parsed.NODE_ENV).toBe('development');
    expect(parsed.PORT).toBe(4000);
    expect(parsed.CORS_ORIGIN).toBe('http://localhost:3000');
    expect(parsed.LOG_LEVEL).toBe('info');
    expect(parsed.SUPABASE_STORAGE_BUCKET).toBe('educonnect-resources');
    expect(parsed.BETTER_AUTH_SECRET).toBeUndefined();
    expect(parsed.BETTER_AUTH_URL).toBe('http://localhost:4000');
    expect(parsed.GEMINI_EMBEDDING_MODEL).toBe('gemini-embedding-001');
  });

  it('parses a complete production environment', () => {
    const parsed = parseEnv(FULL_PROD_ENV);

    expect(parsed.NODE_ENV).toBe('production');
    expect(parsed.BETTER_AUTH_SECRET).toBe(FULL_PROD_ENV.BETTER_AUTH_SECRET);
    expect(parsed.SUPABASE_URL).toBe(FULL_PROD_ENV.SUPABASE_URL);
    expect(parsed.GEMINI_API_KEY).toBe(FULL_PROD_ENV.GEMINI_API_KEY);
    expect(parsed.GEMINI_EMBEDDING_MODEL).toBe('gemini-embedding-001');
    expect(parsed.RESEND_API_KEY).toBe(FULL_PROD_ENV.RESEND_API_KEY);
  });

  it('accepts a custom GEMINI_EMBEDDING_MODEL and rejects an empty value', () => {
    const parsed = parseEnv({
      ...BASE_DEV_ENV,
      GEMINI_EMBEDDING_MODEL: 'gemini-embedding-002',
    });
    expect(parsed.GEMINI_EMBEDDING_MODEL).toBe('gemini-embedding-002');

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() =>
      parseEnv({
        ...BASE_DEV_ENV,
        GEMINI_EMBEDDING_MODEL: '',
      }),
    ).toThrow(/GEMINI_EMBEDDING_MODEL cannot be empty/);
    errorSpy.mockRestore();
  });

  it('throws when DATABASE_URL is missing', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(() => parseEnv({})).toThrow(/Invalid environment configuration:[\s\S]*DATABASE_URL/);

    errorSpy.mockRestore();
  });

  it('rejects invalid SUPABASE_URL, invalid BETTER_AUTH_URL, and short BETTER_AUTH_SECRET', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(() =>
      parseEnv({
        ...BASE_DEV_ENV,
        SUPABASE_URL: 'not-a-url',
        BETTER_AUTH_URL: 'not-a-url',
        BETTER_AUTH_SECRET: 'too-short',
      }),
    ).toThrow(/BETTER_AUTH_SECRET[\s\S]*BETTER_AUTH_URL[\s\S]*SUPABASE_URL/);

    errorSpy.mockRestore();
  });

  it('requires external and auth secrets when NODE_ENV is production', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(() =>
      parseEnv({
        ...BASE_DEV_ENV,
        NODE_ENV: 'production',
      }),
    ).toThrow(
      /BETTER_AUTH_SECRET is required in production[\s\S]*SUPABASE_URL is required in production[\s\S]*SUPABASE_SERVICE_ROLE_KEY is required in production[\s\S]*GEMINI_API_KEY is required in production/,
    );

    errorSpy.mockRestore();
  });
});
