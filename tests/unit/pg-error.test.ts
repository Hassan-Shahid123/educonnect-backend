import { describe, expect, it } from 'vitest';
import { extractPgError } from '../../src/utils/pg-error.js';

describe('extractPgError', () => {
  it('extracts code and constraint from a raw PostgreSQL error object', () => {
    const rawErr = { code: '23505', constraint: 'uq_community_code' };
    expect(extractPgError(rawErr)).toEqual(rawErr);
  });

  it('extracts code and constraint from a Drizzle-wrapped error cause', () => {
    const cause = { code: '23505', constraint: 'pk_community_membership' };
    const wrappedErr = new Error('Failed query', { cause });
    expect(extractPgError(wrappedErr)).toEqual(cause);
  });

  it('returns null for non-PostgreSQL errors, null, and primitives', () => {
    expect(extractPgError(new Error('plain error'))).toBeNull();
    expect(extractPgError(new Error('wrapped plain', { cause: new Error('inner') }))).toBeNull();
    expect(extractPgError({ code: 123 })).toBeNull();
    expect(extractPgError(null)).toBeNull();
    expect(extractPgError(undefined)).toBeNull();
    expect(extractPgError('23505')).toBeNull();
  });
});
