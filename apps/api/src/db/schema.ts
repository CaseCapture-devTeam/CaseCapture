import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, jsonb, pgTable, primaryKey, serial, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { CLINIC_TYPES, GOVERNORATES, ROLES, SYNC_EVENT_TYPES } from '@casecapture/shared';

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
    /** Optional "about your practice" answers (branch 6a). Codes only, never patient data. */
    governorate: text('governorate'),
    city: text('city'),
    mainSpecialty: text('main_specialty'),
    clinicType: text('clinic_type'),
    marketingOptIn: boolean('marketing_opt_in').notNull().default(true),
    /** Owner override of the free-trial case limit for this dentist (null = use the app setting). */
    trialLimitOverride: integer('trial_limit_override'),
    suspendedReason: text('suspended_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('users_email_unique').on(table.email),
    uniqueIndex('users_email_lower_unique').on(sql`lower(${table.email})`),
    uniqueIndex('users_phone_unique').on(table.phone),
    check('users_role_check', sql`${table.role} IN (${sqlList(ROLES)})`),
    check('users_status_check', sql`${table.status} IN ('active', 'suspended')`),
    check('users_governorate_check', sql`${table.governorate} IS NULL OR ${table.governorate} IN (${sqlList(GOVERNORATES)})`),
    check('users_clinic_type_check', sql`${table.clinicType} IS NULL OR ${table.clinicType} IN (${sqlList(CLINIC_TYPES)})`),
    check('users_trial_limit_override_check', sql`${table.trialLimitOverride} IS NULL OR ${table.trialLimitOverride} > 0`),
    check('users_city_check', sql`${table.city} IS NULL OR char_length(${table.city}) BETWEEN 1 AND 60`),
    index('users_created_idx').on(table.createdAt),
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

// ---------------------------------------------------------------------------
// Subscriptions, packs and manual payments (branch 5). Money = integer piasters.
// ---------------------------------------------------------------------------

export const plans = pgTable(
  'plans',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    code: text('code').notNull(),
    nameEn: text('name_en').notNull(),
    nameAr: text('name_ar').notNull(),
    descEn: text('desc_en').notNull().default(''),
    descAr: text('desc_ar').notNull().default(''),
    priceMonthly: integer('price_monthly').notNull(),
    priceYearly: integer('price_yearly').notNull(),
    /** null = unlimited cases per month. */
    casesPerMonth: integer('cases_per_month'),
    /** {formats[], watermark, branding, driveBackup, templates, maxDevices, prioritySupport} */
    features: jsonb('features').notNull(),
    badge: text('badge'),
    sort: integer('sort').notNull().default(0),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('plans_code_unique').on(table.code),
    check('plans_price_monthly_check', sql`${table.priceMonthly} >= 0`),
    check('plans_price_yearly_check', sql`${table.priceYearly} >= 0`),
    check('plans_cases_per_month_check', sql`${table.casesPerMonth} IS NULL OR ${table.casesPerMonth} > 0`),
    check('plans_badge_check', sql`${table.badge} IS NULL OR ${table.badge} IN ('popular')`),
  ],
);

export const packs = pgTable(
  'packs',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    code: text('code').notNull(),
    nameEn: text('name_en').notNull(),
    nameAr: text('name_ar').notNull(),
    cases: integer('cases').notNull(),
    price: integer('price').notNull(),
    active: boolean('active').notNull().default(true),
    sort: integer('sort').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('packs_code_unique').on(table.code),
    check('packs_cases_check', sql`${table.cases} > 0`),
    check('packs_price_check', sql`${table.price} >= 0`),
  ],
);

/** Uploaded files (payment receipts). The bytes live in a FileStorage (local folder now, R2 later). */
export const files = pgTable(
  'files',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    ownerUserId: uuid('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: text('purpose').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256').notNull(),
    storageKey: text('storage_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('files_storage_key_unique').on(table.storageKey),
    index('files_owner_idx').on(table.ownerUserId),
    check('files_purpose_check', sql`${table.purpose} IN ('receipt', 'qr')`),
    check('files_size_check', sql`${table.size} > 0`),
  ],
);

