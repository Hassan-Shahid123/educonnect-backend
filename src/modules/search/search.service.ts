import { logger } from '../../config/logger.js';
import { DAILY_AI_REQUEST_LIMIT, GEMINI_SEARCH_TIMEOUT_MS } from '../../constants/limits.js';
import { MESSAGES } from '../../constants/messages.js';
import { db, type DbOrTx } from '../../db/index.js';
import { generateEmbedding, isGeminiConfigured } from '../../integrations/gemini.js';
import type { PaginationMeta } from '../../utils/api-response.js';
import { notFound } from '../../utils/app-error.js';
import { getCommunityMembershipState } from '../communities/community.service.js';
import {
  getAiQuotaStatus,
  refundAiQuota,
  reserveAiQuota,
  type AiQuotaStatus,
} from './ai-quota.repository.js';
import {
  searchPostsKeyword,
  searchPostsSemantic,
  type SearchPostsFilters,
  type SearchResultItem,
} from './search.repository.js';
import type { SearchQuery } from './search.schemas.js';

export type { AiQuotaStatus, SearchResultItem };

export type SearchMode = 'semantic' | 'keyword_fallback';
export type SearchFallbackReason = 'ai_unavailable' | 'quota_exceeded';

export interface SearchResponseData {
  query: string;
  mode: SearchMode;
  fallbackReason: SearchFallbackReason | null;
  notice: string | null;
  aiQuota: AiQuotaStatus;
  items: SearchResultItem[];
}

export interface SearchResult {
  data: SearchResponseData;
  meta: PaginationMeta;
}

/**
 * Searches published questions, answers, and resources using `pgvector` semantic similarity,
 * transparently falling back to PostgreSQL `tsvector` keyword search when Gemini is unavailable
 * or the user has reached their 50 requests/day AI limit (FR-032, FR-039, FR-040, BR-10).
 */
export async function searchContent(
  userId: string,
  query: SearchQuery,
  executor: DbOrTx = db,
): Promise<SearchResult> {
  if (query.communityId) {
    const state = await getCommunityMembershipState(userId, query.communityId, executor);
    if (!state) {
      throw notFound(MESSAGES.COMMUNITY_NOT_FOUND);
    }
  }

  const filters: SearchPostsFilters = {
    communityId: query.communityId,
    type: query.type,
    page: query.page,
    limit: query.limit,
  };

  if (!isGeminiConfigured()) {
    const [aiQuota, fallback] = await Promise.all([
      getAiQuotaStatus(userId, DAILY_AI_REQUEST_LIMIT, executor),
      searchPostsKeyword(query.q, filters, executor),
    ]);

    return {
      data: {
        query: query.q,
        mode: 'keyword_fallback',
        fallbackReason: 'ai_unavailable',
        notice: MESSAGES.SEARCH_FALLBACK_UNAVAILABLE,
        aiQuota,
        items: fallback.items,
      },
      meta: fallback.meta,
    };
  }

  const reservation = await reserveAiQuota(userId, DAILY_AI_REQUEST_LIMIT, executor);
  const quotaStatus: AiQuotaStatus = {
    limit: reservation.limit,
    used: reservation.used,
    remaining: reservation.remaining,
  };

  if (!reservation.allowed) {
    const fallback = await searchPostsKeyword(query.q, filters, executor);
    return {
      data: {
        query: query.q,
        mode: 'keyword_fallback',
        fallbackReason: 'quota_exceeded',
        notice: MESSAGES.SEARCH_FALLBACK_QUOTA_EXCEEDED,
        aiQuota: quotaStatus,
        items: fallback.items,
      },
      meta: fallback.meta,
    };
  }

  try {
    const embedded = await generateEmbedding(query.q, {
      taskType: 'RETRIEVAL_QUERY',
      timeoutMs: GEMINI_SEARCH_TIMEOUT_MS,
    });
    const semantic = await searchPostsSemantic(embedded.values, filters, executor);

    return {
      data: {
        query: query.q,
        mode: 'semantic',
        fallbackReason: null,
        notice: null,
        aiQuota: quotaStatus,
        items: semantic.items,
      },
      meta: semantic.meta,
    };
  } catch (err) {
    logger.warn({ err, userId }, 'Semantic search failed; falling back to keyword search');

    const refundedQuota = await refundAiQuota(userId, DAILY_AI_REQUEST_LIMIT, executor);
    const fallback = await searchPostsKeyword(query.q, filters, executor);

    return {
      data: {
        query: query.q,
        mode: 'keyword_fallback',
        fallbackReason: 'ai_unavailable',
        notice: MESSAGES.SEARCH_FALLBACK_UNAVAILABLE,
        aiQuota: refundedQuota,
        items: fallback.items,
      },
      meta: fallback.meta,
    };
  }
}
