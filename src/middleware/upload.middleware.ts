import type { RequestHandler } from 'express';
import multer from 'multer';
import { MAX_RESOURCE_FILE_BYTES } from '../constants/limits.js';
import { MESSAGES } from '../constants/messages.js';
import { badRequest, payloadTooLarge } from '../utils/app-error.js';

const resourceUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_RESOURCE_FILE_BYTES,
    files: 1,
  },
}).single('file');

function isMalformedMultipartError(err: Error): boolean {
  return (
    err.message.includes('Multipart') ||
    err.message.includes('Unexpected end of form') ||
    err.message.includes('Malformed part header')
  );
}

/**
 * Parses a single multipart resource file (`file` field, <= 25 MB) into memory (`req.file`)
 * and normalizes Multer / multipart stream errors into standard `AppError` responses.
 */
export const uploadSingleResourceFile: RequestHandler = (req, res, next) => {
  resourceUpload(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }

    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        next(payloadTooLarge(MESSAGES.RESOURCE_FILE_TOO_LARGE));
        return;
      }
      if (err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT') {
        next(badRequest(MESSAGES.RESOURCE_FILE_UNEXPECTED_FIELD));
        return;
      }
      next(badRequest(MESSAGES.BAD_REQUEST));
      return;
    }

    if (err instanceof Error && isMalformedMultipartError(err)) {
      next(badRequest(MESSAGES.BAD_REQUEST));
      return;
    }

    next(err);
  });
};
