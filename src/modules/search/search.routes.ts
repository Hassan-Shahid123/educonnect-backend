import { Router } from 'express';
import { getAuth, requireAuth } from '../../middleware/auth.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { searchQuerySchema, type SearchQuery } from './search.schemas.js';
import { searchContent } from './search.service.js';

export const searchRouter = Router();

searchRouter.use(requireAuth);

searchRouter.get('/', validate({ query: searchQuerySchema }), async (_req, res) => {
  const { query } = res.locals.validated as { query: SearchQuery };
  const { user } = getAuth(res);

  const result = await searchContent(user.id, query);
  sendSuccess(res, result.data, 200, result.meta);
});
