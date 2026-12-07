import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';

export interface ValidationSchemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

/**
 * Validates request body, query, and/or params with Zod schemas.
 * Parsed values are placed on res.locals.validated (and req.body for body).
 */
export function validate(schemas: ValidationSchemas): RequestHandler {
  return (req, res, next) => {
    const validated: NonNullable<typeof res.locals.validated> = {};

    if (schemas.body) {
      const parsedBody = schemas.body.parse(req.body);
      req.body = parsedBody;
      validated.body = parsedBody;
    }

    if (schemas.query) {
      validated.query = schemas.query.parse(req.query);
    }

    if (schemas.params) {
      validated.params = schemas.params.parse(req.params);
    }

    res.locals.validated = validated;
    next();
  };
}
