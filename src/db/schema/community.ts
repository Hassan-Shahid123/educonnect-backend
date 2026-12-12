import { relations, sql } from 'drizzle-orm';
import {
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { appUser } from './auth.js';

export const COMMUNITY_STATUSES = ['active', 'archived'] as const;
export type CommunityStatus = (typeof COMMUNITY_STATUSES)[number];

export const community = pgTable(
  'community',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    status: text('status').$type<CommunityStatus>().notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    check('ck_community_status', sql`${table.status} IN ('active', 'archived')`),
    check('ck_community_code_nonempty', sql`length(trim(${table.code})) > 0`),
    check('ck_community_name_nonempty', sql`length(trim(${table.name})) > 0`),
    uniqueIndex('uq_community_code')
      .on(sql`lower(${table.code})`)
      .where(sql`${table.status} IN ('active', 'archived')`),
    index('ix_community_status_name').on(table.status, table.name),
  ],
);

export const communityMembership = pgTable(
  'community_membership',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id, { onDelete: 'restrict' }),
    communityId: uuid('community_id')
      .notNull()
      .references(() => community.id, { onDelete: 'restrict' }),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'pk_community_membership',
      columns: [table.userId, table.communityId],
    }),
    index('ix_community_membership_community_id').on(table.communityId),
  ],
);

export const communityRelations = relations(community, ({ many }) => ({
  memberships: many(communityMembership),
}));

export const communityMembershipRelations = relations(communityMembership, ({ one }) => ({
  user: one(appUser, {
    fields: [communityMembership.userId],
    references: [appUser.id],
  }),
  community: one(community, {
    fields: [communityMembership.communityId],
    references: [community.id],
  }),
}));