export const paymentRequests = pgTable(
  'payment_requests',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    planId: uuid('plan_id').references(() => plans.id),
    billing: text('billing'),
    packId: uuid('pack_id').references(() => packs.id),
    amount: integer('amount').notNull(),
    method: text('method').notNull(),
    referenceCode: text('reference_code').notNull(),
    /** Chosen by the device once per checkout attempt; makes a retried submission idempotent (null on old rows). */
    clientRequestId: uuid('client_request_id'),
    senderPhone: text('sender_phone').notNull(),
    transactionRef: text('transaction_ref').notNull(),
    receiptFileId: uuid('receipt_file_id')
      .notNull()
      .references(() => files.id),
    status: text('status').notNull().default('pending'),
    adminNote: text('admin_note'),
    decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /** What the dentist had at request time: {planId|'trial', name, billing, endsAt, trialRemaining}. */
    currentPlanSnapshot: jsonb('current_plan_snapshot').notNull(),
    /** What the dentist was shown at request time (amount, extraDays, dates...). */
    preview: jsonb('preview').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('payment_requests_reference_code_unique').on(table.referenceCode),
    uniqueIndex('payment_requests_user_client_request_unique').on(table.userId, table.clientRequestId),
    index('payment_requests_status_created_idx').on(table.status, table.createdAt),
    index('payment_requests_user_created_idx').on(table.userId, table.createdAt),
    check('payment_requests_kind_check', sql`${table.kind} IN ('plan', 'pack')`),
    check('payment_requests_billing_check', sql`${table.billing} IS NULL OR ${table.billing} IN ('monthly', 'yearly')`),
    check('payment_requests_method_check', sql`${table.method} IN ('instapay', 'vodafone_cash')`),
    check('payment_requests_status_check', sql`${table.status} IN ('pending', 'approved', 'rejected', 'cancelled')`),
    check('payment_requests_amount_check', sql`${table.amount} >= 0`),
    check('payment_requests_transaction_ref_check', sql`char_length(${table.transactionRef}) BETWEEN 1 AND 64`),
    check(
      'payment_requests_target_check',
      sql`(${table.kind} = 'plan' AND ${table.planId} IS NOT NULL AND ${table.billing} IS NOT NULL AND ${table.packId} IS NULL) OR (${table.kind} = 'pack' AND ${table.packId} IS NOT NULL AND ${table.planId} IS NULL AND ${table.billing} IS NULL)`,
    ),
  ],
);

/** Full history of a dentist's subscriptions (active, queued, expired, cancelled). */
export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plans.id, { onDelete: 'restrict' }),
    billing: text('billing').notNull(),
    status: text('status').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    pricePaid: integer('price_paid').notNull(),
    extraDays: integer('extra_days').notNull().default(0),
    sourceRequestId: uuid('source_request_id').references(() => paymentRequests.id, { onDelete: 'set null' }),
    endedReason: text('ended_reason'),
    /** 'payment' = bought (approved request); 'admin' = given by staff. */
    source: text('source').notNull().default('payment'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('subscriptions_user_starts_idx').on(table.userId, table.startsAt),
    index('subscriptions_status_ends_idx').on(table.status, table.endsAt),
    check('subscriptions_source_check', sql`${table.source} IN ('payment', 'admin')`),
    check('subscriptions_billing_check', sql`${table.billing} IN ('monthly', 'yearly')`),
    check('subscriptions_status_check', sql`${table.status} IN ('active', 'scheduled', 'expired', 'cancelled')`),
    check('subscriptions_price_paid_check', sql`${table.pricePaid} >= 0`),
    check('subscriptions_extra_days_check', sql`${table.extraDays} >= 0`),
    check('subscriptions_dates_check', sql`${table.endsAt} >= ${table.startsAt}`),
  ],
);

/** In-app notices, pulled by the web app with /v1/sync and /v1/notifications. `data` holds ids/names/amounts only. */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    data: jsonb('data').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('notifications_user_read_idx').on(table.userId, table.readAt),
    check(
      'notifications_type_check',
      sql`${table.type} IN ('payment_request_submitted', 'payment_approved', 'payment_rejected', 'subscription_expiring')`,
    ),
  ],
);

