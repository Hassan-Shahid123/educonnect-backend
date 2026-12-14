import { z } from 'zod';
import {
  MAX_SEMANTIC_SEARCH_QUERY_LENGTH,
  MIN_SEMANTIC_SEARCH_QUERY_LENGTH,
} from '../../constants/limits.js';
import { paginationQueryFields } from '../../utils/pagination.js';

export const SEARCHABLE_POST_TYPES = ['question', 'answer', 'resource'] as const;
export type SearchablePostType = (typeof SEARCHABLE_POST_TYPES)[number];

export const searchQuerySchema = z.object({
  q: z
    .string({ message: 'Search query is required.' })
    .trim()
    .min(
      MIN_SEMANTIC_SEARCH_QUERY_LENGTH,
      `Search query must be at least ${MIN_SEMANTIC_SEARCH_QUERY_LENGTH} characters.`,
    )
    .max(
      MAX_SEMANTIC_SEARCH_QUERY_LENGTH,
      `Search query must be ${MAX_SEMANTIC_SEARCH_QUERY_LENGTH} characters or fewer.`,
    ),
  communityId: z.uuid('Community ID must be a valid UUID.').optional(),
  type: z
    .enum(SEARCHABLE_POST_TYPES, {
      message: 'Type must be question, answer, or resource.',
    })
    .optional(),
  ...paginationQueryFields,
});

export type SearchQuery = z.infer<typeof searchQuerySchema>;
