import { sql } from 'drizzle-orm';
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { BASE_ROLES, CAMPAIGN_KINDS, CAMPAIGN_STATUSES, CHARGE_REASONS, CLINIC_TYPES, GOVERNORATES, ISSUE_FORM_FACTORS, ISSUE_KINDS, ISSUE_REQUEST_KINDS, ISSUE_STATUSES, LEDGER_KINDS, PATIENT_ANSWER_BOX_MAX, PAYMENT_KINDS, QUOTA_LEDGER_KINDS, ROLES, SHARE_CTAS, SORTER_KINDS, SORTER_SOURCES, SYNC_EVENT_TYPES, TEAM_ENTRY_KINDS, TEAM_MEMBER_ROLES, TEAM_SUGGESTION_STATUSES } from '@casecapture/shared';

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
    /**
     * "Send me tips and offers" (marketing email). The column default is still true (a column default cannot be changed without
     * rebuilding the table), so code that creates an account MUST set false (`createUser` does) and eligibility ALSO requires
     * `marketing_opt_in_at` to be set: a row created by any other path is never emailed.
     */
    marketingOptIn: integer('marketing_opt_in', { mode: 'boolean' }).notNull().default(true),
    /** When the dentist last chose (ticked, unticked or unsubscribed). Null = they never chose, whatever the flag says. */
    marketingOptInAt: tsOptional('marketing_opt_in_at'),
    /** Owner override of the free-trial case limit for this dentist (null = use the app setting). */
    trialLimitOverride: integer('trial_limit_override'),
    /**
     * Pay-as-you-go wallet balance in piasters (can be negative after an offline overspend). A cached copy of
     * SUM(wallet_ledger.amount): every batch that writes the ledger sets it again from the ledger, so it cannot drift.
     */
    walletBalance: integer('wallet_balance').notNull().default(0),
    suspendedReason: text('suspended_reason'),
    /** The dentist's short invite code (7 characters, unambiguous alphabet). Created on first need; null until then. */
    referralCode: text('referral_code'),
    /** Who invited this dentist (set once at sign-up; never changes). */
    referredBy: text('referred_by'),
    /** The owner stopped this dentist from inviting: no new sign-ups are linked to their code and they get no inviter reward. */
    referralBlocked: integer('referral_blocked', { mode: 'boolean' }).notNull().default(false),
    /** Staff set: never list this dentist on a WhatsApp outreach list (they asked not to be contacted there). */
    noWhatsapp: integer('no_whatsapp', { mode: 'boolean' }).notNull().default(false),
    /** When this dentist's Google Drive backup was last confirmed connected (ms, null = never / not connected). Account level only, no Drive content. */
    driveConnectedAt: tsOptional('drive_connected_at'),
    /** A masked hint of the connected Google account (for example `d***@gmail.com`), so a second device can say which account to use. Null = none. */
    driveAccountHint: text('drive_account_hint'),
    /** Where the dentist first met us: 'share' = opened a shared case link, 'file' = received an exported file. Null = neither / unknown. Allowed values are checked in code (a column added later cannot get a CHECK in SQLite). */
    signupSource: text('signup_source'),
    /** The anonymous visit id (made in the browser of someone who opened a share link) that this account was created from. Names nobody; links the account to its `share_visits` row. Null = none. */
    signupVisitor: text('signup_visitor'),
    /** The dentist whose shared case link brought this account in (the sharer; set once at sign-up, never changes, never the account itself). Only the COUNT of verified, active accounts is ever shown to that dentist; the name never. Null = none. */
    signupShareOwner: text('signup_share_owner'),
    createdAt: nowColumn('created_at'),
    updatedAt: nowColumn('updated_at'),
  },
  (table) => [
    uniqueIndex('users_email_unique').on(table.email),
    uniqueIndex('users_referral_code_unique').on(table.referralCode),
    index('users_referred_by_idx').on(table.referredBy),
    index('users_signup_share_owner_idx').on(table.signupShareOwner),
    uniqueIndex('users_email_lower_unique').on(sql`lower(${table.email})`),
    uniqueIndex('users_phone_unique').on(table.phone),
    check('users_role_check', sql`${table.role} IN (${sqlList(BASE_ROLES)})`),
    check('users_status_check', sql`${table.status} IN ('active', 'suspended')`),
    check('users_governorate_check', sql`${table.governorate} IS NULL OR ${table.governorate} IN (${sqlList(GOVERNORATES)})`),
    check('users_clinic_type_check', sql`${table.clinicType} IS NULL OR ${table.clinicType} IN (${sqlList(CLINIC_TYPES)})`),
    check('users_trial_limit_override_check', sql`${table.trialLimitOverride} IS NULL OR ${table.trialLimitOverride} > 0`),
    check('users_city_check', sql`${table.city} IS NULL OR length(${table.city}) BETWEEN 1 AND 60`),
    index('users_created_idx').on(table.createdAt),
  ],
);

/**
 * Per-dentist preferences mirrored from the device (doctor name, default specialty, language ...). One row per (dentist, key); the
 * allowed keys and the shape of each value are checked in code (packages/shared/src/prefs.ts), NOT by a table check, so a new preference
 * never needs a migration. `value` is JSON text. Account-level choices only, never patient data.
 */
export const userPrefs = sqliteTable(
  'user_prefs',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    value: text('value').notNull(),
    updatedAt: tsRequired('updated_at'),
  },
  (table) => [primaryKey({ columns: [table.userId, table.key] })],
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
    /** The session this one was minted from (a rotation, or a repeat inside the grace window). Caps grace re-issues. */
    rotatedFrom: text('rotated_from'),
    /** False for "do not remember me": a browser-session cookie and a 12-hour server session. */
    persistent: integer('persistent', { mode: 'boolean' }).notNull().default(true),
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

/**
 * A dentist asked to move the account to a new e-mail address. The link in the mail sent to the NEW address carries a random token (only its hash is kept here).
 * The account's e-mail changes only when that link is opened (see services/emailChanges.ts); until then nothing about the account changes.
 */
export const emailChanges = sqliteTable(
  'email_changes',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The requested address, already trimmed and lower-cased. */
    newEmail: text('new_email').notNull(),
    tokenHash: text('token_hash').notNull(),
    createdAt: nowColumn('created_at'),
    expiresAt: tsRequired('expires_at'),
    usedAt: tsOptional('used_at'),
  },
  (table) => [uniqueIndex('email_changes_token_hash_unique').on(table.tokenHash), index('email_changes_user_id_idx').on(table.userId)],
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

/**
 * One row per case charge. UNIQUE(user, case, kind, cycle) => a case is charged once per cycle (cycle 1 = first paid export;
 * a new cycle starts when the free re-export window ended or the photos were replaced). `kind` says what was charged: an 'export', or the
 * case's 'patient_page' (always cycle 1: once per case, updates and a new page for the same case are free), or the case's 'team_case' (sharing it with
 * colleagues: cycle 1, reason 'first', once per case; stopping and sharing again, adding or removing colleagues are free). A free first patient page is
 * a row with source 'free_page'; a free first team case is a row with source 'free_team'; a free first case video is a row with source 'free_video';
 * a case's 'video' charge is cycle 1, reason 'first', once per case (making the same video again is free); a page that existed before pages cost a case is a
 * 'grandfathered' token (see migration 0022).
 */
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
    /** Charge cycle of the case (1 = first paid export). */
    cycle: integer('cycle').notNull().default(1),
    /** Why this cycle started: 'first' | 'window_expired' | 'photos_replaced' (null on rows from before branch 7 = first). */
    reason: text('reason'),
    /** Piasters taken from the wallet by this charge (0 unless source = 'wallet'). */
    charged: integer('charged').notNull().default(0),
    /** When the device says the charge happened (never later than the server received it); null on old rows. */
    eventAt: tsOptional('event_at'),
    /** What was charged: 'export' (a case export), 'patient_page' (the case's patient page) 'team_case' (the case shared with colleagues) 'video' (the case's video, made on the device) or 'video_clean' (the removal of the CaseCapture line from it: cycle 1, once per case, no free first one, paid by trial, plan, pack or wallet), 'share_extra' (one more live share link for 30 days: the case_uuid is the extra's own id, cycle 1) or 'share_download' (the PDF download of one share link: the case_uuid is derived from the link's id, cycle 1, free for Pro). */
    kind: text('kind').notNull().default('export'),
  },
  (table) => [
    uniqueIndex('quota_ledger_user_case_kind_cycle_unique').on(table.userId, table.caseUuid, table.kind, table.cycle),
    index('quota_ledger_user_counted_idx').on(table.userId, table.countedAt),
    check('quota_ledger_source_check', sql`${table.source} IN ('trial', 'plan', 'bonus', 'wallet', 'free_page', 'grandfathered', 'free_team', 'free_video')`),
    check('quota_ledger_kind_check', sql`${table.kind} IN (${sqlList(QUOTA_LEDGER_KINDS)})`),
    check('quota_ledger_cycle_check', sql`${table.cycle} >= 1`),
    check('quota_ledger_reason_check', sql`${table.reason} IS NULL OR ${table.reason} IN (${sqlList(CHARGE_REASONS)})`),
    check('quota_ledger_charged_check', sql`${table.charged} >= 0`),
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
    /** 0 = no yearly option (SQLite/D1 cannot relax NOT NULL without rebuilding the table; the API shows 0 as null). */
    priceYearly: integer('price_yearly').notNull(),
    /** null = unlimited cases per month. */
    casesPerMonth: integer('cases_per_month'),
    /**
     * Extra cases a YEARLY subscription adds to its pool: pool = casesPerMonth x 12 + yearlyBonusCases (0 = none). Whole number 0..100000, checked by the
     * API (zod), NOT by a table check: the table already has checks, and adding one would make drizzle-kit rebuild the table.
     */
    yearlyBonusCases: integer('yearly_bonus_cases').notNull().default(0),
    /** {formats[], watermark, branding, driveBackup, templates, maxDevices, prioritySupport} */
    features: jsonColumn('features').notNull(),
    badge: text('badge'),
    sort: integer('sort').notNull().default(0),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    /** Soft delete: set = removed for good (hidden everywhere, kept for history, code can never be reused). */
    removedAt: tsOptional('removed_at'),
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
    /** Soft delete: set = removed for good (hidden everywhere, kept for history, code can never be reused). */
    removedAt: tsOptional('removed_at'),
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
    /** Top-ups only: piasters the dentist sent into the wallet (same as `amount`). */
    topupAmount: integer('topup_amount'),
    /** Top-ups only: the tier bonus credited when the request was approved. */
    topupBonus: integer('topup_bonus'),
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
    /** What the server's AI reader read from the payment screenshot (the `receiptReadSchema` fields and nothing else); null = nothing was read. */
    readJson: jsonColumn('read_json'),
    /** What the automatic checks decided (`autoDecisionSchema`): the mode, the outcome and one line per check; null = the checks did not run. */
    autoJson: jsonColumn('auto_json'),
    /** Set when the system approved the request by itself (never a person), ms since 1970. */
    autoApprovedAt: tsOptional('auto_approved_at'),
    /** An automatic approval can be undone until this moment. */
    undoUntil: tsOptional('undo_until'),
    /** sha256 of the screenshot bytes as the device computed it: the same picture twice is the same hash. */
    imageHash: text('image_hash'),
    /** What the AI reader said about the screenshot, on our server (`{ v: 1, provider, model, ms, at, ok, reason?, issues, usage?, extra, raw }`); null = it was not read by the AI. */
    aiJson: jsonColumn('ai_json'),
    createdAt: nowColumn('created_at'),
    updatedAt: nowColumn('updated_at'),
  },
  (table) => [
    uniqueIndex('payment_requests_reference_code_unique').on(table.referenceCode),
    uniqueIndex('payment_requests_user_client_request_unique').on(table.userId, table.clientRequestId),
    index('payment_requests_status_created_idx').on(table.status, table.createdAt),
    index('payment_requests_user_created_idx').on(table.userId, table.createdAt),
    index('payment_requests_image_hash_idx').on(table.imageHash),
    index('payment_requests_transaction_ref_idx').on(table.transactionRef),
    check('payment_requests_kind_check', sql`${table.kind} IN (${sqlList(PAYMENT_KINDS)})`),
    check('payment_requests_billing_check', sql`${table.billing} IS NULL OR ${table.billing} IN ('monthly', 'yearly')`),
    check('payment_requests_method_check', sql`${table.method} IN ('instapay', 'vodafone_cash')`),
    check('payment_requests_status_check', sql`${table.status} IN ('pending', 'approved', 'rejected', 'cancelled')`),
    check('payment_requests_amount_check', sql`${table.amount} >= 0`),
    check('payment_requests_transaction_ref_check', sql`length(${table.transactionRef}) BETWEEN 1 AND 64`),
    check(
      'payment_requests_target_check',
      sql`(${table.kind} = 'plan' AND ${table.planId} IS NOT NULL AND ${table.billing} IS NOT NULL AND ${table.packId} IS NULL AND ${table.topupAmount} IS NULL) OR (${table.kind} = 'pack' AND ${table.packId} IS NOT NULL AND ${table.planId} IS NULL AND ${table.billing} IS NULL AND ${table.topupAmount} IS NULL) OR (${table.kind} = 'topup' AND ${table.topupAmount} IS NOT NULL AND ${table.topupAmount} > 0 AND ${table.planId} IS NULL AND ${table.packId} IS NULL AND ${table.billing} IS NULL)`,
    ),
    check('payment_requests_topup_bonus_check', sql`${table.topupBonus} IS NULL OR ${table.topupBonus} >= 0`),
  ],
);

