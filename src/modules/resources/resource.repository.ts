import { and, count, desc, eq, ne, type SQL } from 'drizzle-orm';
import { db, type DbOrTx } from '../../db/index.js';
import { appUser, type UserRole } from '../../db/schema/auth.js';
import { post, type PostStatus } from '../../db/schema/post.js';
import { storedFile, type ResourceMimeType } from '../../db/schema/stored-file.js';
import {
  buildPaginatedResult,
  getPaginationOffset,
  type PaginatedResult,
} from '../../utils/pagination.js';
import {
  MIME_TO_FILE_TYPE,
  type PublishedResourceSummary,
  type ResourceAuthor,
  type ResourceDetail,
  type ResourceFileSummary,
} from './resource.types.js';

export interface ResourceContext {
  id: string;
  communityId: string;
  authorId: string;
  status: PostStatus;
  title: string;
  body: string | null;
}

export interface InsertResourceDraftValues {
  communityId: string;
  authorId: string;
  title: string;
  body: string | null;
}

export interface InsertStoredFileValues {
  ownerId: string;
  postId: string;
  storagePath: string;
  originalName: string;
  mimeType: ResourceMimeType;
  sizeBytes: number;
  sha256: string;
}

export interface UpdateResourceMetadataValues {
  title?: string;
  body?: string | null;
  editedAt: Date;
}

export interface ListCommunityResourcesOptions {
  mimeType?: ResourceMimeType;
  page: number;
  limit: number;
}

export interface PublishedResourceFileRecord {
  resourceId: string;
  fileId: string;
  storagePath: string;
  originalName: string;
  mimeType: ResourceMimeType;
  sizeBytes: number;
}

const resourceContextColumns = {
  id: post.id,
  communityId: post.communityId,
  authorId: post.authorId,
  status: post.status,
  title: post.title,
  body: post.body,
};

const resourceAuthorColumns = {
  authorId: appUser.id,
  authorName: appUser.name,
  authorRole: appUser.role,
};

const storedFileSummaryColumns = {
  id: storedFile.id,
  originalName: storedFile.originalName,
  mimeType: storedFile.mimeType,
  sizeBytes: storedFile.sizeBytes,
  sha256: storedFile.sha256,
  createdAt: storedFile.createdAt,
};

const resourceDetailColumns = {
  id: post.id,
  communityId: post.communityId,
  title: post.title,
  body: post.body,
  status: post.status,
  createdAt: post.createdAt,
  editedAt: post.editedAt,
  ...resourceAuthorColumns,
  fileId: storedFile.id,
  fileOriginalName: storedFile.originalName,
  fileMimeType: storedFile.mimeType,
  fileSizeBytes: storedFile.sizeBytes,
  fileSha256: storedFile.sha256,
  fileCreatedAt: storedFile.createdAt,
};

interface ResourceContextRow {
  id: string;
  communityId: string;
  authorId: string;
  status: PostStatus;
  title: string | null;
  body: string | null;
}

interface StoredFileSummaryRow {
  id: string;
  originalName: string;
  mimeType: ResourceMimeType;
  sizeBytes: number;
  sha256: string;
  createdAt: Date;
}

interface ResourceDetailRow {
  id: string;
  communityId: string;
  title: string | null;
  body: string | null;
  status: PostStatus;
  createdAt: Date;
  editedAt: Date | null;
  authorId: string;
  authorName: string;
  authorRole: UserRole;
  fileId: string | null;
  fileOriginalName: string | null;
  fileMimeType: ResourceMimeType | null;
  fileSizeBytes: number | null;
  fileSha256: string | null;
  fileCreatedAt: Date | null;
}

function toResourceContext(row: ResourceContextRow): ResourceContext {
  return {
    id: row.id,
    communityId: row.communityId,
    authorId: row.authorId,
    status: row.status,
    title: row.title ?? '',
    body: row.body,
  };
}

