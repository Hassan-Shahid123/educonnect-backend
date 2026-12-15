import { Router } from 'express';
import { getAuth, requireAuth } from '../../middleware/auth.middleware.js';
import { uploadSingleResourceFile } from '../../middleware/upload.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendCreated, sendNoContent, sendSuccess } from '../../utils/api-response.js';
import {
  resourceIdParamsSchema,
  updateResourceBodySchema,
  type ResourceIdParams,
  type UpdateResourceBody,
} from './resource.schemas.js';
import {
  createSignedLink,
  deleteResource,
  getResourceDetail,
  storeFile,
  updateResourceMetadata,
} from './resource.service.js';

export const resourcesRouter = Router();

resourcesRouter.use(requireAuth);

resourcesRouter.get(
  '/:resourceId',
  validate({ params: resourceIdParamsSchema }),
  async (_req, res) => {
    const { params } = res.locals.validated as { params: ResourceIdParams };
    const { user } = getAuth(res);

    const detail = await getResourceDetail(params.resourceId, user.id);
    sendSuccess(res, detail);
  },
);

resourcesRouter.post(
  '/:resourceId/file',
  validate({ params: resourceIdParamsSchema }),
  uploadSingleResourceFile,
  async (req, res) => {
    const { params } = res.locals.validated as { params: ResourceIdParams };
    const { user } = getAuth(res);

    const published = await storeFile(params.resourceId, user.id, req.file);
    sendCreated(res, published);
  },
);

resourcesRouter.patch(
  '/:resourceId',
  validate({ params: resourceIdParamsSchema, body: updateResourceBodySchema }),
  async (_req, res) => {
    const { params, body } = res.locals.validated as {
      params: ResourceIdParams;
      body: UpdateResourceBody;
    };
    const { user } = getAuth(res);

    const updated = await updateResourceMetadata(params.resourceId, user.id, body);
    sendSuccess(res, updated);
  },
);

resourcesRouter.delete(
  '/:resourceId',
  validate({ params: resourceIdParamsSchema }),
  async (_req, res) => {
    const { params } = res.locals.validated as { params: ResourceIdParams };
    const { user } = getAuth(res);

    await deleteResource(params.resourceId, user.id);
    sendNoContent(res);
  },
);

resourcesRouter.get(
  '/:resourceId/preview',
  validate({ params: resourceIdParamsSchema }),
  async (_req, res) => {
    const { params } = res.locals.validated as { params: ResourceIdParams };
    const { user } = getAuth(res);

    const signed = await createSignedLink(params.resourceId, user.id, 'preview');
    sendSuccess(res, signed);
  },
);

resourcesRouter.get(
  '/:resourceId/download',
  validate({ params: resourceIdParamsSchema }),
  async (_req, res) => {
    const { params } = res.locals.validated as { params: ResourceIdParams };
    const { user } = getAuth(res);

    const signed = await createSignedLink(params.resourceId, user.id, 'download');
    sendSuccess(res, signed);
  },
);
