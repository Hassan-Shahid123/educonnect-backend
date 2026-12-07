import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { logger } from '../config/logger.js';
import { ERROR_CODES } from '../constants/error-codes.js';
import { MESSAGES } from '../constants/messages.js';
import { sendError } from '../utils/api-response.js';
import { AppError, type ErrorDetail } from '../utils/app-error.js';

function isPgError(err: unknown): err is { code: string } {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    typeof (err as { code: unknown }).code === 'string'
  );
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

  if (isPgError(err)) {
    if (err.code === '23505') {
      sendError(res, 409, ERROR_CODES.CONFLICT, MESSAGES.CONFLICT);
      return;
    }
    if (err.code === '23503' || err.code === '22P02') {
      sendError(res, 400, ERROR_CODES.BAD_REQUEST, MESSAGES.BAD_REQUEST);
      return;
    }
  }

  logger.error({ err }, 'Unhandled error');
  sendError(res, 500, ERROR_CODES.INTERNAL_ERROR, MESSAGES.INTERNAL_ERROR);
};
