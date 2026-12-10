import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { logger } from '../config/logger.js';
import { ERROR_CODES } from '../constants/error-codes.js';
import { MESSAGES } from '../constants/messages.js';
import { sendError } from '../utils/api-response.js';
import { AppError, type ErrorDetail } from '../utils/app-error.js';

function hasPgErrorCode(err: unknown): err is { code: string } {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    typeof (err as { code: unknown }).code === 'string'
  );
}

function getPgError(err: unknown): { code: string } | null {
  if (hasPgErrorCode(err)) {
    return err;
  }
  if (typeof err === 'object' && err !== null && 'cause' in err) {
    const cause = (err as { cause: unknown }).cause;
    if (hasPgErrorCode(cause)) {
      return cause;
    }
  }
  return null;
}

/** Global Express error handler normalizing domain, validation, and database errors. */
export const errorMiddleware: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof AppError) {
    sendError(res, err.statusCode, err.code, err.message, err.details);
    return;
  }

  if (err instanceof ZodError) {
    const details: ErrorDetail[] = err.issues.map((issue) => ({
      field: issue.path.join('.'),
      message: issue.message,
    }));
    sendError(res, 400, ERROR_CODES.VALIDATION_ERROR, MESSAGES.VALIDATION_FAILED, details);
    return;
  }

  const pgError = getPgError(err);
  if (pgError) {
    if (pgError.code === '23505') {
      sendError(res, 409, ERROR_CODES.CONFLICT, MESSAGES.CONFLICT);
      return;
    }
    if (pgError.code === '23503' || pgError.code === '22P02') {
      sendError(res, 400, ERROR_CODES.BAD_REQUEST, MESSAGES.BAD_REQUEST);
      return;
    }
  }

  logger.error({ err }, 'Unhandled error');
  sendError(res, 500, ERROR_CODES.INTERNAL_ERROR, MESSAGES.INTERNAL_ERROR);
};
