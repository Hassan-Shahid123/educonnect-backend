import type { Response } from 'express';
import type { ErrorCode } from '../constants/error-codes.js';
import type { ErrorDetail } from './app-error.js';

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  meta?: PaginationMeta;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: ErrorCode;
    message: string;
    details?: ErrorDetail[];
  };
}

export function sendSuccess<T>(
  res: Response,
  data: T,
  statusCode = 200,
  meta?: PaginationMeta,
): Response<ApiSuccessResponse<T>> {
  const payload: ApiSuccessResponse<T> = meta
    ? { success: true, data, meta }
    : { success: true, data };
  return res.status(statusCode).json(payload);
}

export function sendCreated<T>(res: Response, data: T): Response<ApiSuccessResponse<T>> {
  return sendSuccess(res, data, 201);
}

export function sendNoContent(res: Response): Response {
  return res.status(204).send();
}

export function sendError(
  res: Response,
  statusCode: number,
  code: ErrorCode,
  message: string,
  details?: ErrorDetail[],
): Response<ApiErrorResponse> {
  const payload: ApiErrorResponse = {
    success: false,
    error: details && details.length > 0 ? { code, message, details } : { code, message },
  };
  return res.status(statusCode).json(payload);
}
