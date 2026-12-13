import { and, asc, eq, inArray } from 'drizzle-orm';
import { db, type DbOrTx } from '../../../db/index.js';
import { appUser, type UserRole } from '../../../db/schema/auth.js';
import { post } from '../../../db/schema/post.js';

export interface PostAuthor {
  id: string;
  name: string;
  role: UserRole;
}

export interface AuthorRowFields {
  authorId: string;
  authorName: string;
  authorRole: UserRole;
}

export interface CommentDetail {
  id: string;
  communityId: string;
  parentId: string;
  body: string;
  createdAt: Date;
  editedAt: Date | null;
  isEdited: boolean;
  author: PostAuthor;
}

interface CommentRow extends AuthorRowFields {
  id: string;
  communityId: string;
  parentId: string | null;
  body: string | null;
  createdAt: Date;
  editedAt: Date | null;
}

export const authorColumns = {
  authorId: appUser.id,
  authorName: appUser.name,
  authorRole: appUser.role,
};

const commentSelectColumns = {
  id: post.id,
  communityId: post.communityId,
  parentId: post.parentId,
  body: post.body,
  createdAt: post.createdAt,
  editedAt: post.editedAt,
  ...authorColumns,
};

export function toPostAuthor(row: AuthorRowFields): PostAuthor {
  return {
    id: row.authorId,
    name: row.authorName,
    role: row.authorRole,
  };
}

function toCommentDetail(row: CommentRow): CommentDetail {
  return {
    id: row.id,
    communityId: row.communityId,
    parentId: row.parentId ?? '',
    body: row.body ?? '',
    createdAt: row.createdAt,
    editedAt: row.editedAt,
    isEdited: row.editedAt !== null,
    author: toPostAuthor(row),
  };
}

/** Fetches all published comments belonging to the given parent post IDs in chronological order. */
export async function findPublishedCommentsByParentIds(
  parentIds: string[],
  executor: DbOrTx = db,
): Promise<CommentDetail[]> {
  if (parentIds.length === 0) {
    return [];
  }

  const rows = await executor
    .select(commentSelectColumns)
    .from(post)
    .innerJoin(appUser, eq(post.authorId, appUser.id))
    .where(
      and(
        eq(post.postType, 'comment'),
        eq(post.status, 'published'),
        inArray(post.parentId, parentIds),
      ),
    )
    .orderBy(asc(post.createdAt));

  return rows.map(toCommentDetail);
}

/** Fetches a single published comment with its author info. */
export async function findCommentDetailById(
  commentId: string,
  executor: DbOrTx = db,
): Promise<CommentDetail | undefined> {
  const rows = await executor
    .select(commentSelectColumns)
    .from(post)
    .innerJoin(appUser, eq(post.authorId, appUser.id))
    .where(and(eq(post.id, commentId), eq(post.postType, 'comment'), eq(post.status, 'published')))
    .limit(1);

  const row = rows[0];
  return row ? toCommentDetail(row) : undefined;
}
