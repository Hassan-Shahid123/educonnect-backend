import { z } from 'zod';
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '../constants/limits.js';
import type { PaginationMeta } from './api-response.js';

export interface PaginatedResult<T> {
  items: T[];
  meta: PaginationMeta;
}

export function getPaginationOffset(page: number, limit: number): number {
  return (page - 1) * limit;
}

export function buildPaginatedResult<T>(
  items: T[],
  page: number,
  limit: number,
  total: number,
): PaginatedResult<T> {
  return {
    items,
    meta: { page, limit, total },
  };
}

export const paginationQueryFields = {
  page: z.coerce.number().int().min(1, 'Page must be at least 1.').default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1, 'Limit must be at least 1.')
    .max(MAX_PAGE_SIZE, `Limit must be ${MAX_PAGE_SIZE} or fewer.`)
    .default(DEFAULT_PAGE_SIZE),
};
