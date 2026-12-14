import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ERROR_CODES } from '../../src/constants/error-codes.js';
import { EMBEDDING_DIMENSIONS, MAX_EMBEDDING_INPUT_CHARS } from '../../src/constants/limits.js';
import { AppError } from '../../src/utils/app-error.js';

const { mockEmbedContent, mockGoogleGenAI, mockLoggerWarn, mockLoggerError } = vi.hoisted(() => {
  const embedContent = vi.fn();
  const googleGenAI = vi.fn(function MockGoogleGenAI() {
    return {
      models: { embedContent },
    };
  });
  const loggerWarn = vi.fn();
  const loggerError = vi.fn();

  return {
    mockEmbedContent: embedContent,
    mockGoogleGenAI: googleGenAI,
    mockLoggerWarn: loggerWarn,
    mockLoggerError: loggerError,
  };
});

vi.mock('@google/genai', () => ({
  GoogleGenAI: mockGoogleGenAI,
}));

vi.mock('../../src/config/logger.js', () => ({
  logger: {
    warn: mockLoggerWarn,
    error: mockLoggerError,
  },
}));

import {
  buildPostEmbeddingText,
  generateEmbedding,
  isGeminiConfigured,
  normalizeL2,
  resetGeminiClient,
  stripPiiForAi,
} from '../../src/integrations/gemini.js';

function makeRawVector(length = EMBEDDING_DIMENSIONS, fill = 2): number[] {
  return Array.from({ length }, (_, index) => (index === 0 ? fill : 0));
}