function toResourceAuthor(
  row: Pick<ResourceDetailRow, 'authorId' | 'authorName' | 'authorRole'>,
): ResourceAuthor {
  return {
    id: row.authorId,
    name: row.authorName,
    role: row.authorRole,
  };
}

function toResourceFileSummary(row: StoredFileSummaryRow): ResourceFileSummary {
  return {
    id: row.id,
    originalName: row.originalName,
    mimeType: row.mimeType,
    fileType: MIME_TO_FILE_TYPE[row.mimeType],
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    createdAt: row.createdAt,
  };
}

function toResourceDetail(row: ResourceDetailRow): ResourceDetail {
  const file: ResourceFileSummary | null =
    row.fileId &&
    row.fileOriginalName &&
    row.fileMimeType &&
    row.fileSizeBytes !== null &&
    row.fileSha256 &&
    row.fileCreatedAt
      ? toResourceFileSummary({
          id: row.fileId,
          originalName: row.fileOriginalName,
          mimeType: row.fileMimeType,
          sizeBytes: row.fileSizeBytes,
          sha256: row.fileSha256,
          createdAt: row.fileCreatedAt,
        })
      : null;

  return {
    id: row.id,
    communityId: row.communityId,
    title: row.title ?? '',
    description: row.body,
    status: row.status,
    createdAt: row.createdAt,
    editedAt: row.editedAt,
    isEdited: row.editedAt !== null,
    author: toResourceAuthor(row),
    file,
  };
}

/** Inserts a Step 1 resource metadata draft (`post_type = 'resource'`, `status = 'awaiting_file'`). */
export async function insertResourceDraft(
  values: InsertResourceDraftValues,
  executor: DbOrTx = db,
): Promise<ResourceContext | undefined> {
  const rows = await executor
    .insert(post)
    .values({
      postType: 'resource',
      communityId: values.communityId,
      authorId: values.authorId,
      parentId: null,
      title: values.title,
      body: values.body,
      status: 'awaiting_file',
      threadState: null,
    })
    .returning(resourceContextColumns);

  const row = rows[0];
  return row ? toResourceContext(row) : undefined;
}

/** Loads minimal resource post metadata for ownership, membership, and status checks. */
export async function findResourceContextById(
  resourceId: string,
  executor: DbOrTx = db,
): Promise<ResourceContext | undefined> {
  const rows = await executor
    .select(resourceContextColumns)
    .from(post)
    .where(and(eq(post.id, resourceId), eq(post.postType, 'resource')))
    .limit(1);

  const row = rows[0];
  return row ? toResourceContext(row) : undefined;
}

/** Locks a resource post row (`FOR UPDATE`) inside a transaction to serialize Step 2 file publishing. */
export async function lockResourceForUpdate(
  resourceId: string,
  executor: DbOrTx = db,
): Promise<ResourceContext | undefined> {
  const rows = await executor
    .select(resourceContextColumns)
    .from(post)
    .where(and(eq(post.id, resourceId), eq(post.postType, 'resource')))
    .for('update')
    .limit(1);

  const row = rows[0];
  return row ? toResourceContext(row) : undefined;
}

/** Inserts a `stored_file` record for an uploaded resource and returns its public summary. */
export async function insertStoredFile(
  values: InsertStoredFileValues,
  executor: DbOrTx = db,
): Promise<ResourceFileSummary | undefined> {
  const rows = await executor.insert(storedFile).values(values).returning(storedFileSummaryColumns);

  const row = rows[0];
  return row ? toResourceFileSummary(row) : undefined;
}

/** Transitions a resource post from `awaiting_file` to `published`, returning whether a row changed. */
export async function publishResourcePost(
  resourceId: string,
  executor: DbOrTx = db,
): Promise<boolean> {
  const rows = await executor
    .update(post)
    .set({ status: 'published' })
    .where(
      and(eq(post.id, resourceId), eq(post.postType, 'resource'), eq(post.status, 'awaiting_file')),
    )
    .returning({ id: post.id });

  return Boolean(rows[0]);
}

