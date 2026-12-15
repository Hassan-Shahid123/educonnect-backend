import { logger } from '../../config/logger.js';
import { RESOURCE_SIGNED_URL_EXPIRY_SECONDS } from '../../constants/limits.js';
import { MESSAGES } from '../../constants/messages.js';
import { db, type DbOrTx } from '../../db/index.js';
import { createSignedUrl, deleteFile, uploadFile } from '../../integrations/storage.js';
import { conflict, forbidden, notFound } from '../../utils/app-error.js';
import type { PaginatedResult } from '../../utils/pagination.js';
import { getCommunityMembershipState } from '../communities/community.service.js';
import { indexContent } from '../search/embedding.service.js';
import { buildResourceStoragePath, validateUploadedResourceFile } from './file-validation.js';
import {
  findPaginatedCommunityResources,
  findPublishedResourceFileById,
  findResourceContextById,
  findResourceDetailById,
  insertResourceDraft,
  insertStoredFile,
  lockResourceForUpdate,
  publishResourcePost,
  softDeleteResourceById,
  updateResourceMetadataById,
  type UpdateResourceMetadataValues,
} from './resource.repository.js';
import type {
  CreateResourceBody,
  ListResourcesQuery,
  UpdateResourceBody,
} from './resource.schemas.js';
import {
  FILE_TYPE_TO_MIME,
  MIME_TO_FILE_TYPE,
  type PublishedResourceSummary,
  type ResourceDetail,
  type SignedResourceUrl,
  type SignedUrlDisposition,
} from './resource.types.js';

function runInTx<T>(executor: DbOrTx, fn: (tx: DbOrTx) => Promise<T>): Promise<T> {
  if (executor === db) {
    return db.transaction((tx) => fn(tx));
  }
  return fn(executor);
}

/** Verifies the community exists, is active, and that the user is an active member (FR-022, BR-2). */
async function assertActiveCommunityMember(
  userId: string,
  communityId: string,
  executor: DbOrTx,
): Promise<void> {
  const state = await getCommunityMembershipState(userId, communityId, executor);
  if (!state) {
    throw notFound(MESSAGES.COMMUNITY_NOT_FOUND);
  }
  if (state.community.status !== 'active') {
    throw forbidden(MESSAGES.COMMUNITY_ARCHIVED_POST);
  }
  if (!state.isMember) {
    throw forbidden(MESSAGES.COMMUNITY_MEMBERSHIP_REQUIRED);
  }
}

/**
 * Step 1 of two-step resource upload: creates resource metadata (`status = 'awaiting_file'`)
 * in an active community without enqueuing search indexing yet (FR-043, FR-045).
 */
export async function createResourceDraft(
  communityId: string,
  authorId: string,
  input: CreateResourceBody,
  executor: DbOrTx = db,
): Promise<ResourceDetail> {
  const created = await insertResourceDraft(
    {
      communityId,
      authorId,
      title: input.title,
      body: input.description ?? null,
    },
    executor,
  );
  if (!created) {
    throw new Error('Failed to create resource draft.');
  }

  const detail = await findResourceDetailById(created.id, executor);
  if (!detail) {
    throw new Error('Failed to load created resource draft.');
  }

  return detail;
}

/**
 * Step 2 of two-step resource upload (SDS Table 5.4: `SS-3: storeFile`): validates ownership,
 * active membership, file format/signature/size, uploads to private Supabase Storage, atomically
 * records `stored_file` + publishes the post + enqueues `embed_content`. Preserves `awaiting_file`
 * metadata on storage failure so uploaders can retry without re-entering metadata (FR-044, FR-045).
 */
export async function storeFile(
  resourceId: string,
  actorUserId: string,
  rawFile: Express.Multer.File | undefined,
  executor: DbOrTx = db,
): Promise<PublishedResourceSummary> {
  const resource = await findResourceContextById(resourceId, executor);
  if (!resource || resource.status === 'removed') {
    throw notFound(MESSAGES.RESOURCE_NOT_FOUND);
  }
  if (resource.authorId !== actorUserId) {
    throw forbidden(MESSAGES.RESOURCE_AUTHOR_ONLY);
  }
  if (resource.status !== 'awaiting_file') {
    throw conflict(MESSAGES.RESOURCE_FILE_ALREADY_UPLOADED);
  }

  await assertActiveCommunityMember(actorUserId, resource.communityId, executor);

  const validated = validateUploadedResourceFile(rawFile);
  const storagePath = buildResourceStoragePath(
    resource.communityId,
    resource.id,
    validated.extension,
  );

  await uploadFile({
    path: storagePath,
    body: validated.buffer,
    contentType: validated.mimeType,
  });

  try {
    return await runInTx(executor, async (tx) => {
      const locked = await lockResourceForUpdate(resourceId, tx);
      if (!locked || locked.status === 'removed') {
        throw notFound(MESSAGES.RESOURCE_NOT_FOUND);
      }
      if (locked.status !== 'awaiting_file') {
        throw conflict(MESSAGES.RESOURCE_FILE_ALREADY_UPLOADED);
      }

      await insertStoredFile(
        {
          ownerId: actorUserId,
          postId: resource.id,
          storagePath,
          originalName: validated.originalName,
          mimeType: validated.mimeType,
          sizeBytes: validated.sizeBytes,
          sha256: validated.sha256,
        },
        tx,
      );

      const published = await publishResourcePost(resource.id, tx);
      if (!published) {
        throw conflict(MESSAGES.RESOURCE_FILE_ALREADY_UPLOADED);
      }

      await indexContent(resource.id, tx);

      const detail = await findResourceDetailById(resource.id, tx);
      if (!detail || !detail.file) {
        throw new Error('Failed to load published resource.');
      }

      return detail as PublishedResourceSummary;
    });
  } catch (err) {
    try {
      await deleteFile(storagePath);
    } catch (cleanupErr) {
      logger.error(
        { err: cleanupErr, resourceId, storagePath },
        'Failed to clean up orphaned storage object after database failure',
      );
    }
    throw err;
  }
}

