import { relations, sql } from 'drizzle-orm';
import {
  char,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { appUser } from './auth.js';
import { post } from './post.js';

export const RESOURCE_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'image/png',
  'image/jpeg',
  'video/mp4',
] as const;
export type ResourceMimeType = (typeof RESOURCE_MIME_TYPES)[number];

export const storedFile = pgTable(
  'stored_file',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => appUser.id, { onDelete: 'restrict' }),
    postId: uuid('post_id').references(() => post.id, { onDelete: 'restrict' }),
    storagePath: text('storage_path').notNull(),
    originalName: text('original_name').notNull(),
    mimeType: text('mime_type').$type<ResourceMimeType>().notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: char('sha256', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_stored_file_storage_path').on(table.storagePath),
    check('ck_stored_file_storage_path_nonempty', sql`length(trim(${table.storagePath})) > 0`),
    check(
      'ck_stored_file_original_name_nonempty',
      sql`length(trim(${table.originalName})) > 0 AND length(${table.originalName}) <= 255`,
    ),
    check(
      'ck_stored_file_mime_type',
      sql`${table.mimeType} IN ('application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'text/plain', 'image/png', 'image/jpeg', 'video/mp4')`,
    ),
    check(
      'ck_stored_file_size_bytes',
      sql`${table.sizeBytes} > 0 AND ${table.sizeBytes} <= 26214400`,
    ),
    check('ck_stored_file_sha256', sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
    index('ix_stored_file_owner_id').on(table.ownerId),
    index('ix_stored_file_post_id')
      .on(table.postId)
      .where(sql`${table.postId} IS NOT NULL`),
  ],
);

export const storedFileRelations = relations(storedFile, ({ one }) => ({
  owner: one(appUser, {
    fields: [storedFile.ownerId],
    references: [appUser.id],
  }),
  post: one(post, {
    fields: [storedFile.postId],
    references: [post.id],
  }),
}));
