import { relations, sql, type SQL } from 'drizzle-orm';
import {
  check,
  customType,
  foreignKey,
  index,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';
import { EMBEDDING_DIMENSIONS } from '../../constants/limits.js';
import { appUser } from './auth.js';
import { community } from './community.js';

const tsvector = customType<{ data: string }>({
  dataType() {
    return 'tsvector';
  },
});

export const POST_TYPES = ['question', 'answer', 'comment', 'resource'] as const;
export type PostType = (typeof POST_TYPES)[number];

export const POST_STATUSES = ['awaiting_file', 'published', 'removed'] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

export const THREAD_STATES = ['open', 'closed', 'locked'] as const;
export type ThreadState = (typeof THREAD_STATES)[number];

export const VOTE_VALUES = [-1, 1] as const;
export type VoteValue = (typeof VOTE_VALUES)[number];

export const post = pgTable(
  'post',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    postType: text('post_type').$type<PostType>().notNull(),
    communityId: uuid('community_id')
      .notNull()
      .references(() => community.id, { onDelete: 'restrict' }),
    authorId: uuid('author_id')
      .notNull()
      .references(() => appUser.id, { onDelete: 'restrict' }),
    parentId: uuid('parent_id'),
    title: text('title'),
    body: text('body'),
    status: text('status').$type<PostStatus>().notNull().default('published'),
    threadState: text('thread_state').$type<ThreadState>(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }),
    embeddingModel: text('embedding_model'),
    searchText: tsvector('search_text').generatedAlwaysAs(
      (): SQL =>
        sql`setweight(to_tsvector('english', coalesce(title, '')), 'A') || setweight(to_tsvector('english', coalesce(body, '')), 'B')`,
    ),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
  },
  (table) => [
    unique('uq_post_id_community_id').on(table.id, table.communityId),
    foreignKey({
      name: 'fk_post_parent_community',
      columns: [table.parentId, table.communityId],
      foreignColumns: [table.id, table.communityId],
    }).onDelete('restrict'),
    check('ck_post_type', sql`${table.postType} IN ('question', 'answer', 'comment', 'resource')`),
    check('ck_post_status', sql`${table.status} IN ('awaiting_file', 'published', 'removed')`),
    check(
      'ck_post_not_self_parent',
      sql`${table.parentId} IS NULL OR ${table.parentId} <> ${table.id}`,
    ),
    check(
      'ck_post_parent_by_type',
      sql`(${table.postType} IN ('question', 'resource') AND ${table.parentId} IS NULL) OR (${table.postType} IN ('answer', 'comment') AND ${table.parentId} IS NOT NULL)`,
    ),
    check(
      'ck_post_title_by_type',
      sql`(${table.postType} IN ('question', 'resource') AND ${table.title} IS NOT NULL AND length(trim(${table.title})) BETWEEN 5 AND 200) OR (${table.postType} IN ('answer', 'comment') AND ${table.title} IS NULL)`,
    ),
    check(
      'ck_post_body_by_type',
      sql`(${table.postType} = 'resource' AND (${table.body} IS NULL OR length(${table.body}) <= 20000)) OR (${table.postType} IN ('question', 'answer', 'comment') AND ${table.body} IS NOT NULL AND length(trim(${table.body})) > 0 AND length(${table.body}) <= 20000)`,
    ),
    check(
      'ck_post_thread_state',
      sql`(${table.postType} = 'question' AND ${table.threadState} IN ('open', 'closed', 'locked')) OR (${table.postType} <> 'question' AND ${table.threadState} IS NULL)`,
    ),
    check(
      'ck_post_accepted_answer_only',
      sql`${table.acceptedAt} IS NULL OR ${table.postType} = 'answer'`,
    ),
    index('ix_post_feed')
      .on(table.communityId, table.postType, table.createdAt.desc())
      .where(sql`${table.status} = 'published'`),
    uniqueIndex('uq_post_one_accepted')
      .on(table.parentId)
      .where(
        sql`${table.postType} = 'answer' AND ${table.acceptedAt} IS NOT NULL AND ${table.status} = 'published'`,
      ),
    index('ix_post_parent_id')
      .on(table.parentId, table.postType, table.createdAt.asc())
      .where(sql`${table.parentId} IS NOT NULL`),
    index('ix_post_author_id').on(table.authorId),
    index('ix_post_embedding_hnsw')
      .using('hnsw', table.embedding.op('vector_cosine_ops'))
      .with({ m: 16, ef_construction: 64 })
      .where(sql`${table.status} = 'published' AND ${table.postType} <> 'comment'`),
    index('ix_post_search_gin')
      .using('gin', table.searchText)
      .where(sql`${table.status} = 'published' AND ${table.postType} <> 'comment'`),
  ],
);

export const answerVote = pgTable(
  'answer_vote',
  {
    postId: uuid('post_id')
      .notNull()
      .references(() => post.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id, { onDelete: 'restrict' }),
    value: smallint('value').$type<VoteValue>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'pk_answer_vote',
      columns: [table.postId, table.userId],
    }),
    check('ck_answer_vote_value', sql`${table.value} IN (-1, 1)`),
    index('ix_answer_vote_user_id').on(table.userId),
  ],
);

export const postRelations = relations(post, ({ one, many }) => ({
  community: one(community, {
    fields: [post.communityId],
    references: [community.id],
  }),
  author: one(appUser, {
    fields: [post.authorId],
    references: [appUser.id],
  }),
  parent: one(post, {
    fields: [post.parentId],
    references: [post.id],
    relationName: 'post_parent_children',
  }),
  children: many(post, {
    relationName: 'post_parent_children',
  }),
  votes: many(answerVote),
}));

export const answerVoteRelations = relations(answerVote, ({ one }) => ({
  post: one(post, {
    fields: [answerVote.postId],
    references: [post.id],
  }),
  user: one(appUser, {
    fields: [answerVote.userId],
    references: [appUser.id],
  }),
}));
