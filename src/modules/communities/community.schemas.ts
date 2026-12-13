import { z } from 'zod';
import {
  MAX_COMMUNITY_CODE_LENGTH,
  MAX_COMMUNITY_DESCRIPTION_LENGTH,
  MAX_COMMUNITY_NAME_LENGTH,
  MAX_SEARCH_QUERY_LENGTH,
  MIN_COMMUNITY_CODE_LENGTH,
  MIN_COMMUNITY_NAME_LENGTH,
} from '../../constants/limits.js';
import { paginationQueryFields } from '../../utils/pagination.js';

export const COMMUNITY_STATUS_FILTERS = ['active', 'archived', 'all'] as const;
export type CommunityStatusFilter = (typeof COMMUNITY_STATUS_FILTERS)[number];

const COURSE_CODE_REGEX = /^[A-Z0-9][A-Z0-9\s\-/]*$/;

export const communityIdParamsSchema = z.object({
  communityId: z.uuid('Community ID must be a valid UUID.'),
});

const courseCodeSchema = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .pipe(
    z
      .string()
      .min(
        MIN_COMMUNITY_CODE_LENGTH,
        `Course code must be at least ${MIN_COMMUNITY_CODE_LENGTH} characters.`,
      )
      .max(
        MAX_COMMUNITY_CODE_LENGTH,
        `Course code must be ${MAX_COMMUNITY_CODE_LENGTH} characters or fewer.`,
      )
      .regex(
        COURSE_CODE_REGEX,
        'Course code must start with a letter or number and contain only letters, numbers, spaces, hyphens, or slashes.',
      ),
  );

const courseNameSchema = z
  .string()
  .trim()
  .min(
    MIN_COMMUNITY_NAME_LENGTH,
    `Course name must be at least ${MIN_COMMUNITY_NAME_LENGTH} characters.`,
  )
  .max(
    MAX_COMMUNITY_NAME_LENGTH,
    `Course name must be ${MAX_COMMUNITY_NAME_LENGTH} characters or fewer.`,
  );

const courseDescriptionSchema = z
  .string()
  .trim()
  .max(
    MAX_COMMUNITY_DESCRIPTION_LENGTH,
    `Description must be ${MAX_COMMUNITY_DESCRIPTION_LENGTH} characters or fewer.`,
  )
  .transform((value) => (value.length === 0 ? null : value))
  .nullable()
  .optional();

export const createCommunityBodySchema = z.object({
  code: courseCodeSchema,
  name: courseNameSchema,
  description: courseDescriptionSchema,
});

export const updateCommunityBodySchema = z
  .object({
    code: courseCodeSchema.optional(),
    name: courseNameSchema.optional(),
    description: courseDescriptionSchema,
  })
  .refine(
    (data) => data.code !== undefined || data.name !== undefined || data.description !== undefined,
    {
      message: 'At least one field (code, name, or description) must be provided.',
    },
  );

const searchQuerySchema = z
  .string()
  .trim()
  .max(
    MAX_SEARCH_QUERY_LENGTH,
    `Search query must be ${MAX_SEARCH_QUERY_LENGTH} characters or fewer.`,
  )
  .transform((value) => (value.length === 0 ? undefined : value))
  .optional();

export const listCommunitiesQuerySchema = z.object({
  search: searchQuerySchema,
  ...paginationQueryFields,
});

export const adminListCommunitiesQuerySchema = z.object({
  search: searchQuerySchema,
  status: z.enum(COMMUNITY_STATUS_FILTERS).default('all'),
  ...paginationQueryFields,
});

export const listMyCommunitiesQuerySchema = z.object({
  status: z.enum(COMMUNITY_STATUS_FILTERS).default('all'),
  ...paginationQueryFields,
});

export type CommunityIdParams = z.infer<typeof communityIdParamsSchema>;
export type CreateCommunityBody = z.infer<typeof createCommunityBodySchema>;
export type UpdateCommunityBody = z.infer<typeof updateCommunityBodySchema>;
export type ListCommunitiesQuery = z.infer<typeof listCommunitiesQuerySchema>;
export type AdminListCommunitiesQuery = z.infer<typeof adminListCommunitiesQuerySchema>;
export type ListMyCommunitiesQuery = z.infer<typeof listMyCommunitiesQuerySchema>;
