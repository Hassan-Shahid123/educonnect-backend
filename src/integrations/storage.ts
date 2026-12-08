import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { serviceUnavailable } from '../utils/app-error.js';

export const DEFAULT_SIGNED_URL_EXPIRY_SECONDS = 300;

export interface UploadFileInput {
  path: string;
  body: Buffer | Uint8Array;
  contentType: string;
  upsert?: boolean;
}

export interface UploadFileResult {
  path: string;
  fullPath: string;
}

export interface SignedUrlOptions {
  expiresInSeconds?: number;
  download?: string | boolean;
}

let cachedClient: SupabaseClient | null = null;

/** Lazily initializes and caches the server-side Supabase Storage client. */
function getStorageClient(): SupabaseClient {
  if (cachedClient) {
    return cachedClient;
  }

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    logger.error('Supabase Storage is not configured');
    throw serviceUnavailable('File storage service is not configured.');
  }

  cachedClient = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  return cachedClient;
}

/** Uploads a file buffer to the private Supabase Storage bucket. */
export async function uploadFile(input: UploadFileInput): Promise<UploadFileResult> {
  const { data, error } = await getStorageClient()
    .storage.from(env.SUPABASE_STORAGE_BUCKET)
    .upload(input.path, input.body, {
      contentType: input.contentType,
      upsert: input.upsert ?? false,
    });

  if (error || !data) {
    logger.error({ err: error, path: input.path }, 'Supabase Storage upload failed');
    throw serviceUnavailable('Failed to upload file to storage.');
  }

  return {
    path: data.path,
    fullPath: data.fullPath,
  };
}

/** Deletes one or more files from the private Supabase Storage bucket. */
export async function deleteFiles(paths: string[]): Promise<void> {
  if (paths.length === 0) {
    return;
  }

  const { error } = await getStorageClient()
    .storage.from(env.SUPABASE_STORAGE_BUCKET)
    .remove(paths);

  if (error) {
    logger.error({ err: error, count: paths.length }, 'Supabase Storage delete failed');
    throw serviceUnavailable('Failed to delete file from storage.');
  }
}

/** Deletes a single file from the private Supabase Storage bucket. */
export async function deleteFile(path: string): Promise<void> {
  await deleteFiles([path]);
}

/** Generates a short-lived signed URL for an object in the private Supabase Storage bucket. */
export async function createSignedUrl(
  path: string,
  options: SignedUrlOptions = {},
): Promise<string> {
  const expiresIn = options.expiresInSeconds ?? DEFAULT_SIGNED_URL_EXPIRY_SECONDS;
  const { data, error } = await getStorageClient()
    .storage.from(env.SUPABASE_STORAGE_BUCKET)
    .createSignedUrl(
      path,
      expiresIn,
      options.download !== undefined ? { download: options.download } : undefined,
    );

  if (error || !data?.signedUrl) {
    logger.error({ err: error, path }, 'Supabase Storage signed URL generation failed');
    throw serviceUnavailable('Failed to generate signed file URL.');
  }

  return data.signedUrl;
}
