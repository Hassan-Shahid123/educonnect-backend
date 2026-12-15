import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  MAX_POST_BODY_LENGTH,
  MAX_POST_TITLE_LENGTH,
  MIN_POST_TITLE_LENGTH,
} from '../../src/constants/limits.js';
import {
  createResourceBodySchema,
  listResourcesQuerySchema,
  resourceIdParamsSchema,
  updateResourceBodySchema,
} from '../../src/modules/resources/resource.schemas.js';
import { RESOURCE_FILE_TYPES } from '../../src/modules/resources/resource.types.js';

const VALID_UUID = '11111111-1111-4111-8111-111111111111';

describe('resource.schemas', () => {
  describe('resourceIdParamsSchema', () => {
    it('accepts valid UUIDs and rejects invalid IDs', () => {
      expect(resourceIdParamsSchema.parse({ resourceId: VALID_UUID })).toEqual({
        resourceId: VALID_UUID,
      });
      expect(resourceIdParamsSchema.safeParse({ resourceId: 'not-a-uuid' }).success).toBe(false);
      expect(resourceIdParamsSchema.safeParse({}).success).toBe(false);
    });
  });

  describe('createResourceBodySchema', () => {
    it('trims valid titles and normalizes optional/empty descriptions to null', () => {
      expect(
        createResourceBodySchema.parse({
          title: '  Week 3 AVL Tree Slides  ',
          description: '  Covers rotations and balance factors.  ',
        }),
      ).toEqual({
        title: 'Week 3 AVL Tree Slides',
        description: 'Covers rotations and balance factors.',
      });

      expect(createResourceBodySchema.parse({ title: 'Lecture Notes' })).toEqual({
        title: 'Lecture Notes',
      });
      expect(
        createResourceBodySchema.parse({ title: 'Lecture Notes', description: '   ' }),
      ).toEqual({
        title: 'Lecture Notes',
        description: null,
      });
      expect(createResourceBodySchema.parse({ title: 'Lecture Notes', description: null })).toEqual(
        {
          title: 'Lecture Notes',
          description: null,
        },
      );
    });

    it('rejects too-short/too-long titles and oversized descriptions', () => {
      expect(
        createResourceBodySchema.safeParse({ title: 'a'.repeat(MIN_POST_TITLE_LENGTH - 1) })
          .success,
      ).toBe(false);
      expect(
        createResourceBodySchema.safeParse({ title: 'a'.repeat(MAX_POST_TITLE_LENGTH + 1) })
          .success,
      ).toBe(false);
      expect(
        createResourceBodySchema.safeParse({
          title: 'Valid title',
          description: 'd'.repeat(MAX_POST_BODY_LENGTH + 1),
        }).success,
      ).toBe(false);
    });
  });

  describe('updateResourceBodySchema', () => {
    it('rejects empty updates and accepts partial title or description updates', () => {
      expect(updateResourceBodySchema.safeParse({}).success).toBe(false);
      expect(updateResourceBodySchema.parse({ title: '  Updated Slides  ' })).toEqual({
        title: 'Updated Slides',
      });
      expect(updateResourceBodySchema.parse({ description: '  Revised notes  ' })).toEqual({
        description: 'Revised notes',
      });
      expect(updateResourceBodySchema.parse({ description: '' })).toEqual({
        description: null,
      });
      expect(updateResourceBodySchema.parse({ description: null })).toEqual({
        description: null,
      });
    });
  });

  describe('listResourcesQuerySchema', () => {
    it('applies pagination defaults and accepts all 7 supported file type filters', () => {
      expect(listResourcesQuerySchema.parse({})).toEqual({
        page: 1,
        limit: DEFAULT_PAGE_SIZE,
      });

      for (const fileType of RESOURCE_FILE_TYPES) {
        expect(listResourcesQuerySchema.parse({ type: fileType, page: '2', limit: '10' })).toEqual({
          type: fileType,
          page: 2,
          limit: 10,
        });
      }
    });

    it('rejects unknown file types and out-of-range pagination', () => {
      expect(listResourcesQuerySchema.safeParse({ type: 'exe' }).success).toBe(false);
      expect(listResourcesQuerySchema.safeParse({ type: 'application/pdf' }).success).toBe(false);
      expect(listResourcesQuerySchema.safeParse({ page: '0' }).success).toBe(false);
      expect(listResourcesQuerySchema.safeParse({ limit: String(MAX_PAGE_SIZE + 1) }).success).toBe(
        false,
      );
    });
  });
});
