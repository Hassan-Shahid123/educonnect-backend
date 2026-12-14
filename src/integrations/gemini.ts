import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import {
  EMBEDDING_DIMENSIONS,
  GEMINI_JOB_TIMEOUT_MS,
  MAX_EMBEDDING_INPUT_CHARS,
} from '../constants/limits.js';
import { AppError, badRequest, serviceUnavailable } from '../utils/app-error.js';

export type EmbeddingTaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';

export interface GenerateEmbeddingOptions {
  taskType: EmbeddingTaskType;
  timeoutMs?: number;
}

export interface EmbeddingResult {
  values: number[];
  model: string;
}

const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PAKISTANI_MOBILE_PATTERN =
  /(?<!\w)(?:(?:\+|00)92[\s.-]?|0)3\d{2}[\s.-]?\d{3}[\s.-]?\d{4}(?!\w)/g;
const PAKISTANI_LANDLINE_PATTERN =
  /(?<!\w)(?:(?:\+|00)92[\s.-]?(?:\(\d{2,4}\)|\d{2,4})|\(0\d{2,4}\)|0\d{2,4})[\s.-]\d{3,4}[\s.-]?\d{4}(?!\w)/g;
const INTERNATIONAL_PHONE_PATTERN = /\+\d{1,3}[\s.-]?\d{2,4}[\s.-]?\d{3,4}[\s.-]?\d{3,4}(?!\w)/g;

let cachedClient: GoogleGenAI | null = null;

/** Returns whether a non-empty Gemini API key is configured in the environment. */
export function isGeminiConfigured(): boolean {
  return Boolean(env.GEMINI_API_KEY?.trim());
}

/** Clears the cached Gemini SDK client (used in unit tests). */
export function resetGeminiClient(): void {
  cachedClient = null;
}

/** Lazily initializes and caches the server-side Gemini API client. */
function getGeminiClient(): GoogleGenAI {
  if (cachedClient) {
    return cachedClient;
  }

  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    logger.warn('Gemini API key is not configured');
    throw serviceUnavailable('AI embedding service is not configured.');
  }

  cachedClient = new GoogleGenAI({ apiKey });
  return cachedClient;
}

/**
 * Removes obvious personal identifiers (emails, phone numbers) and caps length
 * before sending minimal text to external AI providers (FR-042).
 */
export function stripPiiForAi(text: string): string {
  return text
    .replace(EMAIL_PATTERN, '[redacted-email]')
    .replace(PAKISTANI_MOBILE_PATTERN, '[redacted-phone]')
    .replace(PAKISTANI_LANDLINE_PATTERN, '[redacted-phone]')
    .replace(INTERNATIONAL_PHONE_PATTERN, '[redacted-phone]')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_EMBEDDING_INPUT_CHARS);
}

/** Builds minimal PII-stripped embedding text from a post's title and body (FR-042). */
export function buildPostEmbeddingText(title: string | null, body: string | null): string {
  const parts = [title?.trim(), body?.trim()].filter((part): part is string => Boolean(part));
  return stripPiiForAi(parts.join('\n\n'));
}

/**
 * L2-normalizes a vector to unit length.
 * Required when truncating `gemini-embedding-001` to 768 dimensions via Matryoshka truncation.
 */
export function normalizeL2(values: number[]): number[] {
  let sumSquares = 0;
  for (const value of values) {
    sumSquares += value * value;
  }

  const norm = Math.sqrt(sumSquares);
  if (!Number.isFinite(norm) || norm === 0) {
    throw serviceUnavailable('AI embedding service returned an invalid vector.');
  }

  return values.map((value) => value / norm);
}

/**
 * Generates an L2-normalized 768-dimensional embedding vector using Gemini's embedding API.
 * Enforces PII stripping, output dimensionality, and a hard timeout.
 */
export async function generateEmbedding(
  text: string,
  options: GenerateEmbeddingOptions,
): Promise<EmbeddingResult> {
  const sanitized = stripPiiForAi(text);
  if (!sanitized) {
    throw badRequest('Embedding input text cannot be empty.');
  }

  const model = env.GEMINI_EMBEDDING_MODEL;
  const timeoutMs = options.timeoutMs ?? GEMINI_JOB_TIMEOUT_MS;
  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      controller.abort();
      reject(new Error(`Gemini embedding request timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    const response = await Promise.race([
      getGeminiClient().models.embedContent({
        model,
        contents: sanitized,
        config: {
          outputDimensionality: EMBEDDING_DIMENSIONS,
          taskType: options.taskType,
          abortSignal: controller.signal,
        },
      }),
      timeoutPromise,
    ]);

    const values = response.embeddings?.[0]?.values;
    if (
      !Array.isArray(values) ||
      values.length !== EMBEDDING_DIMENSIONS ||
      !values.every((entry) => Number.isFinite(entry))
    ) {
      logger.error(
        { model, taskType: options.taskType, receivedLength: values?.length ?? null },
        'Gemini returned an unexpected embedding shape',
      );
      throw serviceUnavailable('AI embedding service returned an invalid embedding.');
    }

    return {
      values: normalizeL2(values),
      model,
    };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }

    logger.warn({ err, model, taskType: options.taskType }, 'Gemini embedding generation failed');
    throw serviceUnavailable('AI embedding service is temporarily unavailable.');
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}
