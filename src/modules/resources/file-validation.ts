import { createHash, randomUUID } from 'node:crypto';
import { MAX_RESOURCE_FILE_BYTES, MAX_RESOURCE_FILENAME_LENGTH } from '../../constants/limits.js';
import { MESSAGES } from '../../constants/messages.js';
import { RESOURCE_MIME_TYPES, type ResourceMimeType } from '../../db/schema/stored-file.js';
import { badRequest, payloadTooLarge } from '../../utils/app-error.js';
import { MIME_TO_EXTENSION, MIME_TO_FILE_TYPE, type ResourceFileType } from './resource.types.js';

export interface ValidatedResourceFile {
  buffer: Buffer;
  originalName: string;
  mimeType: ResourceMimeType;
  fileType: ResourceFileType;
  extension: string;
  sizeBytes: number;
  sha256: string;
}

const ALLOWED_MIME_SET = new Set<string>(RESOURCE_MIME_TYPES);
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

/** Checks whether a normalized MIME type is one of the 7 allowed academic resource formats. */
export function isAllowedResourceMimeType(mimeType: string): mimeType is ResourceMimeType {
  return ALLOWED_MIME_SET.has(mimeType);
}

/** Verifies file buffer magic bytes (or strict UTF-8 text) against the declared MIME type (NFR-18). */
export function matchesMagicBytes(buffer: Buffer, mimeType: ResourceMimeType): boolean {
  switch (mimeType) {
    case 'application/pdf':
      return (
        buffer.length >= 5 &&
        buffer[0] === 0x25 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x44 &&
        buffer[3] === 0x46 &&
        buffer[4] === 0x2d
      );

    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    case 'application/vnd.openxmlformats-officedocument.presentationml.presentation':
      return (
        buffer.length >= 4 &&
        buffer[0] === 0x50 &&
        buffer[1] === 0x4b &&
        ((buffer[2] === 0x03 && buffer[3] === 0x04) ||
          (buffer[2] === 0x05 && buffer[3] === 0x06) ||
          (buffer[2] === 0x07 && buffer[3] === 0x08))
      );

    case 'image/png':
      return (
        buffer.length >= PNG_SIGNATURE.length &&
        PNG_SIGNATURE.every((byte, index) => buffer[index] === byte)
      );

    case 'image/jpeg':
      return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;

    case 'video/mp4':
      return (
        buffer.length >= 12 &&
        buffer[4] === 0x66 &&
        buffer[5] === 0x74 &&
        buffer[6] === 0x79 &&
        buffer[7] === 0x70
      );

    case 'text/plain': {
      if (buffer.length === 0 || buffer.includes(0x00)) {
        return false;
      }
      try {
        utf8Decoder.decode(buffer);
        return true;
      } catch {
        return false;
      }
    }
  }
}

function stripControlCharacters(value: string): string {
  let result = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      result += value[i];
    }
  }
  return result;
}

/** Sanitizes an uploaded filename by stripping paths/control chars and capping length at 255 chars. */
export function sanitizeOriginalFilename(rawName: string | undefined, extension: string): string {
  const fallback = `resource.${extension}`;
  if (!rawName) {
    return fallback;
  }

  const segments = rawName.split(/[\\/]/);
  const basename = segments[segments.length - 1] ?? '';
  const cleaned = stripControlCharacters(basename).replace(/\s+/g, ' ').trim();

  if (cleaned.length === 0) {
    return fallback;
  }

  if (cleaned.length <= MAX_RESOURCE_FILENAME_LENGTH) {
    return cleaned;
  }

  const lastDot = cleaned.lastIndexOf('.');
  if (lastDot > 0 && lastDot < cleaned.length - 1) {
    const ext = cleaned.slice(lastDot);
    if (ext.length < MAX_RESOURCE_FILENAME_LENGTH) {
      const stemBudget = MAX_RESOURCE_FILENAME_LENGTH - ext.length;
      const truncatedStem = cleaned.slice(0, stemBudget).trimEnd();
      if (truncatedStem.length > 0) {
        return `${truncatedStem}${ext}`;
      }
    }
  }

  const truncated = cleaned.slice(0, MAX_RESOURCE_FILENAME_LENGTH).trim();
  return truncated.length > 0 ? truncated : fallback;
}

/** Computes a lowercase 64-character hex SHA-256 checksum for a file buffer. */
export function computeSha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

/** Builds a collision-free private storage object path for an academic resource file. */
export function buildResourceStoragePath(
  communityId: string,
  resourceId: string,
  extension: string,
): string {
  return `communities/${communityId}/resources/${resourceId}/${randomUUID()}.${extension}`;
}

/**
 * Validates an uploaded multipart resource file for presence, size (<= 25 MB), allowed MIME type,
 * and binary/UTF-8 signature integrity (FR-044, NFR-18), returning sanitized metadata and SHA-256.
 */
export function validateUploadedResourceFile(
  file: Express.Multer.File | undefined,
): ValidatedResourceFile {
  if (!file) {
    throw badRequest(MESSAGES.RESOURCE_FILE_REQUIRED, [
      { field: 'file', message: MESSAGES.RESOURCE_FILE_REQUIRED },
    ]);
  }

  if (file.size > MAX_RESOURCE_FILE_BYTES || file.buffer.length > MAX_RESOURCE_FILE_BYTES) {
    throw payloadTooLarge(MESSAGES.RESOURCE_FILE_TOO_LARGE);
  }

  if (file.buffer.length === 0) {
    throw badRequest(MESSAGES.RESOURCE_FILE_EMPTY, [
      { field: 'file', message: MESSAGES.RESOURCE_FILE_EMPTY },
    ]);
  }

  const declaredMime = file.mimetype.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!isAllowedResourceMimeType(declaredMime)) {
    throw badRequest(MESSAGES.RESOURCE_FILE_UNSUPPORTED_TYPE, [
      { field: 'file', message: MESSAGES.RESOURCE_FILE_UNSUPPORTED_TYPE },
    ]);
  }

  if (!matchesMagicBytes(file.buffer, declaredMime)) {
    throw badRequest(MESSAGES.RESOURCE_FILE_SIGNATURE_MISMATCH, [
      { field: 'file', message: MESSAGES.RESOURCE_FILE_SIGNATURE_MISMATCH },
    ]);
  }

  const extension = MIME_TO_EXTENSION[declaredMime];
  return {
    buffer: file.buffer,
    originalName: sanitizeOriginalFilename(file.originalname, extension),
    mimeType: declaredMime,
    fileType: MIME_TO_FILE_TYPE[declaredMime],
    extension,
    sizeBytes: file.buffer.length,
    sha256: computeSha256Hex(file.buffer),
  };
}