/**
 * One row per attempt to read a payment screenshot with the AI reader (on submit, or when the owner reads one again). Numbers and reason codes ONLY:
 * never a word from the picture. It is what the hourly limit, the daily AI budget, the usage line and the reader-health block count.
 */
export const receiptReads = sqliteTable(
  'receipt_reads',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    requestId: text('request_id'),
    source: text('source').notNull(),
    provider: text('provider').notNull(),
    model: text('model'),
    ok: integer('ok', { mode: 'boolean' }).notNull(),
    reason: text('reason'),
    ms: integer('ms').notNull().default(0),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    /** Millionths of a US dollar (1,000,000 = 1 USD); null = the price or the token counts were not known. */
    costMicroUsd: integer('cost_micro_usd'),
    createdAt: nowColumn('created_at'),
  },
  (table) => [
    index('receipt_reads_created_idx').on(table.createdAt),
    index('receipt_reads_user_created_idx').on(table.userId, table.createdAt),
    check('receipt_reads_source_check', sql`${table.source} IN ('submit', 'reread')`),
  ],
);

/**
 * The wallet's books: one row per money movement (piasters, signed). The balance is the sum. Rows are never edited;
 * a mistake is corrected by a new 'adjustment' or 'refund' row.
 */
export const walletLedger = sqliteTable(
  'wallet_ledger',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    amount: integer('amount').notNull(),
    /** The case a charge belongs to (its random id; no patient data). */
    caseRef: text('case_ref'),
    cycle: integer('cycle'),
    /** The approved top-up request behind a 'topup' / 'bonus' row. */
    paymentRequestId: text('payment_request_id').references(() => paymentRequests.id, { onDelete: 'set null' }),
    /** The staff member behind an 'adjustment'. */
    actorId: text('actor_id').references(() => users.id, { onDelete: 'set null' }),
    /** Adjustments only. */
    reason: text('reason'),
    createdAt: nowColumn('created_at'),
  },
  (table) => [
    index('wallet_ledger_user_created_idx').on(table.userId, table.createdAt),
    // A case is charged once per cycle, even if two devices send the charge at the same moment.
    uniqueIndex('wallet_ledger_charge_unique')
      .on(table.userId, table.caseRef, table.cycle)
      .where(sql`${table.kind} = 'charge'`),
    // An approved request credits the wallet once (a 'topup' row and at most one 'bonus' row).
    uniqueIndex('wallet_ledger_request_kind_unique')
      .on(table.paymentRequestId, table.kind)
      .where(sql`${table.paymentRequestId} IS NOT NULL AND ${table.kind} IN ('topup', 'bonus')`),
    // A loyalty-level gift ('bonus' row, reason 'level:<id>') is paid once per dentist, however many charges cross the level together.
    uniqueIndex('wallet_ledger_level_gift_unique')
      .on(table.userId, table.reason)
      .where(sql`${table.kind} = 'bonus' AND ${table.reason} LIKE 'level:%'`),
    // A referral reward ('bonus' row, reason 'referral:inviter:<inviteeId>' / 'referral:invitee:<inviteeId>') is paid once.
    uniqueIndex('wallet_ledger_referral_unique')
      .on(table.userId, table.reason)
      .where(sql`${table.kind} = 'bonus' AND ${table.reason} LIKE 'referral:%'`),
    // A campaign gift ('bonus' row, reason 'campaign:<campaign id>') is paid once per dentist and campaign.
    uniqueIndex('wallet_ledger_campaign_gift_unique')
      .on(table.userId, table.reason)
      .where(sql`${table.kind} = 'bonus' AND ${table.reason} LIKE 'campaign:%'`),
    // A streak gift ('bonus' row, reason 'streak:<iso date of the week>') is paid once per dentist and week.
    uniqueIndex('wallet_ledger_streak_gift_unique')
      .on(table.userId, table.reason)
      .where(sql`${table.kind} = 'bonus' AND ${table.reason} LIKE 'streak:%'`),
    // A weekly-goal gift ('bonus' row, reason 'weekly:<iso date of the week>') is paid once per dentist and week.
    uniqueIndex('wallet_ledger_weekly_gift_unique')
      .on(table.userId, table.reason)
      .where(sql`${table.kind} = 'bonus' AND ${table.reason} LIKE 'weekly:%'`),
    check('wallet_ledger_kind_check', sql`${table.kind} IN (${sqlList(LEDGER_KINDS)})`),
    check('wallet_ledger_amount_check', sql`${table.amount} <> 0`),
    check('wallet_ledger_sign_check', sql`(${table.kind} IN ('topup', 'bonus', 'refund') AND ${table.amount} > 0) OR (${table.kind} = 'charge' AND ${table.amount} < 0) OR ${table.kind} = 'adjustment'`),
    check('wallet_ledger_charge_check', sql`${table.kind} <> 'charge' OR (${table.caseRef} IS NOT NULL AND ${table.cycle} IS NOT NULL)`),
    check('wallet_ledger_reason_check', sql`${table.reason} IS NULL OR length(${table.reason}) <= 300`),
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
    /**
     * A yearly subscription's cases for the WHOLE year as one pool, fixed when it was bought (casesPerMonth x 12 + the plan's yearly bonus at that
     * moment). NULL = no pool: the plan's cases reset every month (monthly plans, unlimited plans, and yearly subscriptions made before pools
     * existed, which keep their monthly resets until they end). Never edited after the row is written. Not checked by a table check (see plans.yearlyBonusCases).
     */
    poolCases: integer('pool_cases'),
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

/**
 * In-app notices, pulled by the web app with /v1/sync and /v1/notifications. `data` holds ids/names/amounts only.
 * `actor_id` is the dentist who CAUSED a notice meant for somebody else (`stage_specialist`, and the four team-case notices `shared_joined`, `shared_activity`,
 * `shared_removed`, `shared_invited`, and the round-7 `shared_turn`, `shared_mention`, `shared_suggested`, whose `data` is exactly `{ teamCaseId, fromName, kind? }`, plus `stageId?` on a mention: a structural stage id such as `p:1`). It exists so the server can dedupe and cap what one
 * dentist sends; it is never returned by the notifications API (`toNotificationDto` lists the columns it shows), and it goes to NULL when that dentist's
 * account is deleted (the notice itself stays, with the name it already carries).
 */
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
    actorId: text('actor_id').references(() => users.id, { onDelete: 'set null' }),
  },
  (table) => [
    index('notifications_user_read_idx').on(table.userId, table.readAt),
    index('notifications_actor_idx').on(table.actorId, table.type, table.createdAt),
    check(
      'notifications_type_check',
      sql`${table.type} IN ('payment_request_submitted', 'payment_approved', 'payment_rejected', 'subscription_expiring', 'level_reached', 'referral_reward', 'team_promoted', 'stage_specialist', 'shared_joined', 'shared_activity', 'shared_removed', 'shared_invited', 'shared_turn', 'shared_mention', 'shared_suggested', 'share_signup', 'portfolio_taken_down', 'share_updated', 'share_ask', 'patient_low')`,
    ),
  ],
);

/**
 * One row per rewarded invite: written in the same batch that records the invitee's FIRST successful online charge (first export) and credits the wallets. `payment_request_id` is kept for old rows and is null now; `inviter_amount` is 0 when the inviter's monthly cap was reached.
 * The unique invitee makes "exactly once" a database rule. Amounts are piasters (credits x price per case at that moment).
 */