/** Lists paginated published resources in a course community, optionally filtered by file type (FR-048). */
export async function listCommunityResources(
  communityId: string,
  viewerUserId: string,
  options: ListResourcesQuery,
  executor: DbOrTx = db,
): Promise<PaginatedResult<PublishedResourceSummary>> {
  const state = await getCommunityMembershipState(viewerUserId, communityId, executor);
  if (!state) {
    throw notFound(MESSAGES.COMMUNITY_NOT_FOUND);
  }

  const mimeType = options.type ? FILE_TYPE_TO_MIME[options.type] : undefined;
  return findPaginatedCommunityResources(
    communityId,
    {
      ...(mimeType ? { mimeType } : {}),
      page: options.page,
      limit: options.limit,
    },
    executor,
  );
}

/**
 * Fetches a single resource detail: published resources are visible to all authenticated users,
 * while `awaiting_file` drafts are visible only to their uploader for retry/editing (FR-045).
 */
export async function getResourceDetail(
  resourceId: string,
  viewerUserId: string,
  executor: DbOrTx = db,
): Promise<ResourceDetail> {
  const detail = await findResourceDetailById(resourceId, executor);
  if (!detail || detail.status === 'removed') {
    throw notFound(MESSAGES.RESOURCE_NOT_FOUND);
  }
  if (detail.status === 'awaiting_file' && detail.author.id !== viewerUserId) {
    throw notFound(MESSAGES.RESOURCE_NOT_FOUND);
  }

  return detail;
}

/**
 * Allows the uploader to edit metadata (`title` and/or `description`) of their own resource,
 * setting `editedAt` and re-enqueuing `embed_content` if the resource is published (FR-051).
 */
export async function updateResourceMetadata(
  resourceId: string,
  actorUserId: string,
  input: UpdateResourceBody,
  executor: DbOrTx = db,
): Promise<ResourceDetail> {
  const resource = await findResourceContextById(resourceId, executor);
  if (!resource || resource.status === 'removed') {
    throw notFound(MESSAGES.RESOURCE_NOT_FOUND);
  }
  if (resource.authorId !== actorUserId) {
    throw forbidden(MESSAGES.RESOURCE_AUTHOR_ONLY);
  }

  const updates: UpdateResourceMetadataValues = { editedAt: new Date() };
  if (input.title !== undefined) {
    updates.title = input.title;
  }
  if (input.description !== undefined) {
    updates.body = input.description;
  }

  return runInTx(executor, async (tx) => {
    const updated = await updateResourceMetadataById(resourceId, updates, tx);
    if (!updated) {
      throw notFound(MESSAGES.RESOURCE_NOT_FOUND);
    }

    if (updated.status === 'published') {
      await indexContent(resourceId, tx);
    }

    const detail = await findResourceDetailById(resourceId, tx);
    if (!detail) {
      throw notFound(MESSAGES.RESOURCE_NOT_FOUND);
    }

    return detail;
  });
}

/** Allows the uploader to soft-delete their own resource (`status = 'removed'`, FR-051). */
export async function deleteResource(
  resourceId: string,
  actorUserId: string,
  executor: DbOrTx = db,
): Promise<void> {
  const resource = await findResourceContextById(resourceId, executor);
  if (!resource || resource.status === 'removed') {
    throw notFound(MESSAGES.RESOURCE_NOT_FOUND);
  }
  if (resource.authorId !== actorUserId) {
    throw forbidden(MESSAGES.RESOURCE_AUTHOR_ONLY);
  }

  const deleted = await softDeleteResourceById(resourceId, executor);
  if (!deleted) {
    throw notFound(MESSAGES.RESOURCE_NOT_FOUND);
  }
}

/**
 * Generates a short-lived signed URL for inline preview or attachment download of a published
 * resource stored in private Supabase Storage (SDS Table 5.4: `SS-3: createSignedLink`, FR-050, NFR-18).
 */
export async function createSignedLink(
  resourceId: string,
  _viewerUserId: string,
  disposition: SignedUrlDisposition,
  executor: DbOrTx = db,
): Promise<SignedResourceUrl> {
  const record = await findPublishedResourceFileById(resourceId, executor);
  if (!record) {
    throw notFound(MESSAGES.RESOURCE_NOT_FOUND);
  }

  const url = await createSignedUrl(
    record.storagePath,
    disposition === 'download'
      ? {
          expiresInSeconds: RESOURCE_SIGNED_URL_EXPIRY_SECONDS,
          download: record.originalName,
        }
      : {
          expiresInSeconds: RESOURCE_SIGNED_URL_EXPIRY_SECONDS,
        },
  );

  const expiresAt = new Date(Date.now() + RESOURCE_SIGNED_URL_EXPIRY_SECONDS * 1000).toISOString();

  return {
    resourceId: record.resourceId,
    fileId: record.fileId,
    url,
    expiresInSeconds: RESOURCE_SIGNED_URL_EXPIRY_SECONDS,
    expiresAt,
    disposition,
    file: {
      originalName: record.originalName,
      mimeType: record.mimeType,
      fileType: MIME_TO_FILE_TYPE[record.mimeType],
      sizeBytes: record.sizeBytes,
    },
  };
}
