import { sql } from 'drizzle-orm';
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { CLINIC_TYPES, GOVERNORATES, ROLES, SYNC_EVENT_TYPES } from '@casecapture/shared';

/**
 * SQLite schema (runs on D1 in the cloud, and on a plain SQLite file on a VPS or a developer's PC).
 * - ids are UUID strings made in code (`crypto.randomUUID()`, works in Node and Workers)
 * - times are integer milliseconds since 1970 UTC (drizzle's `timestamp_ms` mode keeps the JS `Date` API)
 * - JSON is stored as text; money is integer piasters
 */

const sqlList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

/** "now" as integer milliseconds, computed by the database (works on every SQLite version, including D1). */
export const NOW_MS = sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`;

/** A UUID primary key generated in code. */
const idColumn = () => text('id').primaryKey().$defaultFn(() => crypto.randomUUID());
/** A required UTC timestamp (ms) that defaults to the moment of insert. */
const nowColumn = (name: string) => integer(name, { mode: 'timestamp_ms' }).notNull().default(NOW_MS);
/** A required UTC timestamp (ms), no default. */
const tsRequired = (name: string) => integer(name, { mode: 'timestamp_ms' }).notNull();
/** An optional UTC timestamp (ms). */
const tsOptional = (name: string) => integer(name, { mode: 'timestamp_ms' });
const jsonColumn = <T = unknown>(name: string) => text(name, { mode: 'json' }).$type<T>();

export const users = sqliteTable(
  'users',
  {
    id: idColumn(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    phone: text('phone').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: text('role').notNull().default('user'),
    status: text('status').notNull().default('active'),
    emailVerifiedAt: tsOptional('email_verified_at'),
    lastLoginAt: tsOptional('last_login_at'),
    /** Optional "about your practice" answers (branch 6a). Codes only, never patient data. */
    governorate: text('governorate'),
    city: text('city'),
    mainSpecialty: text('main_specialty'),
    clinicType: text('clinic_type'),
    marketingOptIn: integer('marketing_opt_in', { mode: 'boolean' }).notNull().default(true),
    /** Owner override of the free-trial case limit for this dentist (null = use the app setting). */
    trialLimitOverride: integer('trial_limit_override'),
    suspendedReason: text('suspended_reason'),
    createdAt: nowColumn('created_at'),
    updatedAt: nowColumn('updated_at'),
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
    check('users_city_check', sql`${table.city} IS NULL OR length(${table.city}) BETWEEN 1 AND 60`),
    index('users_created_idx').on(table.createdAt),
  ],
);

export const sessions = sqliteTable(
  'sessions',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    familyId: text('family_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    deviceLabel: text('device_label'),
    userAgent: text('user_agent'),
    ip: text('ip'),
    createdAt: nowColumn('created_at'),
    lastUsedAt: nowColumn('last_used_at'),
    expiresAt: tsRequired('expires_at'),
    revokedAt: tsOptional('revoked_at'),
    replacedBy: text('replaced_by'),
  },
  (table) => [
    uniqueIndex('sessions_token_hash_unique').on(table.tokenHash),
    index('sessions_user_id_idx').on(table.userId),
    index('sessions_family_id_idx').on(table.familyId),
  ],
);

export const passwordResets = sqliteTable(
  'password_resets',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: tsRequired('expires_at'),
    usedAt: tsOptional('used_at'),
    createdAt: nowColumn('created_at'),
  },
  (table) => [uniqueIndex('password_resets_token_hash_unique').on(table.tokenHash), index('password_resets_user_id_idx').on(table.userId)],
);

export const emailVerifications = sqliteTable(
  'email_verifications',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: tsRequired('expires_at'),
    usedAt: tsOptional('used_at'),
    createdAt: nowColumn('created_at'),
  },
  (table) => [
    uniqueIndex('email_verifications_token_hash_unique').on(table.tokenHash),
    index('email_verifications_user_id_idx').on(table.userId),
  ],
);

export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: jsonColumn('value').notNull(),
  updatedAt: nowColumn('updated_at'),
});

/** Append-only log of anonymous device events (see packages/shared/src/events.ts). No free text. */
export const usageEvents = sqliteTable(
  'usage_events',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    eventId: text('event_id').notNull(),
    type: text('type').notNull(),
    occurredAt: tsRequired('occurred_at'),
    receivedAt: nowColumn('received_at'),
    deviceId: text('device_id').notNull(),
    data: jsonColumn('data').notNull(),
  },
  (table) => [
    uniqueIndex('usage_events_user_event_unique').on(table.userId, table.eventId),
    index('usage_events_user_occurred_idx').on(table.userId, table.occurredAt),
    index('usage_events_type_occurred_idx').on(table.type, table.occurredAt),
    check('usage_events_type_check', sql`${table.type} IN (${sqlList(SYNC_EVENT_TYPES)})`),
  ],
);

/** Anonymous per-case "fingerprint", keyed by a random case UUID generated on the device. */
export const caseFingerprints = sqliteTable(
  'case_fingerprints',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    caseUuid: text('case_uuid').notNull(),
    specialty: text('specialty'),
    caseTypeIndex: integer('case_type_index'),
    status: text('status').notNull().default('draft'),
    createdAt: nowColumn('created_at'),
    firstExportedAt: tsOptional('first_exported_at'),
    lastExportedAt: tsOptional('last_exported_at'),
    exportCount: integer('export_count').notNull().default(0),
    formats: jsonColumn<string[]>('formats').notNull().default(sql`'[]'`),
    photoCount: integer('photo_count').notNull().default(0),
    slideCount: integer('slide_count').notNull().default(0),
    deletedAt: tsOptional('deleted_at'),
    updatedAt: nowColumn('updated_at'),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.caseUuid] }),
    index('case_fingerprints_specialty_idx').on(table.specialty),
    check('case_fingerprints_status_check', sql`${table.status} IN ('draft', 'active', 'completed', 'archived')`),
  ],
);

/** One row per case that consumed quota. UNIQUE(user, case) => a case counts once, ever. */
export const quotaLedger = sqliteTable(
  'quota_ledger',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    caseUuid: text('case_uuid').notNull(),
    eventId: text('event_id').notNull(),
    source: text('source').notNull(),
    periodStart: tsOptional('period_start'),
    countedAt: tsRequired('counted_at'),
    overage: integer('overage', { mode: 'boolean' }).notNull().default(false),
  },
  (table) => [
    uniqueIndex('quota_ledger_user_case_unique').on(table.userId, table.caseUuid),
    index('quota_ledger_user_counted_idx').on(table.userId, table.countedAt),
    check('quota_ledger_source_check', sql`${table.source} IN ('trial', 'plan', 'bonus')`),
  ],
);

/** Extra-case credits (packs). Consumed after the monthly allowance; never expire. */
export const bonusCredits = sqliteTable(
  'bonus_credits',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    cases: integer('cases').notNull(),
    source: text('source').notNull(),
    createdAt: nowColumn('created_at'),
  },
  (table) => [index('bonus_credits_user_idx').on(table.userId), check('bonus_credits_cases_check', sql`${table.cases} > 0`)],
);

// ---------------------------------------------------------------------------
// Subscriptions, packs and manual payments (branch 5). Money = integer piasters.
// ---------------------------------------------------------------------------

export const plans = sqliteTable(
  'plans',
  {
    id: idColumn(),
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
    features: jsonColumn('features').notNull(),
    badge: text('badge'),
    sort: integer('sort').notNull().default(0),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    createdAt: nowColumn('created_at'),
    updatedAt: nowColumn('updated_at'),
  },
  (table) => [
    uniqueIndex('plans_code_unique').on(table.code),
    check('plans_price_monthly_check', sql`${table.priceMonthly} >= 0`),
    check('plans_price_yearly_check', sql`${table.priceYearly} >= 0`),
    check('plans_cases_per_month_check', sql`${table.casesPerMonth} IS NULL OR ${table.casesPerMonth} > 0`),
    check('plans_badge_check', sql`${table.badge} IS NULL OR ${table.badge} IN ('popular')`),
  ],
);

export const packs = sqliteTable(
  'packs',
  {
    id: idColumn(),
    code: text('code').notNull(),
    nameEn: text('name_en').notNull(),
    nameAr: text('name_ar').notNull(),
    cases: integer('cases').notNull(),
    price: integer('price').notNull(),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    sort: integer('sort').notNull().default(0),
    createdAt: nowColumn('created_at'),
    updatedAt: nowColumn('updated_at'),
  },
  (table) => [
    uniqueIndex('packs_code_unique').on(table.code),
    check('packs_cases_check', sql`${table.cases} > 0`),
    check('packs_price_check', sql`${table.price} >= 0`),
  ],
);

/** Uploaded files (payment receipts). The bytes live in a FileStorage (local folder now, R2 later). */
export const files = sqliteTable(
  'files',
  {
    id: idColumn(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: text('purpose').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256').notNull(),
    storageKey: text('storage_key').notNull(),
    createdAt: nowColumn('created_at'),
  },
  (table) => [
    uniqueIndex('files_storage_key_unique').on(table.storageKey),
    index('files_owner_idx').on(table.ownerUserId),
    check('files_purpose_check', sql`${table.purpose} IN ('receipt', 'qr')`),
    check('files_size_check', sql`${table.size} > 0`),
  ],
);

export const paymentRequests = sqliteTable(
  'payment_requests',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    planId: text('plan_id').references(() => plans.id),
    billing: text('billing'),
    packId: text('pack_id').references(() => packs.id),
    amount: integer('amount').notNull(),
    method: text('method').notNull(),
    referenceCode: text('reference_code').notNull(),
    /** Chosen by the device once per checkout attempt; makes a retried submission idempotent (null on old rows). */
    clientRequestId: text('client_request_id'),
    senderPhone: text('sender_phone').notNull(),
    transactionRef: text('transaction_ref').notNull(),
    receiptFileId: text('receipt_file_id')
      .notNull()
      .references(() => files.id),
    status: text('status').notNull().default('pending'),
    adminNote: text('admin_note'),
    decidedBy: text('decided_by').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: tsOptional('decided_at'),
    /** What the dentist had at request time: {planId|'trial', name, billing, endsAt, trialRemaining}. */
    currentPlanSnapshot: jsonColumn('current_plan_snapshot').notNull(),
    /** What the dentist was shown at request time (amount, extraDays, dates...). */
    preview: jsonColumn('preview').notNull(),
    createdAt: nowColumn('created_at'),
    updatedAt: nowColumn('updated_at'),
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
    check('payment_requests_transaction_ref_check', sql`length(${table.transactionRef}) BETWEEN 1 AND 64`),
    check(
      'payment_requests_target_check',
      sql`(${table.kind} = 'plan' AND ${table.planId} IS NOT NULL AND ${table.billing} IS NOT NULL AND ${table.packId} IS NULL) OR (${table.kind} = 'pack' AND ${table.packId} IS NOT NULL AND ${table.planId} IS NULL AND ${table.billing} IS NULL)`,
    ),
  ],
);

/** Full history of a dentist's subscriptions (active, queued, expired, cancelled). */
export const subscriptions = sqliteTable(
  'subscriptions',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    planId: text('plan_id')
      .notNull()
      .references(() => plans.id, { onDelete: 'restrict' }),
    billing: text('billing').notNull(),
    status: text('status').notNull(),
    startsAt: tsRequired('starts_at'),
    endsAt: tsRequired('ends_at'),
    pricePaid: integer('price_paid').notNull(),
    extraDays: integer('extra_days').notNull().default(0),
    sourceRequestId: text('source_request_id').references(() => paymentRequests.id, { onDelete: 'set null' }),
    endedReason: text('ended_reason'),
    /** 'payment' = bought (approved request); 'admin' = given by staff. */
    source: text('source').notNull().default('payment'),
    createdAt: nowColumn('created_at'),
    updatedAt: nowColumn('updated_at'),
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
export const notifications = sqliteTable(
  'notifications',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    data: jsonColumn('data').notNull(),
    readAt: tsOptional('read_at'),
    createdAt: nowColumn('created_at'),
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
export const adminAuditLog = sqliteTable(
  'admin_audit_log',
  {
    id: idColumn(),
    actorId: text('actor_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    before: jsonColumn('before'),
    after: jsonColumn('after'),
    /** Extra details that are neither "before" nor "after" (reason, amounts, counts). */
    data: jsonColumn('data').notNull().default(sql`'{}'`),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: nowColumn('created_at'),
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
export const rolePermissions = sqliteTable(
  'role_permissions',
  {
    role: text('role').primaryKey(),
    permissions: jsonColumn<string[]>('permissions').notNull().default(sql`'[]'`),
    updatedAt: nowColumn('updated_at'),
  },
  (table) => [check('role_permissions_role_check', sql`${table.role} IN (${sqlList(STAFF_ROLE_LIST)})`)],
);

/** Authenticator-app secret of a staff member (AES-256-GCM encrypted). `enabledAt` null = set up but not confirmed yet. */
export const staffTotp = sqliteTable('staff_totp', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  secretEnc: text('secret_enc').notNull(),
  enabledAt: tsOptional('enabled_at'),
  /** The last accepted 30-second time step; a code can never be used twice. */
  lastUsedStep: integer('last_used_step'),
  createdAt: nowColumn('created_at'),
});

export const staffRecoveryCodes = sqliteTable(
  'staff_recovery_codes',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    usedAt: tsOptional('used_at'),
    createdAt: nowColumn('created_at'),
  },
  (table) => [index('staff_recovery_codes_user_idx').on(table.userId), uniqueIndex('staff_recovery_codes_hash_unique').on(table.userId, table.codeHash)],
);

export const AUTH_EVENT_TYPES = ['login', 'login_failed', 'logout', 'refresh', 'password_reset', 'mfa_enabled', 'mfa_failed'] as const;

/** Sign-in history. Never stores passwords; unknown identifiers are kept only as a keyed hash. */
export const authEvents = sqliteTable(
  'auth_events',
  {
    id: idColumn(),
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    deviceLabel: text('device_label'),
    identifierHash: text('identifier_hash'),
    createdAt: nowColumn('created_at'),
  },
  (table) => [
    index('auth_events_user_created_idx').on(table.userId, table.createdAt),
    index('auth_events_type_created_idx').on(table.type, table.createdAt),
    check('auth_events_type_check', sql`${table.type} IN (${sqlList(AUTH_EVENT_TYPES)})`),
  ],
);

/** Private staff notes about a dentist. */
export const adminNotes = sqliteTable(
  'admin_notes',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    authorId: text('author_id').references(() => users.id, { onDelete: 'set null' }),
    text: text('text').notNull(),
    createdAt: nowColumn('created_at'),
  },
  (table) => [index('admin_notes_user_idx').on(table.userId, table.createdAt), check('admin_notes_text_check', sql`length(${table.text}) BETWEEN 1 AND 2000`)],
);

export const staffInvites = sqliteTable(
  'staff_invites',
  {
    id: idColumn(),
    email: text('email').notNull(),
    name: text('name').notNull(),
    role: text('role').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: tsRequired('expires_at'),
    invitedBy: text('invited_by').references(() => users.id, { onDelete: 'set null' }),
    acceptedAt: tsOptional('accepted_at'),
    createdAt: nowColumn('created_at'),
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
export const contentVersions = sqliteTable(
  'content_versions',
  {
    version: integer('version').primaryKey({ autoIncrement: true }),
    doc: jsonColumn('doc').notNull(),
    note: text('note').notNull().default(''),
    publishedBy: text('published_by').references(() => users.id, { onDelete: 'set null' }),
    publishedAt: nowColumn('published_at'),
    /** Set when this version was made by rolling back to an earlier one. */
    isRollbackOf: integer('is_rollback_of'),
  },
  (table) => [
    check('content_versions_note_check', sql`length(${table.note}) <= 300`),
    check('content_versions_rollback_check', sql`${table.isRollbackOf} IS NULL OR ${table.isRollbackOf} >= 1`),
  ],
);

/** The unpublished work in progress (one shared draft, row 'main'). */
export const contentDrafts = sqliteTable('content_drafts', {
  id: text('id').primaryKey().default('main'),
  doc: jsonColumn('doc').notNull(),
  updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: nowColumn('updated_at'),
});

/**
 * Internal helper table for atomic batches (see `atomic.ts`). It is always empty: a guard statement inserts a row only
 * when its condition is FALSE, and that row violates the CHECK, which aborts (rolls back) the whole batch.
 */
export const atomicGuard = sqliteTable('atomic_guard', { ok: integer('ok').notNull() }, (table) => [check('atomic_guard_failed', sql`${table.ok} = 1`)]);