/** Fetches a single resource with its author and optional attached file summary (excluding `storagePath`). */
export async function findResourceDetailById(
  resourceId: string,
  executor: DbOrTx = db,
): Promise<ResourceDetail | undefined> {
  const rows = await executor
    .select(resourceDetailColumns)
    .from(post)
    .innerJoin(appUser, eq(post.authorId, appUser.id))
    .leftJoin(storedFile, eq(storedFile.postId, post.id))
    .where(and(eq(post.id, resourceId), eq(post.postType, 'resource')))
    .limit(1);

  const row = rows[0];
  return row ? toResourceDetail(row) : undefined;
}

/** Lists paginated published resources in a community with optional MIME type filtering (FR-048). */
export async function findPaginatedCommunityResources(
  communityId: string,
  options: ListCommunityResourcesOptions,
  executor: DbOrTx = db,
): Promise<PaginatedResult<PublishedResourceSummary>> {
  const conditions: SQL[] = [
    eq(post.communityId, communityId),
    eq(post.postType, 'resource'),
    eq(post.status, 'published'),
  ];

  if (options.mimeType) {
    conditions.push(eq(storedFile.mimeType, options.mimeType));
  }

  const whereClause = and(...conditions);

  const totalRows = await executor
    .select({ total: count() })
    .from(post)
    .innerJoin(storedFile, eq(storedFile.postId, post.id))
    .where(whereClause);
  const total = Number(totalRows[0]?.total ?? 0);

  const rows = await executor
    .select(resourceDetailColumns)
    .from(post)
    .innerJoin(appUser, eq(post.authorId, appUser.id))
    .innerJoin(storedFile, eq(storedFile.postId, post.id))
    .where(whereClause)
    .orderBy(desc(post.createdAt), desc(post.id))
    .limit(options.limit)
    .offset(getPaginationOffset(options.page, options.limit));

  const items = rows.map((row) => toResourceDetail(row) as PublishedResourceSummary);
  return buildPaginatedResult(items, options.page, options.limit, total);
}

/** Updates mutable metadata (`title`, `body`, `editedAt`) on a non-removed resource post. */
export async function updateResourceMetadataById(
  resourceId: string,
  updates: UpdateResourceMetadataValues,
  executor: DbOrTx = db,
): Promise<ResourceContext | undefined> {
  const rows = await executor
    .update(post)
    .set(updates)
    .where(and(eq(post.id, resourceId), eq(post.postType, 'resource'), ne(post.status, 'removed')))
    .returning(resourceContextColumns);

  const row = rows[0];
  return row ? toResourceContext(row) : undefined;
}

/** Soft-deletes a non-removed resource post (`status = 'removed'`), returning whether a row changed. */
export async function softDeleteResourceById(
  resourceId: string,
  executor: DbOrTx = db,
): Promise<boolean> {
  const rows = await executor
    .update(post)
    .set({ status: 'removed' })
    .where(and(eq(post.id, resourceId), eq(post.postType, 'resource'), ne(post.status, 'removed')))
    .returning({ id: post.id });

  return Boolean(rows[0]);
}

/** Loads the private storage path and file metadata for a published resource to issue signed URLs. */
export async function findPublishedResourceFileById(
  resourceId: string,
  executor: DbOrTx = db,
): Promise<PublishedResourceFileRecord | undefined> {
  const rows = await executor
    .select({
      resourceId: post.id,
      fileId: storedFile.id,
      storagePath: storedFile.storagePath,
      originalName: storedFile.originalName,
      mimeType: storedFile.mimeType,
      sizeBytes: storedFile.sizeBytes,
    })
    .from(post)
    .innerJoin(storedFile, eq(storedFile.postId, post.id))
    .where(
      and(eq(post.id, resourceId), eq(post.postType, 'resource'), eq(post.status, 'published')),
    )
    .limit(1);

  return rows[0];
}
