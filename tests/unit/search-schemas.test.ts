import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  MAX_SEMANTIC_SEARCH_QUERY_LENGTH,
  MIN_SEMANTIC_SEARCH_QUERY_LENGTH,
} from '../../src/constants/limits.js';
import { searchQuerySchema } from '../../src/modules/search/search.schemas.js';

const VALID_UUID = '11111111-1111-4111-8111-111111111111';

describe('searchQuerySchema', () => {
  it('trims q, applies pagination defaults, and accepts valid communityId and type filters', () => {
    expect(searchQuerySchema.parse({ q: '  binary search trees  ' })).toEqual({
      q: 'binary search trees',
      page: 1,
      limit: DEFAULT_PAGE_SIZE,
    });

    for (const type of ['question', 'answer', 'resource'] as const) {
      expect(
        searchQuerySchema.parse({
          q: 'AVL rotations',
          communityId: VALID_UUID,
          type,
          page: '2',
          limit: '15',
        }),
      ).toEqual({
        q: 'AVL rotations',
        communityId: VALID_UUID,
        type,
        page: 2,
        limit: 15,
      });
    }
  });

  it('rejects missing, too-short, or oversized queries', () => {
    expect(searchQuerySchema.safeParse({}).success).toBe(false);
    expect(
      searchQuerySchema.safeParse({ q: 'a'.repeat(MIN_SEMANTIC_SEARCH_QUERY_LENGTH - 1) }).success,
    ).toBe(false);
    expect(searchQuerySchema.safeParse({ q: '   a   ' }).success).toBe(false);
    expect(
      searchQuerySchema.safeParse({ q: 'x'.repeat(MAX_SEMANTIC_SEARCH_QUERY_LENGTH + 1) }).success,
    ).toBe(false);
  });

  it('rejects comment type, malformed communityId, and out-of-range pagination', () => {
    expect(searchQuerySchema.safeParse({ q: 'valid query', type: 'comment' }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: 'valid query', type: 'unknown' }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: 'valid query', communityId: 'not-uuid' }).success).toBe(
      false,
    );
    expect(searchQuerySchema.safeParse({ q: 'valid query', page: '0' }).success).toBe(false);
    expect(
      searchQuerySchema.safeParse({ q: 'valid query', limit: String(MAX_PAGE_SIZE + 1) }).success,
    ).toBe(false);
  });
});
