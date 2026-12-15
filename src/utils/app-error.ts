import { ERROR_CODES, type ErrorCode } from '../constants/error-codes.js';
import { MESSAGES } from '../constants/messages.js';

export interface ErrorDetail {
  field?: string;
  message: string;
}

/** Application error carrying an HTTP status, machine error code, and optional field details. */
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly details?: ErrorDetail[];

  constructor(statusCode: number, code: ErrorCode, message: string, details?: ErrorDetail[]) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

export function badRequest(
  message: string = MESSAGES.BAD_REQUEST,
  details?: ErrorDetail[],
): AppError {
  return new AppError(400, ERROR_CODES.BAD_REQUEST, message, details);
}

export function unauthorized(message: string = MESSAGES.UNAUTHORIZED): AppError {
  return new AppError(401, ERROR_CODES.UNAUTHORIZED, message);
}

export function forbidden(message: string = MESSAGES.FORBIDDEN): AppError {
  return new AppError(403, ERROR_CODES.FORBIDDEN, message);
}

export function notFound(message: string = MESSAGES.ROUTE_NOT_FOUND): AppError {
  return new AppError(404, ERROR_CODES.NOT_FOUND, message);
}

export function conflict(message: string = MESSAGES.CONFLICT): AppError {
  return new AppError(409, ERROR_CODES.CONFLICT, message);
}

export function payloadTooLarge(message: string = MESSAGES.RESOURCE_FILE_TOO_LARGE): AppError {
  return new AppError(413, ERROR_CODES.PAYLOAD_TOO_LARGE, message);
}

export function tooManyRequests(message: string = MESSAGES.TOO_MANY_REQUESTS): AppError {
  return new AppError(429, ERROR_CODES.TOO_MANY_REQUESTS, message);
}

export function serviceUnavailable(message: string = MESSAGES.SERVICE_UNAVAILABLE): AppError {
  return new AppError(503, ERROR_CODES.SERVICE_UNAVAILABLE, message);
}

export function internalError(message: string = MESSAGES.INTERNAL_ERROR): AppError {
  return new AppError(500, ERROR_CODES.INTERNAL_ERROR, message);
}