/** Every admin action (who, what, when, before -> after), kept even if the staff account is later removed. */
export const adminAuditLog = pgTable(
  'admin_audit_log',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    before: jsonb('before'),
    after: jsonb('after'),
    /** Extra details that are neither "before" nor "after" (reason, amounts, counts). */
    data: jsonb('data')
      .notNull()
      .default(sql`'{}'::jsonb`),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('admin_audit_log_target_idx').on(table.targetType, table.targetId),
    index('admin_audit_log_created_idx').on(table.createdAt),
    index('admin_audit_log_actor_idx').on(table.actorId, table.createdAt),
    index('admin_audit_log_action_idx').on(table.action, table.createdAt),
  ],
);

// ---------------------------------------------------------------------------
// Owner console (branch 6a): roles, two-step login, login events, notes, invites.
// ---------------------------------------------------------------------------

const STAFF_ROLE_LIST = ROLES.filter((r) => r !== 'user');

/** Owner-adjustable permissions per staff role (seeded from the defaults in packages/shared). */
export const rolePermissions = pgTable(
  'role_permissions',
  {
    role: text('role').primaryKey(),
    permissions: text('permissions')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check('role_permissions_role_check', sql`${table.role} IN (${sqlList(STAFF_ROLE_LIST)})`)],
);

/** Authenticator-app secret of a staff member (AES-256-GCM encrypted). `enabledAt` null = set up but not confirmed yet. */
export const staffTotp = pgTable('staff_totp', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  secretEnc: text('secret_enc').notNull(),
  enabledAt: timestamp('enabled_at', { withTimezone: true }),
  /** The last accepted 30-second time step; a code can never be used twice. */
  lastUsedStep: bigint('last_used_step', { mode: 'number' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const staffRecoveryCodes = pgTable(
  'staff_recovery_codes',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('staff_recovery_codes_user_idx').on(table.userId), uniqueIndex('staff_recovery_codes_hash_unique').on(table.userId, table.codeHash)],
);

export const AUTH_EVENT_TYPES = ['login', 'login_failed', 'logout', 'refresh', 'password_reset', 'mfa_enabled', 'mfa_failed'] as const;

/** Sign-in history. Never stores passwords; unknown identifiers are kept only as a keyed hash. */
export const authEvents = pgTable(
  'auth_events',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    deviceLabel: text('device_label'),
    identifierHash: text('identifier_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('auth_events_user_created_idx').on(table.userId, table.createdAt),
    index('auth_events_type_created_idx').on(table.type, table.createdAt),
    check('auth_events_type_check', sql`${table.type} IN (${sqlList(AUTH_EVENT_TYPES)})`),
  ],
);

/** Private staff notes about a dentist. */
export const adminNotes = pgTable(
  'admin_notes',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id').references(() => users.id, { onDelete: 'set null' }),
    text: text('text').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('admin_notes_user_idx').on(table.userId, table.createdAt), check('admin_notes_text_check', sql`char_length(${table.text}) BETWEEN 1 AND 2000`)],
);

export const staffInvites = pgTable(
  'staff_invites',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    email: text('email').notNull(),
    name: text('name').notNull(),
    role: text('role').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    invitedBy: uuid('invited_by').references(() => users.id, { onDelete: 'set null' }),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('staff_invites_token_hash_unique').on(table.tokenHash),
    index('staff_invites_email_idx').on(sql`lower(${table.email})`),
    check('staff_invites_role_check', sql`${table.role} IN (${sqlList(STAFF_ROLE_LIST)})`),
  ],
);

// ---------------------------------------------------------------------------
// Owner console (branch 6b): the dental content published to every dentist's app.
// ---------------------------------------------------------------------------

/** Every published version of the content (packages/shared/src/content.ts). Append-only: a rollback adds a new row. */
export const contentVersions = pgTable(
  'content_versions',
  {
    version: serial('version').primaryKey(),
    doc: jsonb('doc').notNull(),
    note: text('note').notNull().default(''),
    publishedBy: uuid('published_by').references(() => users.id, { onDelete: 'set null' }),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
    /** Set when this version was made by rolling back to an earlier one. */
    isRollbackOf: integer('is_rollback_of'),
  },
  (table) => [
    check('content_versions_note_check', sql`char_length(${table.note}) <= 300`),
    check('content_versions_rollback_check', sql`${table.isRollbackOf} IS NULL OR ${table.isRollbackOf} >= 1`),
  ],
);

/** The unpublished work in progress (one shared draft, row 'main'). */
export const contentDrafts = pgTable('content_drafts', {
  id: text('id').primaryKey().default('main'),
  doc: jsonb('doc').notNull(),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
