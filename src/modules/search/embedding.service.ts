import { z } from 'zod';
import { logger } from '../../config/logger.js';
import { GEMINI_JOB_TIMEOUT_MS } from '../../constants/limits.js';
import { db, type DbOrTx } from '../../db/index.js';
import { buildPostEmbeddingText, generateEmbedding } from '../../integrations/gemini.js';
import { enqueueUniquePendingEmbedJob } from '../../jobs/job.repository.js';
import type { JobHandlerMap } from '../../jobs/job.runner.js';
import { findPostForEmbedding, updatePostEmbedding } from './embedding.repository.js';

const embedContentPayloadSchema = z.object({
  postId: z.uuid('Job payload postId must be a valid UUID.'),
});

/**
 * Enqueues an asynchronous `embed_content` job for a published question, answer, or resource
 * (SDS Table 5.4: `SS-6: indexContent`). Participates in the caller's transaction when provided.
 */
export async function indexContent(postId: string, executor: DbOrTx = db): Promise<void> {
  await enqueueUniquePendingEmbedJob(postId, executor);
}

/**
 * Processes an `embed_content` background job: loads minimal post content, skips unpublished
 * or comment posts (FR-039), strips PII (FR-042), generates a 768-dim embedding, and persists it.
 */
export async function handleEmbedContentJob(payload: Record<string, unknown>): Promise<void> {
  const { postId } = embedContentPayloadSchema.parse(payload);
  const target = await findPostForEmbedding(postId);

  if (!target || target.status !== 'published' || target.postType === 'comment') {
    logger.debug({ postId }, 'Skipping embedding generation for missing or non-searchable post');
    return;
  }

  const text = buildPostEmbeddingText(target.title, target.body);
  if (!text) {
    logger.debug({ postId }, 'Skipping embedding generation for post with empty text');
    return;
  }

  const result = await generateEmbedding(text, {
    taskType: 'RETRIEVAL_DOCUMENT',
    timeoutMs: GEMINI_JOB_TIMEOUT_MS,
  });

  await updatePostEmbedding(postId, result.values, result.model);
}

/** Registered background job handlers owned by the Search & AI subsystem (SS-6). */
export const searchJobHandlers: JobHandlerMap = {
  embed_content: handleEmbedContentJob,
};
