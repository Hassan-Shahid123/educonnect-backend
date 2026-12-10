import { z } from 'zod';
import { ACCOUNT_STATUSES } from '../../db/schema/auth.js';

export const userIdParamsSchema = z.object({
  userId: z.uuid('User ID must be a valid UUID.'),
});

export const updateAccountStatusBodySchema = z.object({
  status: z.enum(ACCOUNT_STATUSES),
  suspensionReason: z
    .string()
    .trim()
    .min(1, 'Suspension reason cannot be empty.')
    .max(500, 'Suspension reason must be 500 characters or fewer.')
    .nullable()
    .optional(),
});

export type UserIdParams = z.infer<typeof userIdParamsSchema>;
export type UpdateAccountStatusBody = z.infer<typeof updateAccountStatusBodySchema>;
