import { z } from 'zod';
import {
  MAX_POST_BODY_LENGTH,
  MAX_POST_TITLE_LENGTH,
  MIN_POST_TITLE_LENGTH,
} from '../../constants/limits.js';
import { paginationQueryFields } from '../../utils/pagination.js';
import { RESOURCE_FILE_TYPES } from './resource.types.js';

export const resourceIdParamsSchema = z.object({
  resourceId: z.uuid('Resource ID must be a valid UUID.'),
});

const resourceTitleSchema = z
  .string()
  .trim()
  .min(MIN_POST_TITLE_LENGTH, `Title must be at least ${MIN_POST_TITLE_LENGTH} characters.`)
  .max(MAX_POST_TITLE_LENGTH, `Title must be ${MAX_POST_TITLE_LENGTH} characters or fewer.`);

const resourceDescriptionSchema = z
  .string()
  .trim()
  .max(MAX_POST_BODY_LENGTH, `Description must be ${MAX_POST_BODY_LENGTH} characters or fewer.`)
  .transform((value) => (value.length === 0 ? null : value))
  .nullable()
  .optional();

export const createResourceBodySchema = z.object({
  title: resourceTitleSchema,
  description: resourceDescriptionSchema,
});

export const updateResourceBodySchema = z
  .object({
    title: resourceTitleSchema.optional(),
    description: resourceDescriptionSchema,
  })
  .refine((data) => data.title !== undefined || data.description !== undefined, {
    message: 'At least one field (title or description) must be provided.',
  });

export const listResourcesQuerySchema = z.object({
  type: z.enum(RESOURCE_FILE_TYPES).optional(),
  ...paginationQueryFields,
});

export type ResourceIdParams = z.infer<typeof resourceIdParamsSchema>;
export type CreateResourceBody = z.infer<typeof createResourceBodySchema>;
export type UpdateResourceBody = z.infer<typeof updateResourceBodySchema>;
export type ListResourcesQuery = z.infer<typeof listResourcesQuerySchema>;