export const referralRewards = sqliteTable(
  'referral_rewards',
  {
    id: idColumn(),
    inviterId: text('inviter_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    inviteeId: text('invitee_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    paymentRequestId: text('payment_request_id').references(() => paymentRequests.id, { onDelete: 'set null' }),
    inviterAmount: integer('inviter_amount').notNull(),
    inviteeAmount: integer('invitee_amount').notNull(),
    /** Why the inviter got nothing from this invite: 'cap' (monthly limit reached) or 'blocked' (stopped from inviting); null = paid / nothing to pay. */
    inviterHold: text('inviter_hold'),
    /** What brought the new colleague in: 'invite' (an invite code; `inviter_id` = the inviter) or 'share' (a shared case; `inviter_id` = the sharer). */
    source: text('source').notNull().default('invite'),
    createdAt: nowColumn('created_at'),
  },
  (table) => [uniqueIndex('referral_rewards_invitee_unique').on(table.inviteeId), index('referral_rewards_inviter_idx').on(table.inviterId)],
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

/**
 * A staff role that the `users.role` CHECK cannot hold (today only `developer`). The account itself is stored as a `viewer` (the least a staff account can be);
 * this row says which staff role it really is, and it wins everywhere (services/staffRoles.ts). It goes with the account (cascade). Widening the `users` CHECK
 * instead would mean rebuilding the `users` table, which every other table points at: dropping it would take their rows with it.
 */
export const staffRoleMarks = sqliteTable(
  'staff_role_marks',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    createdAt: nowColumn('created_at'),
  },
  (table) => [check('staff_role_marks_role_check', sql`${table.role} IN ('developer')`)],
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

// ---------------------------------------------------------------------------
// Support chat (branch 9). Account-level text only: patient names and photos never belong here.
// ---------------------------------------------------------------------------

/** One conversation per dentist. */
export const supportThreads = sqliteTable(
  'support_threads',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('open'),
    /** Set when the dentist asked for a person; cleared when staff reply or resolve. */
    needsHuman: integer('needs_human', { mode: 'boolean' }).notNull().default(false),
    /** The last message from the dentist or staff (bot messages do not move this). */
    lastMessageAt: nowColumn('last_message_at'),
    lastUserMessageAt: tsOptional('last_user_message_at'),
    /** When staff last marked it resolved (null while open). Pictures are deleted 30 days after this. */
    resolvedAt: tsOptional('resolved_at'),
    /** Messages from the dentist that no staff member has opened yet. */
    unreadStaff: integer('unread_staff').notNull().default(0),
    /** Staff messages the dentist has not opened yet. */
    unreadUser: integer('unread_user').notNull().default(0),
    createdAt: nowColumn('created_at'),
  },
  (table) => [
    uniqueIndex('support_threads_user_unique').on(table.userId),
    index('support_threads_inbox_idx').on(table.status, table.lastMessageAt),
    check('support_threads_status_check', sql`${table.status} IN ('open', 'resolved')`),
    check('support_threads_unread_check', sql`${table.unreadStaff} >= 0 AND ${table.unreadUser} >= 0`),
  ],
);

export const supportMessages = sqliteTable(
  'support_messages',
  {
    /** Ever-growing number: the poll cursor ("give me everything after id N"). */
    id: integer('id').primaryKey({ autoIncrement: true }),
    threadId: text('thread_id')
      .notNull()
      .references(() => supportThreads.id, { onDelete: 'cascade' }),
    sender: text('sender').notNull(),
    authorId: text('author_id').references(() => users.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    kind: text('kind').notNull().default('text'),
    /** {options:[{id,label}]} for quick replies; {quick:id} on a dentist's tapped choice; {context:{path,appVersion,...}} on a message sent with a picture. */
    meta: jsonColumn('meta'),
    /** Which automatic message this is ('greeting', 'followup', 'qa:payment_status'...); on a dentist's tapped choice, the choice. */
    botKey: text('bot_key'),
    /** Makes a send idempotent: a retry with the same id is ignored. Bot messages derive theirs from the message they answer. */
    clientId: text('client_id'),
    createdAt: nowColumn('created_at'),
  },
  (table) => [
    index('support_messages_thread_idx').on(table.threadId, table.id),
    uniqueIndex('support_messages_client_unique').on(table.threadId, table.clientId),
    check('support_messages_sender_check', sql`${table.sender} IN ('user', 'staff', 'bot')`),
    check('support_messages_kind_check', sql`${table.kind} IN ('text', 'quick_replies')`),
    check('support_messages_body_check', sql`length(${table.body}) >= 1 AND length(${table.body}) <= 2000`),
  ],
);

/** One picture per message (a screenshot or a photo of the dentist's screen). The bytes live in file storage under `storageKey`. */
export const supportAttachments = sqliteTable(
  'support_attachments',
  {
    id: idColumn(),
    messageId: integer('message_id')
      .notNull()
      .references(() => supportMessages.id, { onDelete: 'cascade' }),
    threadId: text('thread_id')
      .notNull()
      .references(() => supportThreads.id, { onDelete: 'cascade' }),
    storageKey: text('storage_key').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    createdAt: nowColumn('created_at'),
  },
  (table) => [
    uniqueIndex('support_attachments_message_unique').on(table.messageId),
    index('support_attachments_thread_idx').on(table.threadId, table.createdAt),
    check('support_attachments_mime_check', sql`${table.mime} IN ('image/jpeg', 'image/png')`),
  ],
);

// ---------------------------------------------------------------------------
// Marketing (branch "marketing core"): segments, in-app campaigns, gifts. Account-level data only, never patient data.
// ---------------------------------------------------------------------------

/**
 * A saved group of dentists: a small rule over account/billing/usage facts (packages/shared/src/segments.ts).
 * The six built-in groups of the Insights page are rows with `builtin_id` set (seeded by the migration, read-only in the console);
 * their `rule` is only a placeholder, the real definition lives in `services/insightOpportunities.ts`.
 */
export const segments = sqliteTable(
  'segments',
  {
    id: idColumn(),
    name: text('name').notNull(),
    description: text('description'),
    rule: jsonColumn('rule').notNull(),
    builtinId: text('builtin_id'),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: nowColumn('created_at'),
    updatedAt: nowColumn('updated_at'),
    /** Soft delete: a segment that campaigns once used stays readable in their history. */
    deletedAt: tsOptional('deleted_at'),
  },
  (table) => [
    uniqueIndex('segments_builtin_unique').on(table.builtinId).where(sql`${table.builtinId} IS NOT NULL`),
    index('segments_deleted_idx').on(table.deletedAt),
    check('segments_name_check', sql`length(${table.name}) BETWEEN 1 AND 80`),
    check('segments_description_check', sql`${table.description} IS NULL OR length(${table.description}) <= 300`),
  ],
);

/**
 * One message campaign. `kind` already allows the later channels ('email', 'whatsapp', 'autopilot'); this branch writes
 * 'announcement' and 'gift' only. `content` = { display, titleEn, titleAr, bodyEn, bodyAr, cta?, dismissible } (campaigns.ts in shared).
 * `segment_id` null = everyone. Gifts are `gift_credits` cases at the price per case of the moment they are paid.
 */
export const campaigns = sqliteTable(
  'campaigns',
  {
    id: idColumn(),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    status: text('status').notNull().default('draft'),
    segmentId: text('segment_id').references(() => segments.id, { onDelete: 'restrict' }),
    content: jsonColumn('content').notNull(),
    giftCredits: integer('gift_credits').notNull().default(0),
    maxRecipients: integer('max_recipients'),
    startsAt: tsRequired('starts_at'),
    endsAt: tsOptional('ends_at'),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: nowColumn('created_at'),
    updatedAt: nowColumn('updated_at'),
  },
  (table) => [
    index('campaigns_status_starts_idx').on(table.status, table.startsAt),
    index('campaigns_segment_idx').on(table.segmentId),
    // One WhatsApp outreach list per segment (its "contacted" marks live in campaign_deliveries under this campaign).
    uniqueIndex('campaigns_whatsapp_segment_unique')
      .on(table.segmentId)
      .where(sql`${table.kind} = 'whatsapp'`),
    check('campaigns_kind_check', sql`${table.kind} IN (${sqlList(CAMPAIGN_KINDS)})`),
    check('campaigns_status_check', sql`${table.status} IN (${sqlList(CAMPAIGN_STATUSES)})`),
    check('campaigns_name_check', sql`length(${table.name}) BETWEEN 1 AND 80`),
    check('campaigns_gift_check', sql`(${table.kind} <> 'gift' OR ${table.giftCredits} > 0) AND (${table.kind} = 'gift' OR ${table.giftCredits} = 0)`),
    check('campaigns_max_recipients_check', sql`${table.maxRecipients} IS NULL OR ${table.maxRecipients} > 0`),
    check('campaigns_dates_check', sql`${table.endsAt} IS NULL OR ${table.endsAt} > ${table.startsAt}`),
  ],
);

/**
 * A dentist received a campaign. Written by the dentist's own sync (no scheduled job). UNIQUE (campaign, dentist) = a dentist
 * gets each campaign at most once, however many devices sync at the same moment. A gift campaign writes its wallet ledger row
 * (reason `campaign:<campaign id>`) in the same batch as this row.
 */
export const campaignDeliveries = sqliteTable(
  'campaign_deliveries',
  {
    id: idColumn(),
    campaignId: text('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deliveredAt: tsRequired('delivered_at'),
    /** First time each happened (the first timestamp wins). */
    seenAt: tsOptional('seen_at'),
    clickedAt: tsOptional('clicked_at'),
    dismissedAt: tsOptional('dismissed_at'),
    giftedAt: tsOptional('gifted_at'),
    /** Piasters paid into the wallet by this delivery (0 for a plain announcement). */
    giftAmount: integer('gift_amount').notNull().default(0),
    /**
     * 0 for a campaign (a dentist gets it once). An Autopilot rule delivers again after its cooldown: the row then carries the start of
     * its cooldown window (now rounded down to a multiple of the cooldown), so one dentist has at most one row per rule and window.
     */
    windowStart: integer('window_start').notNull().default(0),
    /** WhatsApp lists: when staff marked this dentist as contacted from the list, and who (the first mark stays). */
    contactedAt: tsOptional('contacted_at'),
    contactedBy: text('contacted_by').references(() => users.id, { onDelete: 'set null' }),
    /**
     * Email campaigns. The row is written FIRST (the claim: the unique index above makes "one email per dentist per campaign" true
     * even with two staff members pressing Send), the email is sent, then `sent_at` or `failed_at` + a short `error_code` is recorded.
     * `attempts` counts tries (the first claim is 1); `attempted_at` is the last try (the daily ceiling counts it); `claim_token`
     * names the request that took the row, so that request sends exactly its own rows.
     */
    sentAt: tsOptional('sent_at'),
    failedAt: tsOptional('failed_at'),
    errorCode: text('error_code'),
    attempts: integer('attempts').notNull().default(0),
    attemptedAt: tsOptional('attempted_at'),
    claimToken: text('claim_token'),
  },
  (table) => [
    uniqueIndex('campaign_deliveries_campaign_user_unique').on(table.campaignId, table.userId, table.windowStart),
    index('campaign_deliveries_user_idx').on(table.userId, table.campaignId),
    index('campaign_deliveries_attempted_idx').on(table.attemptedAt),
    check('campaign_deliveries_gift_amount_check', sql`${table.giftAmount} >= 0`),
  ],
);

/**
 * RESERVED for the Autopilot branch (nothing reads or writes it yet). One row = one standing rule such as "when a dentist uses
 * their last free case, show this message once". Shape:
 *   key           stable name of the rule, e.g. 'trial_used_up_unpaid' (unique)
 *   enabled       the owner's on/off switch
 *   segment_id    who it applies to: a segment row (custom or built-in; built-ins are rows with builtin_id) - null = everyone
 *   builtin_id    shortcut for a built-in Insights opportunity id (same meaning as segments.builtin_id)
 *   kind          'announcement' | 'gift'
 *   content       the campaign content JSON (same shape as campaigns.content)
 *   gift_credits  cases given with the message (0 for a plain announcement)
 *   cooldown_days days before the same dentist can get this rule's message again
 */
export const automationRules = sqliteTable(
  'automation_rules',
  {
    id: idColumn(),
    key: text('key').notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
    segmentId: text('segment_id').references(() => segments.id, { onDelete: 'set null' }),
    builtinId: text('builtin_id'),
    kind: text('kind').notNull().default('announcement'),
    content: jsonColumn('content').notNull(),
    giftCredits: integer('gift_credits').notNull().default(0),
    cooldownDays: integer('cooldown_days').notNull().default(30),
    /** A rule-based audience (the built-in templates that are not one of the Insights groups): a segment rule as JSON. */
    audienceRule: jsonColumn('audience_rule'),
    /** Most gifts this rule may pay in one UTC month (required when gift_credits > 0). */
    monthlyGiftCap: integer('monthly_gift_cap'),
    /** The hidden campaign row (kind 'autopilot') this rule delivers through: deliveries, events and gifts reuse the campaign machinery. */
    campaignId: text('campaign_id').references(() => campaigns.id, { onDelete: 'set null' }),
    createdAt: nowColumn('created_at'),
    updatedAt: nowColumn('updated_at'),
  },
  (table) => [
    uniqueIndex('automation_rules_key_unique').on(table.key),
    check('automation_rules_kind_check', sql`${table.kind} IN ('announcement', 'gift')`),
    check('automation_rules_gift_check', sql`${table.giftCredits} >= 0`),
    check('automation_rules_cooldown_check', sql`${table.cooldownDays} >= 0`),
  ],
);

/**
 * A share link for one case. The device builds the case's web page, encrypts it (AES-GCM) and uploads ONLY the ciphertext; the key lives in the
 * link's fragment and never reaches us. So this row knows nothing about the case: no case id, no name, no specialty, no text. It is the user,
 * a random share id, a random key of the stored bytes, a size, times and an open count. Alive = not revoked AND (unopened and younger than 7 days
 * OR first opened less than 24 hours ago); dead rows and their bytes are purged lazily.
 */
export const shareLinks = sqliteTable(
  'share_links',
  {
    /** 16 URL-safe random characters (12 random bytes, base64url). */
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Random key of the ciphertext in the file store. */
    storageKey: text('storage_key').notNull(),
    size: integer('size').notNull(),
    createdAt: tsRequired('created_at'),
    firstOpenedAt: tsOptional('first_opened_at'),
    revokedAt: tsOptional('revoked_at'),
    openCount: integer('open_count').notNull().default(0),
    lastOpenedAt: tsOptional('last_opened_at'),
    /** The case this link was made for: the case's anonymous sync id (a random UUID, lower-cased). Tells nothing about the patient; null for links made before 0035. */
    caseRef: text('case_ref'),
    /** The link key locked for the dentist's ACCOUNT (an RSA-OAEP box, base64url). The server stores it as it comes and can never open it. */
    keyBox: text('key_box'),
    /** What the dentist chose: 'highlights' or 'full'. */
    scope: text('scope'),
    /** 1 = the patient's name is left off the page. */
    hidePatient: integer('hide_patient'),
    /** When the owner last replaced the shared copy ("Update the shared copy"); null until the first update. The link, its id and its key stay. */
    updatedAt: tsOptional('updated_at'),
    /** How many times the copy was replaced (0 = the first copy). A follower's app compares it with what it last opened. */
    rev: integer('rev').notNull().default(0),
    /** When the stored bytes last got a fresh expiry (an open renews it at most once a day, so an alive link's bytes never expire under it); null = at creation. */
    renewedAt: tsOptional('renewed_at'),
    /** Pro: the readable name of the link's address (`/dr/<handle>/<slug>`), unique per dentist; null = the plain `/s/<id>` address. */
    slug: text('slug'),
    /** Pro: 1 = the link never ends by itself (the 7-days-after-the-last-open rule is off). */
    noExpiry: integer('no_expiry').notNull().default(0),
    /** The page key wrapped by a password-made key on the dentist's device (`v1.<rounds>.<salt>.<sealed key>`); the server cannot open it. Null = no password. */
    pwBox: text('pw_box'),
    /** The viewer's PDF: a second encrypted file (same key as the page). Null = no download. */
    pdfKey: text('pdf_key'),
    pdfSize: integer('pdf_size'),
    /**
     * CHAT LINK PREVIEW (migration 0056; the eighth stated exception in CLAUDE.md rule 7): what a chat app (WhatsApp, Telegram ...) may show when this shared case link is pasted into a chat. READABLE on purpose: the title
     * (specialty, case type, the dentist's name), a description, the ribbon text, the dentist's name, the language, the specialty of the ready-made card, and the key of the card picture in the file store (the device drew it:
     * the dentist's own teeth-only photo, only with the patient's tick, else a branded card with no photo). A patient FIRST name is in these words only when the dentist switched "Show the patient's name" on.
     * Null = the link has no record (the chat app then gets the generic card). All of it goes with the link, and the picture goes when the dentist unticks the photo.
     */
    previewTitle: text('preview_title'),
    previewDesc: text('preview_desc'),
    previewRibbon: text('preview_ribbon'),
    previewBy: text('preview_by'),
    previewLang: text('preview_lang'),
    previewCard: text('preview_card'),
    previewImageKey: text('preview_image_key'),
    previewAt: tsOptional('preview_at'),
  },
  (table) => [
    uniqueIndex('share_links_user_slug_unique').on(table.userId, table.slug).where(sql`${table.slug} is not null`),
    uniqueIndex('share_links_storage_key_unique').on(table.storageKey),
    index('share_links_user_created_idx').on(table.userId, table.createdAt),
    index('share_links_user_case_idx').on(table.userId, table.caseRef),
    check('share_links_size_check', sql`${table.size} > 0`),
  ],
);

/**
 * "Follow this case": a signed-in dentist follows somebody's shared case. The row holds ONLY who follows which link and when: no key, no title, no text. (The follower's
 * own device keeps the link key in its own storage; the server never has a usable key.) It goes away with the link row, with the follower's account, or when they unfollow.
 */
export const shareFollows = sqliteTable(
  'share_follows',
  {
    shareId: text('share_id')
      .notNull()
      .references(() => shareLinks.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: tsRequired('created_at'),
  },
  (table) => [primaryKey({ columns: [table.shareId, table.userId] }), index('share_follows_user_idx').on(table.userId, table.createdAt)],
);

/**
 * A patient page: ONE living, encrypted web page per patient. Like a share link, the device encrypts it (key only in the link's #fragment) and the
 * server keeps ciphertext only, so this table has no column that could hold anything about the patient or the case: the owner, a random page
 * id, a random key of the stored bytes, a size, times and an open count. The device replaces the bytes after each visit (the row keeps its id,
 * and `storage_key` moves to the new bytes). Alive = not revoked AND updated less than 90 days ago; opening the page never changes `updated_at`.
 */
export const patientPages = sqliteTable(
  'patient_pages',
  {
    /** 16 URL-safe random characters (12 random bytes, base64url). */
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Random key of the CURRENT ciphertext in the file store (an update writes new bytes under a new key and swaps it in). */
    storageKey: text('storage_key').notNull(),
    size: integer('size').notNull(),
    createdAt: tsRequired('created_at'),
    /** The last time the device uploaded new bytes; the 90 days count from here. */
    updatedAt: tsRequired('updated_at'),
    revokedAt: tsOptional('revoked_at'),
    openCount: integer('open_count').notNull().default(0),
    lastOpenedAt: tsOptional('last_opened_at'),
    /**
     * The case's anonymous sync id (a random UUID that tells nothing about the patient), lower-cased: it makes ONE patient = ONE link. A row that has it is kept when the
     * page stops or passes its 90 days (only its bytes go; the storage key then becomes `gone:<id>`), so the same link comes back. Null = a page that no case claims.
     */
    caseRef: text('case_ref'),
    /** The page key locked for the dentist's ACCOUNT (an RSA-OAEP box only a device holding the account lock can open): the server keeps it but can never read the key. */
    keyBox: text('key_box'),
    /** When the page's phones were last sent "News about your treatment" (migration 0049): at most one a week per page. */
    notifiedAt: tsOptional('notified_at'),
    /** The start of the page's current week of aftercare check-ins and how many went out in it (migration 0049): at most 3 a week, on top of the one weekly note. */
    aftercareFrom: tsOptional('aftercare_from'),
    aftercareN: integer('aftercare_n').notNull().default(0),
    /** When this page first used the patient engine (migration 0055): a page that has it counts toward the dentist's free engine cases for good. Null = never used it. */
    engineAt: tsOptional('engine_at'),
    /**
     * CHAT LINK PREVIEW (migration 0056; the eighth stated exception in CLAUDE.md rule 7): what a chat app (WhatsApp, Telegram ...) may show when this patient page is pasted into a chat. READABLE on purpose: the title
     * (specialty, case type, the dentist's name), a description, the ribbon text, the dentist's name, the language, the specialty of the ready-made card, and the key of the card picture in the file store (the device drew it:
     * the dentist's own teeth-only photo, only with the patient's tick, else a branded card with no photo). A patient FIRST name is in these words only when the dentist switched "Show the patient's name" on.
     * Null = the link has no record (the chat app then gets the generic card). All of it goes with the link, and the picture goes when the dentist unticks the photo.
     */
    previewTitle: text('preview_title'),
    previewDesc: text('preview_desc'),
    previewRibbon: text('preview_ribbon'),
    previewBy: text('preview_by'),
    previewLang: text('preview_lang'),
    previewCard: text('preview_card'),
    previewImageKey: text('preview_image_key'),
    previewAt: tsOptional('preview_at'),
  },
  (table) => [
    uniqueIndex('patient_pages_storage_key_unique').on(table.storageKey),
    index('patient_pages_user_updated_idx').on(table.userId, table.updatedAt),
    uniqueIndex('patient_pages_user_case_unique').on(table.userId, table.caseRef).where(sql`${table.caseRef} is not null`),
    check('patient_pages_size_check', sql`${table.size} > 0`),
  ],
);

/**
 * A patient's answer on their page (migration 0049): "Yes, I will come", "I have some pain", five stars. The patient's browser locks the answer with the dentist's ACCOUNT public key and posts only the
 * box, so `box` is CIPHERTEXT the server cannot open (it checks the shape only). Readable: the page id, the owner, times and ONE clear bit, `urgent` ("Please call me"), so the dentist's phone can be buzzed with
 * a different generic sentence. `handled_at` is a time the dentist's device set, nothing about the content. Rows go with the page (cascade), after 180 days, and beyond 200 per page (the oldest first).
 */
export const patientPageAnswers = sqliteTable(
  'patient_page_answers',
  {
    id: idColumn(),
    pageId: text('page_id')
      .notNull()
      .references(() => patientPages.id, { onDelete: 'cascade' }),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    box: text('box').notNull(),
    urgent: integer('urgent').notNull().default(0),
    createdAt: tsRequired('created_at'),
    handledAt: tsOptional('handled_at'),
  },
  (table) => [
    index('patient_page_answers_owner_idx').on(table.ownerUserId, table.createdAt),
    index('patient_page_answers_page_idx').on(table.pageId, table.createdAt),
    check('patient_page_answers_box_check', sql`length(${table.box}) BETWEEN 400 AND ${sql.raw(String(PATIENT_ANSWER_BOX_MAX))}`),
  ],
);

/**
 * A patient's phone that wants "News about your treatment" for ONE page (migration 0049): the phone's Web Push subscription (the same three values as `push_subscriptions`) and the language to word it in.
 * One phone may follow several pages, so the unique key is page + endpoint (never the endpoint alone). Removed with the page; a page keeps at most 5 phones (the one seen longest ago goes).
 * `failed_at` is the first time a send failed since the phone last checked in.
 */
export const patientPagePush = sqliteTable(
  'patient_page_push',
  {
    id: idColumn(),
    pageId: text('page_id')
      .notNull()
      .references(() => patientPages.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    lang: text('lang').notNull(),
    createdAt: tsRequired('created_at'),
    seenAt: tsRequired('seen_at'),
    failedAt: tsOptional('failed_at'),
  },
  (table) => [
    uniqueIndex('patient_page_push_page_endpoint_unique').on(table.pageId, table.endpoint),
    index('patient_page_push_page_idx').on(table.pageId),
    check('patient_page_push_lang_check', sql`${table.lang} IN ('en', 'ar')`),
  ],
);

/**
 * One anonymous visit to a patient's page (migration 0052): a browser (random `visitor` id it made itself, no IP, no account) opened the page. The row says how long it stayed, how far it scrolled
 * (null = the page cannot measure it), what kind of screen it was, the country and region Cloudflare itself reported for the first request, and WHICH CARDS were tapped (`taps`, one bit per card: the name
 * of a card, never what the patient typed). It holds nothing about the patient or the case. Rows go with the page (cascade, and when the page is stopped), after 180 days, and beyond 5000 per page they are not added.
 */
export const patientPageVisits = sqliteTable(
  'patient_page_visits',
  {
    id: idColumn(),
    pageId: text('page_id')
      .notNull()
      .references(() => patientPages.id, { onDelete: 'cascade' }),
    /** The random id the visitor's browser made (16-32 URL-safe characters). */
    visitor: text('visitor').notNull(),
    openedAt: tsRequired('opened_at'),
    lastSeenAt: tsRequired('last_seen_at'),
    seconds: integer('seconds').notNull().default(0),
    /** How far the page was scrolled (0..100); null when the page runs no script and so cannot say. */
    scrollPct: integer('scroll_pct'),
    device: text('device'),
    /** Cloudflare's own facts about the first request. NEVER an IP address. */
    country: text('country'),
    region: text('region'),
    /** Which cards were tapped: a bit per card (see PATIENT_TAP_BITS). */
    taps: integer('taps').notNull().default(0),
  },
  (table) => [
    uniqueIndex('patient_page_visits_page_visitor_unique').on(table.pageId, table.visitor),
    index('patient_page_visits_page_opened_idx').on(table.pageId, table.openedAt),
    check('patient_page_visits_scroll_check', sql`${table.scrollPct} IS NULL OR ${table.scrollPct} BETWEEN 0 AND 100`),
    check('patient_page_visits_seconds_check', sql`${table.seconds} >= 0`),
    check('patient_page_visits_device_check', sql`${table.device} IS NULL OR ${table.device} IN ('phone', 'tablet', 'pc')`),
    check('patient_page_visits_taps_check', sql`${table.taps} BETWEEN 0 AND 511`),
  ],
);

/**
 * One anonymous visit to a share link: a browser (random `visitor` id it made itself, no IP, no account) opened a link. The row says how long it
 * stayed, how far it scrolled, which button it tapped, and which account it went on to create. It holds NOTHING about the case (the server never
 * knows it) and nothing about the person. `owner_user_id` is the dentist who made the link (a dentist id, not case data), copied at the first visit
 * so the funnel survives the link being purged; `share_id` may outlive its share_links row. Rows older than 180 days are deleted lazily.
 */
export const shareVisits = sqliteTable(
  'share_visits',
  {
    id: idColumn(),
    shareId: text('share_id').notNull(),
    /** The random id the visitor's browser made (16-32 URL-safe characters). */
    visitor: text('visitor').notNull(),
    /** The dentist who made the link. Null when the dentist's account was deleted. */
    ownerUserId: text('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
    openedAt: tsRequired('opened_at'),
    lastSeenAt: tsRequired('last_seen_at'),
    seconds: integer('seconds').notNull().default(0),
    scrollPct: integer('scroll_pct').notNull().default(0),
    cta: text('cta'),
    /** The account this browser created afterwards (set at registration; kept only while the account exists). */
    signupUserId: text('signup_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** Link insights: what kind of screen the visitor had ('phone' | 'tablet' | 'pc'), from the browser's own report. Null = not told. */
    device: text('device'),
    /** Link insights: Cloudflare's own facts about the first request (country code, region, city). NEVER an IP address. */
    country: text('country'),
    region: text('region'),
    city: text('city'),
    /** 1 = this visitor asked the dentist a question / downloaded the PDF (they never replace the sign-up button in `cta`). */
    asked: integer('asked').notNull().default(0),
    downloaded: integer('downloaded').notNull().default(0),
  },
  (table) => [
    uniqueIndex('share_visits_share_visitor_unique').on(table.shareId, table.visitor),
    index('share_visits_opened_idx').on(table.openedAt),
    index('share_visits_signup_user_idx').on(table.signupUserId),
    index('share_visits_visitor_idx').on(table.visitor),
    index('share_visits_owner_idx').on(table.ownerUserId),
    check('share_visits_scroll_check', sql`${table.scrollPct} BETWEEN 0 AND 100`),
    check('share_visits_seconds_check', sql`${table.seconds} >= 0`),
    check('share_visits_cta_check', sql`${table.cta} IS NULL OR ${table.cta} IN (${sqlList(SHARE_CTAS)})`),
    check('share_visits_device_check', sql`${table.device} IS NULL OR ${table.device} IN ('phone', 'tablet', 'pc')`),
    check('share_visits_side_check', sql`${table.asked} IN (0, 1) AND ${table.downloaded} IN (0, 1)`),
  ],
);

/**
 * Link insights: how often each picture of a link was opened full screen. The label is the plain name of the picture's group ("Frontal smile") the page reports, never a patient's words; at most 40
 * labels per link. `share_id` may outlive its link row.
 */
export const shareZooms = sqliteTable(
  'share_zooms',
  {
    shareId: text('share_id').notNull(),
    label: text('label').notNull(),
    n: integer('n').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.shareId, table.label] }), check('share_zooms_n_check', sql`${table.n} >= 0`)],
);

/**
 * "One more link": a paid extra (1 credit, 30 days). While it is alive (`starts_at` <= now < `ends_at`) the dentist may hold one more live link than the plan says; the link made with it is bound
 * to it (`share_id`), and that link ends with the last extra bound to it. `id` is a UUID the device made (it is also the `case_uuid` of the charge in `quota_ledger`, kind 'share_extra'), so a retry never charges
 * twice. A renewal is another row for the same link, starting when the old one ends. Holds nothing about the case.
 */
export const shareExtras = sqliteTable(
  'share_extras',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The link riding on this extra; null until the dentist makes it (or after that link was purged). */
    shareId: text('share_id').references(() => shareLinks.id, { onDelete: 'set null' }),
    startsAt: tsRequired('starts_at'),
    endsAt: tsRequired('ends_at'),
    createdAt: tsRequired('created_at'),
  },
  (table) => [index('share_extras_user_idx').on(table.userId, table.endsAt), index('share_extras_share_idx').on(table.shareId), check('share_extras_span_check', sql`${table.endsAt} > ${table.startsAt}`)],
);

/**
 * A question a viewer asked the dentist about a shared case (Pro). The viewer's browser LOCKED it with the dentist's account public key before sending it (the text, the phone number and the
 * consent are inside), so this row holds ciphertext only: the server can read nothing. Forgotten after 90 days; at most 50 per link and 200 per dentist.
 */
export const shareAsks = sqliteTable(
  'share_asks',
  {
    id: idColumn(),
    shareId: text('share_id').notNull(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    box: text('box').notNull(),
    createdAt: tsRequired('created_at'),
  },
  (table) => [index('share_asks_owner_idx').on(table.ownerUserId, table.createdAt), index('share_asks_share_idx').on(table.shareId)],
);

// ---------------------------------------------------------------------------
// Team cases: a case shared end-to-end encrypted with colleagues (migration 0023). Design: packages/shared/src/teamCase.ts.
// EVERYTHING readable about a patient or a case is ciphertext made on a device (AES-GCM, a per-case key that exists only in the invite link's
// #fragment and on the devices of the lead and the members). The server never has the key. Ciphertext columns are base64url TEXT (not BLOB:
// the two database drivers return BLOBs differently); the bodies and photos live in the file store under the random keys held here.
// ---------------------------------------------------------------------------

/**
 * A team case: one lead, one living encrypted body, a journal of encrypted entries. Readable here: the lead's id, sizes, counts and times, and
 * `charge_ref` (the anonymous sync UUID of the lead's case that the export ledger already holds). CIPHERTEXT here: `teaser` (the invite preview).
 * The bytes of the body are NOT in this table: `body_key` points at them in the file store (null until the first publish; a publish writes new
 * bytes under a new key and swaps it in, and `body_rev` counts the publishes, which is also the ETag of the body).
 * Alive = `active_at` less than 180 days ago; any entry, publish or join moves `active_at`. Stopping a case DELETES the row (the keys of its bytes
 * are queued in `team_trash` first), so there is no `revoked_at`; everything below cascades with it.
 */
export const teamCases = sqliteTable(
  'team_cases',
  {
    /** 16 URL-safe random characters (`newShareId()`). */
    id: text('id').primaryKey(),
    leadId: text('lead_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The lead case's anonymous sync UUID (lower case): proof of the `team_case` charge, never a case title or id from the device. */
    chargeRef: text('charge_ref').notNull(),
    /** Random key of the CURRENT ciphertext body in the file store; null until the first publish. */
    bodyKey: text('body_key'),
    bodySize: integer('body_size').notNull().default(0),
    /** 0 until the first publish, then +1 per publish (the `ETag` and `If-Match` of the body). */
    bodyRev: integer('body_rev').notNull().default(0),
    /** CIPHERTEXT (base64url, at most 12,000 characters): what an invitee may preview before signing up. */
    teaser: text('teaser'),
    allowExport: integer('allow_export', { mode: 'boolean' }).notNull().default(true),
    entryCount: integer('entry_count').notNull().default(0),
    createdAt: tsRequired('created_at'),
    /** The 180 days count from here. */
    activeAt: tsRequired('active_at'),
    /** Any change at all (the pulse fingerprint reads it). */
    changedAt: tsRequired('changed_at'),
  },
  (table) => [
    uniqueIndex('team_cases_lead_charge_unique').on(table.leadId, table.chargeRef),
    uniqueIndex('team_cases_body_key_unique').on(table.bodyKey),
    index('team_cases_active_idx').on(table.activeAt),
  ],
);

/** A colleague on a team case (the lead is NOT a row here). `stage_grant` is CIPHERTEXT: the stage ids the member owns, written by the lead. Removal keeps the row with `removed_at` so the past stays attributable. */
export const teamMembers = sqliteTable(
  'team_members',
  {
    teamCaseId: text('team_case_id')
      .notNull()
      .references(() => teamCases.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    /** CIPHERTEXT (base64url, at most 2,000 characters). */
    stageGrant: text('stage_grant'),
    inviteId: text('invite_id'),
    joinedAt: tsRequired('joined_at'),
    removedAt: tsOptional('removed_at'),
  },
  (table) => [
    primaryKey({ columns: [table.teamCaseId, table.userId] }),
    index('team_members_user_idx').on(table.userId, table.removedAt),
    check('team_members_role_check', sql`${table.role} IN (${sqlList(TEAM_MEMBER_ROLES)})`),
  ],
);

/** An invite link. The link itself (with the case key in its #fragment) is made on the lead's device; here are only an id, a role, who may use it and when it dies. `stage_grant` is CIPHERTEXT. */
export const teamInvites = sqliteTable(
  'team_invites',
  {
    /** 16 URL-safe random characters. */
    id: text('id').primaryKey(),
    teamCaseId: text('team_case_id')
      .notNull()
      .references(() => teamCases.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    /** CIPHERTEXT (base64url, at most 2,000 characters). */
    stageGrant: text('stage_grant'),
    /** When set, only that account may accept (the lead picked a colleague from the dentist search). */
    forUserId: text('for_user_id').references(() => users.id, { onDelete: 'cascade' }),
    maxUses: integer('max_uses').notNull().default(1),
    uses: integer('uses').notNull().default(0),
    createdAt: tsRequired('created_at'),
    expiresAt: tsRequired('expires_at'),
    revokedAt: tsOptional('revoked_at'),
  },
  (table) => [
    index('team_invites_case_idx').on(table.teamCaseId),
    check('team_invites_role_check', sql`${table.role} IN (${sqlList(TEAM_MEMBER_ROLES)})`),
    check('team_invites_max_uses_check', sql`${table.maxUses} BETWEEN 1 AND 20`),
  ],
);

/** One stored photo of a team case: a random id, the random key of its CIPHERTEXT bytes in the file store, a size, who added it and when. Nothing readable. */
export const teamBlobs = sqliteTable(
  'team_blobs',
  {
    teamCaseId: text('team_case_id')
      .notNull()
      .references(() => teamCases.id, { onDelete: 'cascade' }),
    /** 16 URL-safe random characters made by the server. */
    id: text('id').notNull(),
    storageKey: text('storage_key').notNull(),
    size: integer('size').notNull(),
    addedBy: text('added_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: tsRequired('created_at'),
  },
  (table) => [
    primaryKey({ columns: [table.teamCaseId, table.id] }),
    uniqueIndex('team_blobs_storage_key_unique').on(table.storageKey),
    check('team_blobs_size_check', sql`${table.size} > 0`),
  ],
);

/**
 * One journal entry of a team case, append-only. `seq` is the order everybody reads in. READABLE: the author (the login token is the only truth about
 * who wrote it), the `kind` (one of six words) and the server's `created_at`. CIPHERTEXT: `data` (base64url, 40..12,000 characters), the entry itself.
 * `id` is the writer's own 12-character entry id; (team_case_id, id) is unique so a retry never writes an entry twice.
 */
export const teamEntries = sqliteTable(
  'team_entries',
  {
    seq: integer('seq').primaryKey({ autoIncrement: true }),
    teamCaseId: text('team_case_id')
      .notNull()
      .references(() => teamCases.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    authorId: text('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    /** CIPHERTEXT (base64url). */
    data: text('data').notNull(),
    createdAt: tsRequired('created_at'),
  },
  (table) => [
    uniqueIndex('team_entries_case_id_unique').on(table.teamCaseId, table.id),
    index('team_entries_case_seq_idx').on(table.teamCaseId, table.seq),
    check('team_entries_kind_check', sql`${table.kind} IN (${sqlList(TEAM_ENTRY_KINDS)})`),
  ],
);

/**
 * The "link for another app" of a team case (migration 0047): an editable link another company's system can show inside a frame. A case has at most ONE alive link (making a new one
 * stops the old at once). READABLE: the id, times, the number of wrong PINs. HASHES: `token_hash` (SHA-256 of the edit token) and `pin_hash` (HMAC with the server's pepper of the PIN's
 * proof, which the browser makes with PBKDF2): neither can be turned back into the token or the PIN, and the case key is never here. CIPHERTEXT: `link_box` (the link's secrets locked for
 * the dentist's account lock, so the dentist's devices can show the link again).
 */
export const teamLinks = sqliteTable(
  'team_links',
  {
    /** 16 URL-safe characters the dentist's device made. */
    id: text('id').primaryKey(),
    teamCaseId: text('team_case_id')
      .notNull()
      .references(() => teamCases.id, { onDelete: 'cascade' }),
    /** The lead at the time (entries written through the link are stored under this account). */
    leadId: text('lead_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    pinHash: text('pin_hash').notNull(),
    wrongPins: integer('wrong_pins').notNull().default(0),
    lockedAt: tsOptional('locked_at'),
    linkBox: text('link_box'),
    createdAt: tsRequired('created_at'),
    lastUsedAt: tsOptional('last_used_at'),
    revokedAt: tsOptional('revoked_at'),
  },
  (table) => [index('team_links_case_idx').on(table.teamCaseId, table.revokedAt)],
);

/**
 * One device of one dentist (migration 0025): the lock a case key is put in for that device. The device makes its own RSA-OAEP 2048 key pair and keeps
 * the private half for ever; only the PUBLIC half is here (`public_key`, SPKI in base64url, public by nature: it can only lock a key, never open one).
 * `device_id` is 12 URL-safe random characters the device made. At most 8 devices per account (the route enforces it); `seen_at` lets an old, unused
 * device be dropped.
 */
export const teamDevices = sqliteTable(
  'team_devices',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deviceId: text('device_id').notNull(),
    /** PUBLIC key (base64url, 380..420 characters). Not a secret. */
    publicKey: text('public_key').notNull(),
    createdAt: tsRequired('created_at'),
    seenAt: tsRequired('seen_at'),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.deviceId] }),
    index('team_devices_user_idx').on(table.userId, table.seenAt),
    check('team_devices_device_id_check', sql`length(${table.deviceId}) = 12`),
    check('team_devices_public_key_check', sql`length(${table.publicKey}) BETWEEN 380 AND 420`),
  ],
);

/**
 * The account lock of one dentist (migration 0026): ONE RSA-OAEP 2048 key pair per ACCOUNT, so the cases shared with them open on any device after sign-in.
 * `public_key` is the public half (not a secret; it is also the `team_devices` row of the reserved device id, so boxes for the account work like device boxes).
 * `wrapped_key` is the PRIVATE half locked on the device with a key derived from the dentist's password (PBKDF2-SHA256, `salt`, `iterations`, then AES-256-GCM):
 * CIPHERTEXT the server cannot open, because the password never reaches this code in a form that opens it and the derived key is never sent. One row per account.
 */
export const teamAccountKeys = sqliteTable(
  'team_account_keys',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** PUBLIC key (base64url, 380..420 characters). Not a secret. */
    publicKey: text('public_key').notNull(),
    /** CIPHERTEXT (base64url, 1500..2400 characters): the private key locked with the password. The server cannot open it. */
    wrappedKey: text('wrapped_key').notNull(),
    /** 16 random bytes, base64url without padding (22 characters). */
    salt: text('salt').notNull(),
    iterations: integer('iterations').notNull(),
    createdAt: tsRequired('created_at'),
    updatedAt: tsRequired('updated_at'),
  },
  (table) => [
    check('team_account_keys_public_key_check', sql`length(${table.publicKey}) BETWEEN 380 AND 420`),
    check('team_account_keys_wrapped_key_check', sql`length(${table.wrappedKey}) BETWEEN 1500 AND 2400`),
    check('team_account_keys_salt_check', sql`length(${table.salt}) = 22`),
  ],
);

/**
 * A "box": a team case's AES key locked (RSA-OAEP 2048) with ONE device's public key, so that device and no other can open it. `box` is CIPHERTEXT
 * the server cannot open (it has no private key, and the case key is never anywhere in the clear on our side): base64url, exactly 342 characters.
 * `by_user_id` says who locked it (a device that held the key); it is bookkeeping, not proof. A box lives and dies with its case and its person.
 */
export const teamKeyBoxes = sqliteTable(
  'team_key_boxes',
  {
    teamCaseId: text('team_case_id')
      .notNull()
      .references(() => teamCases.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deviceId: text('device_id').notNull(),
    /** CIPHERTEXT (base64url, exactly 342 characters): only the device it was locked for can open it. */
    box: text('box').notNull(),
    byUserId: text('by_user_id').notNull(),
    createdAt: tsRequired('created_at'),
  },
  (table) => [
    primaryKey({ columns: [table.teamCaseId, table.userId, table.deviceId] }),
    index('team_key_boxes_user_idx').on(table.userId, table.deviceId),
    check('team_key_boxes_box_check', sql`length(${table.box}) = 342`),
  ],
);

/**
 * A colleague SUGGESTED by a member for the lead to approve (migration 0027). Exactly one of `target_user_id` (a dentist found in the directory) and
 * `target_email` (lower-cased, a dentist with no account known to us) is set. Readable by design: who suggested whom and a status; nothing about the patient or
 * the case. At most one OPEN suggestion per (case, target user) and per (case, target e-mail); the per-case cap on open ones is checked in the route's guarded batch.
 * `approved` is written in the same batch that adds the member / sends the e-mail invite; `declined` by the lead.
 */
export const teamSuggestions = sqliteTable(
  'team_suggestions',
  {
    id: idColumn(),
    teamCaseId: text('team_case_id')
      .notNull()
      .references(() => teamCases.id, { onDelete: 'cascade' }),
    byUserId: text('by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    targetUserId: text('target_user_id').references(() => users.id, { onDelete: 'cascade' }),
    /** Lower-cased. */
    targetEmail: text('target_email'),
    status: text('status').notNull().default('open'),
    createdAt: tsRequired('created_at'),
    decidedAt: tsOptional('decided_at'),
  },
  (table) => [
    index('team_suggestions_case_status_idx').on(table.teamCaseId, table.status),
    uniqueIndex('team_suggestions_open_user_unique').on(table.teamCaseId, table.targetUserId).where(sql`${table.status} = 'open' AND ${table.targetUserId} IS NOT NULL`),
    uniqueIndex('team_suggestions_open_email_unique').on(table.teamCaseId, table.targetEmail).where(sql`${table.status} = 'open' AND ${table.targetEmail} IS NOT NULL`),
    check('team_suggestions_status_check', sql`${table.status} IN (${sqlList(TEAM_SUGGESTION_STATUSES)})`),
    check('team_suggestions_target_check', sql`(${table.targetUserId} IS NOT NULL) + (${table.targetEmail} IS NOT NULL) = 1`),
  ],
);

/**
 * An invitation sent by E-MAIL to a dentist (migration 0027): `email` is lower-cased. The e-mail holds NO case key and no patient data. `stage_grant` is
 * CIPHERTEXT (the same text a member row would carry). LIVE = not accepted, not revoked and not past `expires_at`; at most one live invitation per
 * (case, e-mail) (the unique index counts every row that is neither accepted nor revoked, an expired one is revoked or replaced by the route). When an account
 * with that verified e-mail exists, the invitation becomes a member row and `accepted_user_id` / `accepted_at` are set.
 */
export const teamEmailInvites = sqliteTable(
  'team_email_invites',
  {
    id: idColumn(),
    teamCaseId: text('team_case_id')
      .notNull()
      .references(() => teamCases.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: text('role').notNull(),
    /** CIPHERTEXT (base64url, at most 2,000 characters). */
    stageGrant: text('stage_grant'),
    byUserId: text('by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: tsRequired('created_at'),
    expiresAt: tsRequired('expires_at'),
    acceptedUserId: text('accepted_user_id').references(() => users.id, { onDelete: 'set null' }),
    acceptedAt: tsOptional('accepted_at'),
    revokedAt: tsOptional('revoked_at'),
  },
  (table) => [
    uniqueIndex('team_email_invites_live_unique').on(table.teamCaseId, table.email).where(sql`${table.acceptedAt} IS NULL AND ${table.revokedAt} IS NULL`),
    index('team_email_invites_email_idx').on(table.email),
    check('team_email_invites_role_check', sql`${table.role} IN (${sqlList(TEAM_MEMBER_ROLES)})`),
  ],
);

/**
 * The "one e-mail per case per day" guard (migration 0027): a row means "this dentist was already e-mailed about this case on this UTC day"; the insert-or-ignore
 * decides whether a new e-mail may go. `user_key` is a user id, or `email:<address>` (lower-cased) for a dentist with no account. NO foreign keys on purpose, so a
 * row never blocks the deletion of a case or an account; a cron prunes old days. Holds no word about the patient or the case.
 */
export const teamMailLog = sqliteTable(
  'team_mail_log',
  {
    userKey: text('user_key').notNull(),
    teamCaseId: text('team_case_id').notNull(),
    /** `YYYY-MM-DD`, UTC. */
    day: text('day').notNull(),
    createdAt: tsRequired('created_at'),
  },
  (table) => [primaryKey({ columns: [table.userKey, table.teamCaseId, table.day] })],
);

/**
 * File-store keys waiting to be deleted: a stopped, expired or deleted case queues the keys of its body and photos here IN THE SAME BATCH that
 * deletes its rows, and a drain removes the bytes later. It has NO foreign keys on purpose (these rows must survive the cascade) and holds no id
 * of a case or a person: only a random storage key and a time.
 */
export const teamTrash = sqliteTable('team_trash', {
  storageKey: text('storage_key').primaryKey(),
  queuedAt: tsRequired('queued_at'),
});

/**
 * One phone (or browser) of one dentist that allowed notifications (migration 0028): the Web Push SUBSCRIPTION the browser made. `endpoint` is the push
 * service's address for that device (unique: a device belongs to ONE account at a time, signing in as someone else on the same phone moves the row);
 * `p256dh` and `auth` are the two keys of the subscription that a push is encrypted with (public key and a shared secret of the push, not a login).
 * `lang` words the notification. `failed_at` is the first time a send failed since the device last checked in. A dentist keeps at most 10 devices.
 */
export const pushSubscriptions = sqliteTable(
  'push_subscriptions',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    lang: text('lang').notNull(),
    createdAt: tsRequired('created_at'),
    seenAt: tsRequired('seen_at'),
    failedAt: tsOptional('failed_at'),
  },
  (table) => [
    uniqueIndex('push_subscriptions_endpoint_unique').on(table.endpoint),
    index('push_subscriptions_user_idx').on(table.userId),
    check('push_subscriptions_lang_check', sql`${table.lang} IN ('en', 'ar')`),
  ],
);

/**
 * THE USAGE METER (migration 0032): what each dentist's requests cost us, per day and per FEATURE GROUP (live, library, shared_cases ...; see
 * `lib/featureOf.ts`). One row per (dentist, UTC day, feature), filled by the Worker (`services/meter.ts`) with plain counters: how many requests, how many
 * database and file-store operations, how many bytes. PRIVACY: it never holds a path, an id of a case or a page, a query or any content - only the
 * dentist (`user_id`; the literal '-' for a request nobody was signed in for), the day, the feature word and numbers. No foreign key on purpose: a
 * deleted dentist's past usage stays part of the totals, and '-' belongs to nobody. `feature = 'meter'` is the meter's own flush work (its cost).
 */
export const usageDaily = sqliteTable(
  'usage_daily',
  {
    userId: text('user_id').notNull(),
    /** `YYYY-MM-DD`, UTC. */
    day: text('day').notNull(),
    feature: text('feature').notNull(),
    requests: integer('requests').notNull().default(0),
    d1Reads: integer('d1_reads').notNull().default(0),
    d1Writes: integer('d1_writes').notNull().default(0),
    rowsRead: integer('rows_read').notNull().default(0),
    rowsWritten: integer('rows_written').notNull().default(0),
    kvReads: integer('kv_reads').notNull().default(0),
    kvWrites: integer('kv_writes').notNull().default(0),
    kvDeletes: integer('kv_deletes').notNull().default(0),
    kvBytes: integer('kv_bytes').notNull().default(0),
    bytesIn: integer('bytes_in').notNull().default(0),
    bytesOut: integer('bytes_out').notNull().default(0),
    /** Kept for later: the Worker cannot measure CPU time per request today, so it stays 0. */
    cpuMs: integer('cpu_ms').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.userId, table.day, table.feature] }), index('usage_daily_day_idx').on(table.day)],
);

/**
 * What one dentist HOLDS on our side on one day (migration 0032), written by the daily firing: bytes of encrypted team-case files, patient pages, share links, the clinic
 * logo and the synced library. Only sizes, never a key or a name. A dentist with nothing held has no row for that day (read: zero).
 */
export const usageStorage = sqliteTable(
  'usage_storage',
  {
    userId: text('user_id').notNull(),
    /** `YYYY-MM-DD`, UTC. */
    day: text('day').notNull(),
    teamBytes: integer('team_bytes').notNull().default(0),
    pagesBytes: integer('pages_bytes').notNull().default(0),
    shareBytes: integer('share_bytes').notNull().default(0),
    logoBytes: integer('logo_bytes').notNull().default(0),
    libraryBytes: integer('library_bytes').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.userId, table.day] }), index('usage_storage_day_idx').on(table.day)],
);

// ---------------------------------------------------------------------------
// Owner Console "Finance" (migration 0033): what the business spends, the rate used to show dollars, and the expense groups.
// Income is not stored here: it is read from the approved payment requests.
// ---------------------------------------------------------------------------

/** Expense groups: four ready-made ones (ids 'server', 'marketing', 'people', 'fees') plus the owner's own (UUID ids, at most 20). */
export const financeCategories = sqliteTable('finance_categories', {
  id: text('id').primaryKey(),
  nameEn: text('name_en').notNull(),
  nameAr: text('name_ar').notNull(),
  sort: integer('sort').notNull(),
});

/**
 * One thing the owner pays for. `amount` is in minor units of `currency` (piasters or cents). `starts_on` / `ends_on` are UTC dates (YYYY-MM-DD).
 * 'once' counts in the month of `starts_on`; 'monthly' counts every month from `starts_on` to `ends_on` (empty = still running); 'yearly' counts once a year in the month of `starts_on`.
 * `source = 'meter'` rows are written by the usage meter (one per month, USD) and are replaced by any expense the owner types for the same group and month.
 */
export const financeExpenses = sqliteTable(
  'finance_expenses',
  {
    id: idColumn(),
    title: text('title').notNull(),
    category: text('category')
      .notNull()
      .references(() => financeCategories.id),
    kind: text('kind').notNull(),
    amount: integer('amount').notNull(),
    currency: text('currency').notNull(),
    startsOn: text('starts_on').notNull(),
    endsOn: text('ends_on'),
    note: text('note'),
    source: text('source').notNull().default('owner'),
    /** The Marketing channel this money was spent on (migration 0044); null = none. */
    channel: text('channel'),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: nowColumn('created_at'),
    updatedAt: nowColumn('updated_at'),
  },
  (table) => [
    index('finance_expenses_starts_idx').on(table.startsOn),
    check('finance_expenses_channel_check', sql`${table.channel} IS NULL OR ${table.channel} IN ('share', 'file', 'invite', 'team', 'portfolio', 'direct')`),
    check('finance_expenses_kind_check', sql`${table.kind} IN ('once', 'monthly', 'yearly')`),
    check('finance_expenses_currency_check', sql`${table.currency} IN ('EGP', 'USD')`),
    check('finance_expenses_source_check', sql`${table.source} IN ('owner', 'meter')`),
    check('finance_expenses_amount_check', sql`${table.amount} > 0`),
  ],
);

/** The exchange rate the owner typed for a month (YYYY-MM): piasters for 1 US dollar. A month without a row uses the latest earlier one. */
export const financeRates = sqliteTable(
  'finance_rates',
  {
    month: text('month').primaryKey(),
    egpPerUsd: integer('egp_per_usd').notNull(),
    setBy: text('set_by').references(() => users.id, { onDelete: 'set null' }),
    setAt: nowColumn('set_at'),
  },
  (table) => [check('finance_rates_rate_check', sql`${table.egpPerUsd} > 0`)],
);

/**
 * FINANCE PROPOSALS (migration 0041): a price change the owner has not decided yet, or has decided and the app will make (or has made) on a day. NOTHING here changes a
 * price by itself: a proposal is only a record. A change starts when its day comes (the daily job, or the owner opening Finance after that day) and is then written through
 * the same settings / plan writers the Settings pages use. `before_json` / `after_json` are validated values of the `kind` ('price_per_case' = the wallet price in piasters,
 * 'plan' = one plan's prices and cases, 'trial_cases' = the free cases of a new dentist). `notice_*` are the words dentists read (an in-app announcement kept in `campaigns`,
 * `notice_campaign_id`) from the approval until the start; `notice_on` is the owner's switch. Every step has its own who / when; the audit log has a line for each.
 */
export const financeProposals = sqliteTable(
  'finance_proposals',
  {
    id: idColumn(),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('proposed'),
    /** 'rise' = worse for dentists (a higher price, fewer cases): needs 7 days of notice. 'cut' = better for them: may start at once. */
    direction: text('direction').notNull(),
    beforeJson: jsonColumn('before_json').notNull(),
    afterJson: jsonColumn('after_json').notNull(),
    /** The plain-words reason, { en, ar }. */
    reasonJson: jsonColumn('reason_json'),
    /** The estimate shown with it: { incomeMonthly, profitMonthly, note } (EGP piasters a month; null = cannot be known). */
    effectJson: jsonColumn('effect_json'),
    /** When the change starts (set when approved). */
    startsAt: tsOptional('starts_at'),
    noticeOn: integer('notice_on', { mode: 'boolean' }).notNull().default(false),
    /** { titleEn, titleAr, bodyEn, bodyAr } */
    noticeJson: jsonColumn('notice_json'),
    noticeCampaignId: text('notice_campaign_id').references(() => campaigns.id, { onDelete: 'set null' }),
    proposedBy: text('proposed_by').references(() => users.id, { onDelete: 'set null' }),
    proposedAt: tsRequired('proposed_at'),
    /** Approved or rejected. */
    decidedBy: text('decided_by').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: tsOptional('decided_at'),
    cancelledBy: text('cancelled_by').references(() => users.id, { onDelete: 'set null' }),
    cancelledAt: tsOptional('cancelled_at'),
    /** `applied_by` null with `applied_via` 'job' = the daily job; 'console' = the owner opened Finance after the start. */
    appliedBy: text('applied_by').references(() => users.id, { onDelete: 'set null' }),
    appliedAt: tsOptional('applied_at'),
    appliedVia: text('applied_via'),
    undoneBy: text('undone_by').references(() => users.id, { onDelete: 'set null' }),
    undoneAt: tsOptional('undone_at'),
    createdAt: nowColumn('created_at'),
    updatedAt: nowColumn('updated_at'),
  },
  (table) => [
    index('finance_proposals_status_starts_idx').on(table.status, table.startsAt),
    index('finance_proposals_proposed_idx').on(table.proposedAt),
    check('finance_proposals_kind_check', sql`${table.kind} IN ('price_per_case', 'plan', 'trial_cases')`),
    check('finance_proposals_status_check', sql`${table.status} IN ('proposed', 'scheduled', 'applied', 'cancelled', 'undone', 'rejected')`),
    check('finance_proposals_direction_check', sql`${table.direction} IN ('rise', 'cut')`),
    check('finance_proposals_via_check', sql`${table.appliedVia} IS NULL OR ${table.appliedVia} IN ('job', 'console')`),
  ],
);

/** A saved what-if of the Finance forecast, kept per owner (at most a handful). `inputs_json` = { pricePerCase, planPrice, newPayingPerMonth, extraMonthlyCosts }, each a number or null (= as today). */
export const financeScenarios = sqliteTable(
  'finance_scenarios',
  {
    id: idColumn(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    inputsJson: jsonColumn('inputs_json').notNull(),
    createdAt: nowColumn('created_at'),
    updatedAt: nowColumn('updated_at'),
  },
  (table) => [index('finance_scenarios_owner_idx').on(table.ownerId, table.createdAt), check('finance_scenarios_name_check', sql`length(${table.name}) BETWEEN 1 AND 40`)],
);

/** The owner's goals, one per kind: 'paying_dentists' (a number), 'keep_per_100' (1 to 100) or 'profit_month' (money a month in `currency`), optionally by a day. */
export const financeGoals = sqliteTable(
  'finance_goals',
  {
    id: idColumn(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    target: integer('target').notNull(),
    byDate: text('by_date'),
    currency: text('currency'),
    createdAt: nowColumn('created_at'),
    updatedAt: nowColumn('updated_at'),
  },
  (table) => [
    uniqueIndex('finance_goals_owner_kind_unique').on(table.ownerId, table.kind),
    check('finance_goals_kind_check', sql`${table.kind} IN ('paying_dentists', 'keep_per_100', 'profit_month')`),
    check('finance_goals_currency_check', sql`${table.currency} IS NULL OR ${table.currency} IN ('EGP', 'USD')`),
  ],
);

/**
 * PUBLIC PORTFOLIO (migration 0040): the one place where case highlights are kept READABLE on our server, because the dentist chose them and ticked the
 * patient's consent for each. A dentist has ONE page (`user_id` is the key); its address (`handle`) is unique; `whatsapp` is the clinic number and is kept only while the
 * WhatsApp button is on. Nothing here comes from the patient: the device builds every field from an allow-list. Deleting the dentist deletes the page, its cases and
 * (through `team_trash`, the file clean-up queue) its pictures.
 */
export const portfolioPages = sqliteTable(
  'portfolio_pages',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    handle: text('handle').notNull(),
    name: text('name').notNull(),
    clinic: text('clinic').notNull().default(''),
    city: text('city').notNull().default(''),
    specialty: text('specialty'),
    whatsappOn: integer('whatsapp_on').notNull().default(0),
    whatsapp: text('whatsapp'),
    published: integer('published').notNull().default(1),
    openCount: integer('open_count').notNull().default(0),
    lastOpenedAt: tsOptional('last_opened_at'),
    /** Set when the owner took the page down (Console): the dentist cannot publish it again until staff allow it (they re-publish after the notice). */
    takenDownAt: tsOptional('taken_down_at'),
    handleChangedAt: tsOptional('handle_changed_at'),
    createdAt: tsRequired('created_at'),
    updatedAt: tsRequired('updated_at'),
    /** "Show my patient rating" (migration 0053): 1 while the dentist's switch is on. Off by default. */
    ratingOn: integer('rating_on').notNull().default(0),
    /** The overall rating the dentist's device sent, in tenths (48 = 4.8), and the number of patients behind it. Both null while there is none (or the switch is off). */
    ratingAvg10: integer('rating_avg10'),
    ratingCount: integer('rating_count'),
  },
  (table) => [
    uniqueIndex('portfolio_pages_handle_unique').on(table.handle),
    check('portfolio_pages_flags_check', sql`${table.whatsappOn} IN (0, 1) AND ${table.published} IN (0, 1)`),
    check('portfolio_pages_whatsapp_check', sql`${table.whatsappOn} = 0 OR ${table.whatsapp} IS NOT NULL`),
  ],
);

/** An address that was left (changed away from): nobody else may take it until `until`; its old owner may take it back. */
export const portfolioHandleHolds = sqliteTable(
  'portfolio_handle_holds',
  {
    handle: text('handle').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    until: tsRequired('until'),
  },
  (table) => [index('portfolio_handle_holds_user_idx').on(table.userId)],
);

/** One case on a page. `case_ref` is the case's anonymous sync id (a random UUID that says nothing about the patient): it stops the same case being added twice. */
export const portfolioCases = sqliteTable(
  'portfolio_cases',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => portfolioPages.userId, { onDelete: 'cascade' }),
    caseRef: text('case_ref').notNull(),
    position: integer('position').notNull(),
    title: text('title').notNull(),
    specialty: text('specialty').notNull(),
    /** `YYYY-MM`. */
    month: text('month').notNull(),
    /** The validated highlights JSON: `{ plan: [{en?, ar?}], done: [{en?, ar?}] }`. */
    highlights: text('highlights').notNull(),
    /** When the dentist ticked "The patient agreed to show this case in public" (our clock, at the moment the case was added). */
    consentAt: tsRequired('consent_at'),
    createdAt: tsRequired('created_at'),
  },
  (table) => [
    uniqueIndex('portfolio_cases_user_ref_unique').on(table.userId, table.caseRef),
    index('portfolio_cases_user_position_idx').on(table.userId, table.position),
    check('portfolio_cases_text_check', sql`length(${table.title}) + length(${table.highlights}) <= 4600`),
  ],
);

/** A picture of a case (at most 4 per case, one before and one after): the bytes are in the file store under `storage_key`, readable, no expiry. */
export const portfolioPictures = sqliteTable(
  'portfolio_pictures',
  {
    storageKey: text('storage_key').primaryKey(),
    caseId: text('case_id')
      .notNull()
      .references(() => portfolioCases.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    role: text('role').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
  },
  (table) => [
    uniqueIndex('portfolio_pictures_case_position_unique').on(table.caseId, table.position),
    uniqueIndex('portfolio_pictures_case_role_unique').on(table.caseId, table.role).where(sql`${table.role} <> 'other'`),
    index('portfolio_pictures_user_idx').on(table.userId),
    check('portfolio_pictures_check', sql`${table.position} BETWEEN 0 AND 3 AND ${table.role} IN ('before', 'after', 'other') AND ${table.size} BETWEEN 1 AND 358400`),
  ],
);

/**
 * A COMMENT a patient allowed to be shown (migration 0053): the patient ticked "the doctor may show my words on their public page, without my name" on their page, and the dentist chose it. Readable (a stated part of the
 * portfolio exception); no name, no day (a month only). `source_id` is the random id of the stored answer it came from (it says nothing about the patient) so the dentist's devices can tell which comments are already chosen.
 * They go at once when the switch is turned off, the page is taken down or deleted, or the account is deleted.
 */
export const portfolioTestimonials = sqliteTable(
  'portfolio_testimonials',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => portfolioPages.userId, { onDelete: 'cascade' }),
    sourceId: text('source_id').notNull(),
    text: text('text').notNull(),
    /** `YYYY-MM`. */
    month: text('month').notNull(),
    position: integer('position').notNull(),
    createdAt: tsRequired('created_at'),
  },
  (table) => [
    uniqueIndex('portfolio_testimonials_user_source_unique').on(table.userId, table.sourceId),
    index('portfolio_testimonials_user_position_idx').on(table.userId, table.position),
    check('portfolio_testimonials_check', sql`length(${table.text}) BETWEEN 1 AND 280 AND ${table.position} BETWEEN 0 AND 5`),
  ],
);

/** "Report this page": a visitor's tap. No name, no free text; staff read them in the Console and dismiss them. */
export const portfolioReports = sqliteTable(
  'portfolio_reports',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    caseId: text('case_id'),
    reason: text('reason').notNull(),
    createdAt: tsRequired('created_at'),
    dismissedAt: tsOptional('dismissed_at'),
  },
  (table) => [index('portfolio_reports_user_idx').on(table.userId, table.createdAt), check('portfolio_reports_reason_check', sql`${table.reason} IN ('not_real', 'shows_a_person', 'misleading', 'other')`)],
);

