import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { SYNC_EVENT_TYPES } from '@casecapture/shared';

const sqlList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    name: text('name').notNull(),
    email: text('email').notNull(),
    phone: text('phone').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: text('role').notNull().default('user'),
    status: text('status').notNull().default('active'),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('users_email_unique').on(table.email),
    uniqueIndex('users_email_lower_unique').on(sql`lower(${table.email})`),
    uniqueIndex('users_phone_unique').on(table.phone),
    check('users_role_check', sql`${table.role} IN ('user', 'admin')`),
    check('users_status_check', sql`${table.status} IN ('active', 'suspended')`),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    familyId: uuid('family_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    deviceLabel: text('device_label'),
    userAgent: text('user_agent'),
    ip: text('ip'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    replacedBy: uuid('replaced_by'),
  },
  (table) => [
    uniqueIndex('sessions_token_hash_unique').on(table.tokenHash),
    index('sessions_user_id_idx').on(table.userId),
    index('sessions_family_id_idx').on(table.familyId),
  ],
);

export const passwordResets = pgTable(
  'password_resets',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('password_resets_token_hash_unique').on(table.tokenHash), index('password_resets_user_id_idx').on(table.userId)],
);

export const emailVerifications = pgTable(
  'email_verifications',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('email_verifications_token_hash_unique').on(table.tokenHash),
    index('email_verifications_user_id_idx').on(table.userId),
  ],
);

export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Append-only log of anonymous device events (see packages/shared/src/events.ts). No free text. */
export const usageEvents = pgTable(
  'usage_events',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    eventId: uuid('event_id').notNull(),
    type: text('type').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    deviceId: uuid('device_id').notNull(),
    data: jsonb('data').notNull(),
  },
  (table) => [
    uniqueIndex('usage_events_user_event_unique').on(table.userId, table.eventId),
    index('usage_events_user_occurred_idx').on(table.userId, table.occurredAt),
    index('usage_events_type_occurred_idx').on(table.type, table.occurredAt),
    check('usage_events_type_check', sql`${table.type} IN (${sqlList(SYNC_EVENT_TYPES)})`),
  ],
);

/** Anonymous per-case "fingerprint", keyed by a random case UUID generated on the device. */
export const caseFingerprints = pgTable(
  'case_fingerprints',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    caseUuid: uuid('case_uuid').notNull(),
    specialty: text('specialty'),
    caseTypeIndex: integer('case_type_index'),
    status: text('status').notNull().default('draft'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    firstExportedAt: timestamp('first_exported_at', { withTimezone: true }),
    lastExportedAt: timestamp('last_exported_at', { withTimezone: true }),
    exportCount: integer('export_count').notNull().default(0),
    formats: text('formats')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    photoCount: integer('photo_count').notNull().default(0),
    slideCount: integer('slide_count').notNull().default(0),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.caseUuid] }),
    index('case_fingerprints_specialty_idx').on(table.specialty),
    check('case_fingerprints_status_check', sql`${table.status} IN ('draft', 'active', 'completed', 'archived')`),
  ],
);

/** One row per case that consumed quota. UNIQUE(user, case) => a case counts once, ever. */
export const quotaLedger = pgTable(
  'quota_ledger',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    caseUuid: uuid('case_uuid').notNull(),
    eventId: uuid('event_id').notNull(),
    source: text('source').notNull(),
    periodStart: timestamp('period_start', { withTimezone: true }),
    countedAt: timestamp('counted_at', { withTimezone: true }).notNull(),
    overage: boolean('overage').notNull().default(false),
  },
  (table) => [
    uniqueIndex('quota_ledger_user_case_unique').on(table.userId, table.caseUuid),
    index('quota_ledger_user_counted_idx').on(table.userId, table.countedAt),
    check('quota_ledger_source_check', sql`${table.source} IN ('trial', 'plan', 'bonus')`),
  ],
);

/** Extra-case credits (packs). Consumed after the monthly allowance; never expire. */
export const bonusCredits = pgTable(
  'bonus_credits',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    cases: integer('cases').notNull(),
    source: text('source').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('bonus_credits_user_idx').on(table.userId), check('bonus_credits_cases_check', sql`${table.cases} > 0`)],
);
