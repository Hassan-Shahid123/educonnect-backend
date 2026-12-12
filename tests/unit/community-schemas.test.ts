import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PAGE_SIZE,
  MAX_COMMUNITY_CODE_LENGTH,
  MAX_COMMUNITY_DESCRIPTION_LENGTH,
  MAX_COMMUNITY_NAME_LENGTH,
  MAX_PAGE_SIZE,
  MAX_SEARCH_QUERY_LENGTH,
} from '../../src/constants/limits.js';
import {
  adminListCommunitiesQuerySchema,
  communityIdParamsSchema,
  createCommunityBodySchema,
  listCommunitiesQuerySchema,
  listMyCommunitiesQuerySchema,
  updateCommunityBodySchema,
} from '../../src/modules/communities/community.schemas.js';

describe('community.schemas', () => {
  describe('communityIdParamsSchema', () => {
    it('accepts a valid UUID and rejects invalid strings', () => {
      const validId = '11111111-1111-4111-8111-111111111111';
      expect(communityIdParamsSchema.parse({ communityId: validId })).toEqual({
        communityId: validId,
      });

      expect(communityIdParamsSchema.safeParse({ communityId: 'not-a-uuid' }).success).toBe(false);
      expect(communityIdParamsSchema.safeParse({}).success).toBe(false);
    });
  });

  describe('createCommunityBodySchema', () => {
    it('trims and uppercases course code, trims name and description, and normalizes blank description to null', () => {
      expect(
        createCommunityBodySchema.parse({
          code: '  cs-101/a  ',
          name: '  Intro to Computer Science  ',
          description: '  Foundations of CS  ',
        }),
      ).toEqual({
        code: 'CS-101/A',
        name: 'Intro to Computer Science',
        description: 'Foundations of CS',
      });

      expect(
        createCommunityBodySchema.parse({
          code: 'math 201',
          name: 'Linear Algebra',
          description: '   ',
        }),
      ).toEqual({
        code: 'MATH 201',
        name: 'Linear Algebra',
        description: null,
      });

      expect(
        createCommunityBodySchema.parse({
          code: 'ENG101',
          name: 'Academic Writing',
        }),
      ).toEqual({
        code: 'ENG101',
        name: 'Academic Writing',
      });
    });

    it('rejects invalid course codes, short/long names, and oversized descriptions', () => {
      expect(createCommunityBodySchema.safeParse({ code: 'A', name: 'Valid Name' }).success).toBe(
        false,
      );
      expect(
        createCommunityBodySchema.safeParse({
          code: 'A'.repeat(MAX_COMMUNITY_CODE_LENGTH + 1),
          name: 'Valid Name',
        }).success,
      ).toBe(false);
      expect(
        createCommunityBodySchema.safeParse({ code: '-CS101', name: 'Valid Name' }).success,
      ).toBe(false);
      expect(
        createCommunityBodySchema.safeParse({ code: 'CS@101', name: 'Valid Name' }).success,
      ).toBe(false);
      expect(createCommunityBodySchema.safeParse({ code: 'CS101', name: 'X' }).success).toBe(false);
      expect(
        createCommunityBodySchema.safeParse({
          code: 'CS101',
          name: 'X'.repeat(MAX_COMMUNITY_NAME_LENGTH + 1),
        }).success,
      ).toBe(false);
      expect(
        createCommunityBodySchema.safeParse({
          code: 'CS101',
          name: 'Valid Name',
          description: 'D'.repeat(MAX_COMMUNITY_DESCRIPTION_LENGTH + 1),
        }).success,
      ).toBe(false);
    });
  });

  describe('updateCommunityBodySchema', () => {
    it('rejects an empty update payload', () => {
      const result = updateCommunityBodySchema.safeParse({});
      expect(result.success).toBe(false);
    });

    it('accepts partial updates including clearing description to null', () => {
      expect(updateCommunityBodySchema.parse({ code: ' cs-202 ' })).toEqual({ code: 'CS-202' });
      expect(updateCommunityBodySchema.parse({ name: ' Data Structures ' })).toEqual({
        name: 'Data Structures',
      });
      expect(updateCommunityBodySchema.parse({ description: null })).toEqual({
        description: null,
      });
      expect(updateCommunityBodySchema.parse({ description: '   ' })).toEqual({
        description: null,
      });
    });
  });

  describe('query schemas', () => {
    it('applies pagination defaults, coerces numeric strings, and strips blank search', () => {
      expect(listCommunitiesQuerySchema.parse({})).toEqual({
        page: 1,
        limit: DEFAULT_PAGE_SIZE,
      });

      expect(listCommunitiesQuerySchema.parse({ search: '  ', page: '2', limit: '15' })).toEqual({
        search: undefined,
        page: 2,
        limit: 15,
      });

      expect(adminListCommunitiesQuerySchema.parse({ search: ' cs ', status: 'archived' })).toEqual(
        {
          search: 'cs',
          status: 'archived',
          page: 1,
          limit: DEFAULT_PAGE_SIZE,
        },
      );

      expect(listMyCommunitiesQuerySchema.parse({})).toEqual({
        status: 'all',
        page: 1,
        limit: DEFAULT_PAGE_SIZE,
      });
    });

    it('rejects out-of-range pagination, oversized search, and invalid status filters', () => {
      expect(listCommunitiesQuerySchema.safeParse({ page: '0' }).success).toBe(false);
      expect(
        listCommunitiesQuerySchema.safeParse({ limit: String(MAX_PAGE_SIZE + 1) }).success,
      ).toBe(false);
      expect(
        listCommunitiesQuerySchema.safeParse({
          search: 's'.repeat(MAX_SEARCH_QUERY_LENGTH + 1),
        }).success,
      ).toBe(false);
      expect(adminListCommunitiesQuerySchema.safeParse({ status: 'deleted' }).success).toBe(false);
      expect(listMyCommunitiesQuerySchema.safeParse({ status: 'pending' }).success).toBe(false);
    });
  });
});
