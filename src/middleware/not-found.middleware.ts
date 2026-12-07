import type { RequestHandler } from 'express';
import { MESSAGES } from '../constants/messages.js';
import { notFound } from '../utils/app-error.js';

export const notFoundMiddleware: RequestHandler = (_req, _res, next) => {
  next(notFound(MESSAGES.ROUTE_NOT_FOUND));
};
