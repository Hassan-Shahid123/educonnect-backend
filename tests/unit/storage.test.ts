import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ERROR_CODES } from '../../src/constants/error-codes.js';
import { AppError } from '../../src/utils/app-error.js';

const { mockUpload, mockRemove, mockCreateSignedUrl, mockFrom, mockCreateClient, mockLoggerError } =
  vi.hoisted(() => {
    const upload = vi.fn();
    const remove = vi.fn();
    const createSignedUrl = vi.fn();
    const from = vi.fn(() => ({
      upload,
      remove,
      createSignedUrl,
    }));
    const createClient = vi.fn(() => ({
      storage: { from },
    }));
    const loggerError = vi.fn();

    return {
      mockUpload: upload,
      mockRemove: remove,
      mockCreateSignedUrl: createSignedUrl,
      mockFrom: from,
      mockCreateClient: createClient,
      mockLoggerError: loggerError,
    };
  });

vi.mock('@supabase/supabase-js', () => ({
  createClient: mockCreateClient,
}));

vi.mock('../../src/config/logger.js', () => ({
  logger: {
    error: mockLoggerError,
  },
}));

import {
  DEFAULT_SIGNED_URL_EXPIRY_SECONDS,
  createSignedUrl,
  deleteFile,
  deleteFiles,
  uploadFile,
} from '../../src/integrations/storage.js';

describe('Supabase Storage adapter', () => {
  beforeEach(() => {
    mockUpload.mockReset();
    mockRemove.mockReset();
    mockCreateSignedUrl.mockReset();
    mockFrom.mockClear();
    mockCreateClient.mockClear();
    mockLoggerError.mockReset();
  });

  it('uploads a file with contentType and default upsert=false', async () => {
    const body = Buffer.from('hello world');
    mockUpload.mockResolvedValue({
      data: {
        path: 'courses/cs101/notes.pdf',
        fullPath: 'educonnect-resources/courses/cs101/notes.pdf',
      },
      error: null,
    });

    const result = await uploadFile({
      path: 'courses/cs101/notes.pdf',
      body,
      contentType: 'application/pdf',
    });

    expect(mockFrom).toHaveBeenCalledWith('educonnect-resources');
    expect(mockUpload).toHaveBeenCalledWith('courses/cs101/notes.pdf', body, {
      contentType: 'application/pdf',
      upsert: false,
    });
    expect(result).toEqual({
      path: 'courses/cs101/notes.pdf',
      fullPath: 'educonnect-resources/courses/cs101/notes.pdf',
    });
  });

  it('passes explicit upsert=true when uploading a replacement file', async () => {
    const body = new Uint8Array([1, 2, 3]);
    mockUpload.mockResolvedValue({
      data: {
        path: 'courses/cs101/notes.pdf',
        fullPath: 'educonnect-resources/courses/cs101/notes.pdf',
      },
      error: null,
    });

    await uploadFile({
      path: 'courses/cs101/notes.pdf',
      body,
      contentType: 'application/pdf',
      upsert: true,
    });

    expect(mockUpload).toHaveBeenCalledWith('courses/cs101/notes.pdf', body, {
      contentType: 'application/pdf',
      upsert: true,
    });
  });

  it('throws 503 SERVICE_UNAVAILABLE when upload fails without leaking upstream message', async () => {
    mockUpload.mockResolvedValue({
      data: null,
      error: new Error('upstream storage token mismatch'),
    });

    const promise = uploadFile({
      path: 'courses/cs101/notes.pdf',
      body: Buffer.from('pdf'),
      contentType: 'application/pdf',
    });

    await expect(promise).rejects.toBeInstanceOf(AppError);
    await expect(promise).rejects.toMatchObject({
      statusCode: 503,
      code: ERROR_CODES.SERVICE_UNAVAILABLE,
      message: 'Failed to upload file to storage.',
    });
    expect(mockLoggerError).toHaveBeenCalledOnce();
  });

  it('deletes single and multiple files, and skips empty arrays', async () => {
    mockRemove.mockResolvedValue({ data: [], error: null });

    await deleteFiles([]);
    expect(mockRemove).not.toHaveBeenCalled();

    await deleteFile('courses/cs101/old.pdf');
    expect(mockRemove).toHaveBeenCalledWith(['courses/cs101/old.pdf']);

    await deleteFiles(['a.pdf', 'b.pdf']);
    expect(mockRemove).toHaveBeenCalledWith(['a.pdf', 'b.pdf']);
  });

  it('throws 503 SERVICE_UNAVAILABLE when delete fails', async () => {
    mockRemove.mockResolvedValue({
      data: null,
      error: new Error('bucket unreachable'),
    });

    await expect(deleteFile('courses/cs101/old.pdf')).rejects.toMatchObject({
      statusCode: 503,
      code: ERROR_CODES.SERVICE_UNAVAILABLE,
      message: 'Failed to delete file from storage.',
    });
    expect(mockLoggerError).toHaveBeenCalledOnce();
  });

  it('creates a signed URL with default 300s expiry and optional custom expiry/download', async () => {
    mockCreateSignedUrl.mockResolvedValue({
      data: { signedUrl: 'https://test-project.supabase.co/storage/v1/object/sign/...' },
      error: null,
    });

    const defaultUrl = await createSignedUrl('courses/cs101/notes.pdf');
    expect(defaultUrl).toContain('https://test-project.supabase.co/');
    expect(mockCreateSignedUrl).toHaveBeenCalledWith(
      'courses/cs101/notes.pdf',
      DEFAULT_SIGNED_URL_EXPIRY_SECONDS,
      undefined,
    );

    await createSignedUrl('courses/cs101/notes.pdf', {
      expiresInSeconds: 60,
      download: 'lecture-1.pdf',
    });
    expect(mockCreateSignedUrl).toHaveBeenCalledWith('courses/cs101/notes.pdf', 60, {
      download: 'lecture-1.pdf',
    });
  });

  it('throws 503 SERVICE_UNAVAILABLE when signed URL generation fails', async () => {
    mockCreateSignedUrl.mockResolvedValue({
      data: null,
      error: new Error('object not found'),
    });

    await expect(createSignedUrl('missing.pdf')).rejects.toMatchObject({
      statusCode: 503,
      code: ERROR_CODES.SERVICE_UNAVAILABLE,
      message: 'Failed to generate signed file URL.',
    });
    expect(mockLoggerError).toHaveBeenCalledOnce();
  });

  it('throws 503 SERVICE_UNAVAILABLE when Supabase Storage env vars are missing', async () => {
    vi.resetModules();
    vi.doMock('../../src/config/env.js', () => ({
      env: {
        SUPABASE_URL: undefined,
        SUPABASE_SERVICE_ROLE_KEY: undefined,
        SUPABASE_STORAGE_BUCKET: 'educonnect-resources',
      },
    }));

    const unconfiguredStorage = await import('../../src/integrations/storage.js');

    await expect(
      unconfiguredStorage.uploadFile({
        path: 'test.txt',
        body: Buffer.from('hi'),
        contentType: 'text/plain',
      }),
    ).rejects.toMatchObject({
      statusCode: 503,
      code: ERROR_CODES.SERVICE_UNAVAILABLE,
      message: 'File storage service is not configured.',
    });
  });
});