/** The owner's ticks on the Marketing growth plan (migration 0044): one row per owner and task; a row exists only while the task is ticked. `task_id` is checked in code against the plan (packages/shared/src/marketing.ts). */
export const marketingTasks = sqliteTable(
  'marketing_tasks',
  {
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    taskId: text('task_id').notNull(),
    doneAt: tsRequired('done_at'),
  },
  (table) => [primaryKey({ columns: [table.ownerId, table.taskId] }), check('marketing_tasks_id_check', sql`length(${table.taskId}) BETWEEN 1 AND 40`)],
);

/** The owner's Marketing settings (migration 0044): the day the paid beta started (YYYY-MM-DD) and the weekly cases-exported target. One row per owner. */
export const marketingSettings = sqliteTable(
  'marketing_settings',
  {
    ownerId: text('owner_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    betaStart: text('beta_start'),
    weeklyExportTarget: integer('weekly_export_target'),
    updatedAt: tsRequired('updated_at'),
  },
  (table) => [check('marketing_settings_target_check', sql`${table.weeklyExportTarget} IS NULL OR ${table.weeklyExportTarget} > 0`)],
);

/**
 * "Issues": what the app reports about its own troubles (migration 0046). One row per report. A report holds numbers, kinds, the app's own scrubbed error text, device type,
 * build and the account id: never a patient field, a photo, a Google e-mail or an address with an id. The network columns are Cloudflare's own request facts added by the server
 * (country, region, internet provider, data center, protocol); NO IP address is stored. Kept 30 days (a dentist's own "Report a problem" 90); the daily job removes older rows.
 */
export const issueReports = sqliteTable(
  'issue_reports',
  {
    /** Made on the device, so a send repeated after a lost answer is stored once. */
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** A random id of the browser/device (the same one the usage events carry). It names no person. */
    deviceId: text('device_id').notNull(),
    kind: text('kind').notNull(),
    signature: text('signature').notNull(),
    build: text('build'),
    /** The time inside the build id (ms), so two builds can be ordered; null when the build is not a deployed one. */
    buildAt: integer('build_at'),
    formFactor: text('form_factor').notNull().default('unknown'),
    os: text('os'),
    browser: text('browser'),
    installed: integer('installed', { mode: 'boolean' }),
    deviceJson: text('device_json').notNull(),
    factsJson: text('facts_json').notNull(),
    /** What the dentist wrote in "Report a problem" (kind user_report only). */
    note: text('note'),
    country: text('country'),
    region: text('region'),
    asn: integer('asn'),
    asOrg: text('as_org'),
    colo: text('colo'),
    http: text('http'),
    netType: text('net_type'),
    /** When it happened on the device (ms). */
    occurredAt: tsRequired('occurred_at'),
    createdAt: tsRequired('created_at'),
  },
  (table) => [
    index('issue_reports_created_idx').on(table.createdAt),
    index('issue_reports_signature_idx').on(table.signature, table.createdAt),
    index('issue_reports_user_idx').on(table.userId, table.createdAt),
    index('issue_reports_device_idx').on(table.deviceId, table.createdAt),
    index('issue_reports_asn_idx').on(table.asn, table.createdAt),
    index('issue_reports_colo_idx').on(table.colo, table.createdAt),
    check('issue_reports_kind_check', sql`${table.kind} IN (${sqlList(ISSUE_KINDS)})`),
    check('issue_reports_form_check', sql`${table.formFactor} IN (${sqlList(ISSUE_FORM_FACTORS)})`),
  ],
);

/** The groups the Console lists: one row per signature, with the owner's status and note. The counts are over the reports still kept. */
export const issues = sqliteTable(
  'issues',
  {
    signature: text('signature').primaryKey(),
    kind: text('kind').notNull(),
    firstSeen: tsRequired('first_seen'),
    lastSeen: tsRequired('last_seen'),
    /** new / watching / fixed. A fixed group that returns on a NEWER build becomes new again by itself (`reopened_at`). */
    status: text('status').notNull().default('new'),
    fixedBuild: text('fixed_build'),
    fixedBuildAt: integer('fixed_build_at'),
    ownerNote: text('owner_note'),
    countReports: integer('count_reports').notNull().default(0),
    countUsers: integer('count_users').notNull().default(0),
    countDevices: integer('count_devices').notNull().default(0),
    lastBuild: text('last_build'),
    lastBuildAt: integer('last_build_at'),
    /** The newest report of the group (shown as the example in the Console). */
    sampleReportId: text('sample_report_id'),
    reopenedAt: tsOptional('reopened_at'),
    updatedAt: tsRequired('updated_at'),
  },
  (table) => [
    index('issues_last_seen_idx').on(table.lastSeen),
    index('issues_status_idx').on(table.status, table.lastSeen),
    check('issues_status_check', sql`${table.status} IN (${sqlList(ISSUE_STATUSES)})`),
    check('issues_kind_check', sql`${table.kind} IN (${sqlList(ISSUE_KINDS)})`),
  ],
);

/**
 * The daily tally of requests per device and kind (migration 0046): how many requests the sync made, how many failed or were slow, a response-time histogram and the failures by
 * status / reason. It is what makes a rate possible (a report only exists when something went wrong). The numbers of a day are ABSOLUTE and replace the older ones, so a repeated
 * send changes nothing. The network columns are those of the request that delivered the tally.
 */
export const issueRequestStats = sqliteTable(
  'issue_request_stats',
  {
    deviceId: text('device_id').notNull(),
    day: text('day').notNull(),
    kind: text('kind').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    n: integer('n').notNull(),
    failed: integer('failed').notNull(),
    slow: integer('slow').notNull(),
    hist: text('hist').notNull(),
    codes: text('codes').notNull(),
    build: text('build'),
    buildAt: integer('build_at'),
    formFactor: text('form_factor').notNull().default('unknown'),
    os: text('os'),
    browser: text('browser'),
    country: text('country'),
    region: text('region'),
    asn: integer('asn'),
    asOrg: text('as_org'),
    colo: text('colo'),
    http: text('http'),
    netType: text('net_type'),
    updatedAt: tsRequired('updated_at'),
  },
  (table) => [
    primaryKey({ columns: [table.deviceId, table.day, table.kind] }),
    index('issue_request_stats_day_idx').on(table.day),
    index('issue_request_stats_user_idx').on(table.userId, table.day),
    index('issue_request_stats_asn_idx').on(table.asn, table.day),
    index('issue_request_stats_colo_idx').on(table.colo, table.day),
    index('issue_request_stats_country_idx').on(table.country, table.region, table.day),
    check('issue_request_stats_kind_check', sql`${table.kind} IN (${sqlList(ISSUE_REQUEST_KINDS)})`),
  ],
);

/**
 * What the dentists' sorting taught the SHARED PHOTO SORTER (migration 0051): a numeric fingerprint of a photo (64 whole numbers in base 64 text: made on the device by a small model, it cannot be
 * turned back into a picture), the photo's kind, the specialty id and whether the sorter was right or corrected. NEVER the photo, a file name, a case id, a patient's word or any other text.
 * One row per fingerprint per account (a later correction of the same picture replaces the earlier). Kept 365 days; removed at once with the account (cascade). The daily job builds the shared
 * model (a few prototype fingerprints per kind) from it. See packages/shared/src/sorter.ts and docs/privacy-photo-sorter-paragraph.md.
 */
export const sorterExamples = sqliteTable(
  'sorter_examples',
  {
    id: idColumn(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    specialty: text('specialty').notNull(),
    vec: text('vec').notNull(),
    source: text('source').notNull(),
    /** The photo's extra numbers as a JSON array (see packages/shared/src/sorterBrain.ts); null for older examples. */
    extra: text('extra'),
    createdAt: tsRequired('created_at'),
  },
  (table) => [
    uniqueIndex('sorter_examples_user_vec_unique').on(table.userId, table.vec),
    index('sorter_examples_kind_idx').on(table.kind, table.createdAt),
    index('sorter_examples_created_idx').on(table.createdAt),
    check('sorter_examples_kind_check', sql`${table.kind} IN (${sqlList(SORTER_KINDS)})`),
    check('sorter_examples_source_check', sql`${table.source} IN (${sqlList(SORTER_SOURCES)})`),
  ],
);

export const maintenanceJobs = sqliteTable('maintenance_jobs', {
  id: text('id').primaryKey(),
  kind: text('kind').notNull(),
  dedupeKey: text('dedupe_key').notNull().unique(),
  status: text('status').notNull().default('queued'),
  cursor: text('cursor'),
  attempts: integer('attempts').notNull().default(0),
  result: text('result'),
  error: text('error'),
  scheduledAt: integer('scheduled_at').notNull(),
  startedAt: integer('started_at'),
  finishedAt: integer('finished_at'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
}, (t) => [index('maintenance_jobs_kind_status_idx').on(t.kind, t.status)]);