describe('Gemini embeddings adapter', () => {
  beforeEach(() => {
    resetGeminiClient();
    mockEmbedContent.mockReset();
    mockGoogleGenAI.mockClear();
    mockLoggerWarn.mockReset();
    mockLoggerError.mockReset();
  });

  describe('stripPiiForAi & buildPostEmbeddingText (FR-042)', () => {
    it('redacts emails and Pakistani mobile/landline/international phones while preserving academic text', () => {
      const input = [
        'Contact alice.student@nu.edu.pk for CS-201 notes on 2026-12-14.',
        'Mobile: 03001234567, 0300-1234567, +92 321 123 4567, 0092 333 1234567.',
        'Landline: 051-1234567, (042) 3571-2345, +92-21-35678901, intl +44 20 7946 0958.',
        'Complexity is O(n log n) with 1024 nodes and pi = 3.14159265.',
      ].join('\n');

      const sanitized = stripPiiForAi(input);

      expect(sanitized).toContain('[redacted-email]');
      expect(sanitized).not.toContain('alice.student@nu.edu.pk');
      expect(sanitized).not.toContain('03001234567');
      expect(sanitized).not.toContain('0300-1234567');
      expect(sanitized).not.toContain('321 123 4567');
      expect(sanitized).not.toContain('333 1234567');
      expect(sanitized).not.toContain('051-1234567');
      expect(sanitized).not.toContain('3571-2345');
      expect(sanitized).not.toContain('35678901');
      expect(sanitized).not.toContain('7946 0958');
      expect(sanitized).toContain('[redacted-phone]');
      expect(sanitized).toContain('CS-201');
      expect(sanitized).toContain('2026-12-14');
      expect(sanitized).toContain('O(n log n)');
      expect(sanitized).toContain('1024');
      expect(sanitized).toContain('3.14159265');
    });

    it('collapses whitespace, caps length, and combines nullable post title/body', () => {
      const oversized = `  Hello   world\n\n\n\n${'a'.repeat(MAX_EMBEDDING_INPUT_CHARS + 50)}  `;
      const cleaned = stripPiiForAi(oversized);

      expect(cleaned.startsWith('Hello world\n\na')).toBe(true);
      expect(cleaned.length).toBe(MAX_EMBEDDING_INPUT_CHARS);

      expect(buildPostEmbeddingText('AVL Trees', 'Balance factor is at most 1.')).toBe(
        'AVL Trees\n\nBalance factor is at most 1.',
      );
      expect(buildPostEmbeddingText(null, 'Answer body with test@edu.pk')).toBe(
        'Answer body with [redacted-email]',
      );
      expect(buildPostEmbeddingText('Resource Title', null)).toBe('Resource Title');
    });
  });

  describe('normalizeL2', () => {
    it('normalizes vectors to unit length and rejects zero vectors', () => {
      const normalized = normalizeL2([3, 4]);
      expect(normalized[0]).toBeCloseTo(0.6, 6);
      expect(normalized[1]).toBeCloseTo(0.8, 6);
      expect(Math.hypot(...normalized)).toBeCloseTo(1, 6);

      expect(() => normalizeL2([0, 0, 0])).toThrow(AppError);
      expect(() => normalizeL2([0, 0, 0])).toThrow(/invalid vector/i);
    });
  });

  describe('generateEmbedding', () => {
    it('generates an L2-normalized 768-dim embedding with PII-stripped text', async () => {
      expect(isGeminiConfigured()).toBe(true);
      mockEmbedContent.mockResolvedValue({
        embeddings: [{ values: makeRawVector(EMBEDDING_DIMENSIONS, 5) }],
      });

      const result = await generateEmbedding('Reach me at user@nu.edu.pk about AVL trees', {
        taskType: 'RETRIEVAL_QUERY',
      });

      expect(mockGoogleGenAI).toHaveBeenCalledOnce();
      expect(mockEmbedContent).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'gemini-embedding-001',
          contents: 'Reach me at [redacted-email] about AVL trees',
          config: expect.objectContaining({
            outputDimensionality: EMBEDDING_DIMENSIONS,
            taskType: 'RETRIEVAL_QUERY',
            abortSignal: expect.any(AbortSignal),
          }),
        }),
      );
      expect(result.model).toBe('gemini-embedding-001');
      expect(result.values).toHaveLength(EMBEDDING_DIMENSIONS);
      expect(result.values[0]).toBeCloseTo(1, 6);
      expect(Math.hypot(...result.values)).toBeCloseTo(1, 6);
    });

    it('rejects empty or whitespace-only text with 400 BAD_REQUEST', async () => {
      await expect(
        generateEmbedding('   \n\t  ', { taskType: 'RETRIEVAL_QUERY' }),
      ).rejects.toMatchObject({
        statusCode: 400,
        code: ERROR_CODES.BAD_REQUEST,
      });
      expect(mockEmbedContent).not.toHaveBeenCalled();
    });

    it('throws 503 SERVICE_UNAVAILABLE when Gemini returns wrong dimensions or NaN', async () => {
      mockEmbedContent.mockResolvedValueOnce({
        embeddings: [{ values: [0.1, 0.2, 0.3] }],
      });

      await expect(
        generateEmbedding('Binary heaps', { taskType: 'RETRIEVAL_DOCUMENT' }),
      ).rejects.toMatchObject({
        statusCode: 503,
        code: ERROR_CODES.SERVICE_UNAVAILABLE,
      });

      const nanVector = makeRawVector(EMBEDDING_DIMENSIONS, 1);
      nanVector[10] = Number.NaN;
      mockEmbedContent.mockResolvedValueOnce({
        embeddings: [{ values: nanVector }],
      });

      await expect(
        generateEmbedding('Binary heaps', { taskType: 'RETRIEVAL_DOCUMENT' }),
      ).rejects.toMatchObject({
        statusCode: 503,
        code: ERROR_CODES.SERVICE_UNAVAILABLE,
      });
      expect(mockLoggerError).toHaveBeenCalledTimes(2);
    });

    it('throws 503 SERVICE_UNAVAILABLE when SDK rejects or times out', async () => {
      mockEmbedContent.mockRejectedValueOnce(new Error('quota exhausted upstream'));

      await expect(
        generateEmbedding('Quicksort partitioning', { taskType: 'RETRIEVAL_QUERY' }),
      ).rejects.toMatchObject({
        statusCode: 503,
        code: ERROR_CODES.SERVICE_UNAVAILABLE,
      });

      mockEmbedContent.mockImplementationOnce(() => new Promise(() => undefined));

      await expect(
        generateEmbedding('Merge sort recurrence', {
          taskType: 'RETRIEVAL_QUERY',
          timeoutMs: 20,
        }),
      ).rejects.toMatchObject({
        statusCode: 503,
        code: ERROR_CODES.SERVICE_UNAVAILABLE,
      });
      expect(mockLoggerWarn).toHaveBeenCalledTimes(2);
    });

    it('reports unconfigured and throws 503 when GEMINI_API_KEY is missing', async () => {
      vi.resetModules();
      vi.doMock('../../src/config/env.js', () => ({
        env: {
          GEMINI_API_KEY: undefined,
          GEMINI_EMBEDDING_MODEL: 'gemini-embedding-001',
        },
      }));

      const unconfigured = await import('../../src/integrations/gemini.js');
      expect(unconfigured.isGeminiConfigured()).toBe(false);

      await expect(
        unconfigured.generateEmbedding('Graph traversal', { taskType: 'RETRIEVAL_QUERY' }),
      ).rejects.toMatchObject({
        statusCode: 503,
        code: ERROR_CODES.SERVICE_UNAVAILABLE,
      });
    });
  });
});
