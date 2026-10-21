import { z } from 'zod';
import { isEmail, normalizePhone } from './phone.js';
import { BILLING_CYCLES, planFeaturesSchema, YEARLY_BONUS_MAX } from './billing.js';
import type { AdminPaymentRequestDto, BillingCycle, LocalizedText, PlanFeatures, QuotaPeriod, SubscriptionDto } from './billing.js';
import type { ProfileFields } from './profile.js';
import type { AdminOverviewWallet, AdminUserWalletSummary } from './wallet.js';
import type { AdminReferralInfo, AdminReferralKpi } from './referral.js';

/**
 * Owner Console: roles, permissions and the shapes of the /v1/admin endpoints.
 * Privacy rule: nothing here ever carries patient data - only dentists' accounts and anonymous usage.
 */

// ---------------------------------------------------------------- roles

export const STAFF_ROLES = ['owner', 'manager', 'payments', 'support', 'content', 'marketing', 'developer', 'viewer'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export const ROLES = ['user', ...STAFF_ROLES] as const;
export type Role = (typeof ROLES)[number];

/**
 * Roles the `users.role` column (and its CHECK) can hold. `developer` is NOT one of them: a developer is stored as a `viewer` account with a mark in
 * `staff_role_marks` (rebuilding the `users` table to widen its CHECK would have to drop the table every other table points at). The mark wins: see
 * `services/staffRoles.ts`. Everything that needs the real role reads it through that service, never from `users.role` alone.
 */
export const BASE_ROLES = ROLES.filter((r) => r !== 'developer');
/** Staff roles that are kept as a mark on top of a `viewer` account. */
export const MARKED_ROLES = ['developer'] as const;
export type MarkedRole = (typeof MARKED_ROLES)[number];
/** The role stored in `users.role` for a staff role (a marked role sits on a viewer account). */
export const baseRoleOf = (role: StaffRole | 'user'): Exclude<Role, MarkedRole> => (role === 'developer' ? 'viewer' : role);

/** Anyone who is not a plain dentist account is staff. */
export function isStaffRole(role: string): role is StaffRole {
  return role !== 'user' && (STAFF_ROLES as readonly string[]).includes(role);
}
/** `role !== 'user'` (the rule used everywhere). */
export const isStaff = (role: string): boolean => role !== 'user';

// ---------------------------------------------------------------- permissions

export const PERMISSIONS = [
  'overview.view',
  'users.view',
  'users.edit',
  'users.grant_plan',
  'users.delete',
  'requests.view',
  'requests.decide',
  'subscriptions.view',
  'subscriptions.edit',
  'plans.edit',
  'settings.view',
  'settings.edit',
  'team.manage',
  'audit.view',
  'content.edit',
  'insights.view',
  'messaging.send',
  'support.reply',
  // Added with the Developer role. Everybody who could see dentists before keeps both of these (see DEFAULT_ROLE_PERMISSIONS and migration 0054).
  'users.contact',
  'users.billing',
  'usage.view',
  'issues.view',
  'issues.manage',
  'settings.features',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Permissions that only the owner role can ever hold (the roles editor refuses to give them to anyone else). */
export const OWNER_ONLY_PERMISSIONS: readonly Permission[] = ['team.manage', 'users.delete'];

/** The manager has everything except the owner-only ones and the hosting figures (Usage & hosting stays with the owner and the developer). */
const MANAGER_EXCLUDED: readonly Permission[] = [...OWNER_ONLY_PERMISSIONS, 'usage.view'];

const viewPermissions = PERMISSIONS.filter((p) => p.endsWith('.view'));

/** What each role may do out of the box. The owner can override every role except `owner` (which always has everything). */
export const DEFAULT_ROLE_PERMISSIONS: Record<StaffRole, readonly Permission[]> = {
  owner: PERMISSIONS,
  manager: PERMISSIONS.filter((p) => !MANAGER_EXCLUDED.includes(p)),
  payments: ['overview.view', 'requests.view', 'requests.decide', 'subscriptions.view', 'users.view', 'users.contact', 'users.billing', 'users.grant_plan'],
  support: ['overview.view', 'users.view', 'users.contact', 'users.billing', 'users.edit', 'requests.view', 'support.reply'],
  content: ['content.edit', 'overview.view'],
  marketing: ['insights.view', 'messaging.send', 'users.view', 'users.contact', 'users.billing', 'overview.view'],
  /**
   * Developer: the people who fix problems. Support inbox (read and reply), Usage & hosting (view only; the price list is edited by the owner), Issues (view and
   * mark status / fixed build / note), the audit log, the feature switches in Settings (view only) and a TECHNICAL view of a dentist: name, devices, app build,
   * problem reports, sync details. No phone numbers or e-mail addresses (`users.contact`), no plans, payments or wallet (`users.billing`), no money pages, no
   * grants, no deleting, no team, no messaging.
   */
  developer: ['users.view', 'support.reply', 'usage.view', 'issues.view', 'issues.manage', 'audit.view', 'settings.features'],
  // The viewer looks at what it could look at before: Usage & hosting and Issues stay with the owner, the manager (Issues) and the developer; the owner can tick them for a viewer in the roles editor.
  viewer: [...viewPermissions.filter((p) => p !== 'usage.view' && p !== 'issues.view'), 'users.contact', 'users.billing', 'settings.features'],
};

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}

export function hasPermission(permissions: readonly string[], permission: Permission): boolean {
  return permissions.includes(permission);
}

// ---------------------------------------------------------------- request validation

const reason = z.string('reason_invalid').trim().min(1, 'reason_invalid').max(500, 'reason_invalid');
const planCode = z
  .string('code_invalid')
  .trim()
  .min(1, 'code_invalid')
  .max(40, 'code_invalid')
  .regex(/^[a-z0-9][a-z0-9_-]*$/, 'code_invalid');
const days = z.number('days_invalid').int('days_invalid').min(1, 'days_invalid').max(3650, 'days_invalid');

export const noteSchema = z.strictObject({ text: z.string('text_invalid').trim().min(1, 'text_invalid').max(2000, 'text_invalid') });
export const suspendSchema = z.strictObject({ reason });
/** Staff corrects a dentist's e-mail (a typo at sign-up). */
export const correctEmailSchema = z.strictObject({
  email: z
    .string('email_invalid')
    .trim()
    .toLowerCase()
    .pipe(z.string().refine((value) => isEmail(value), { message: 'email_invalid' })),
});
export const trialLimitSchema = z.strictObject({
  limit: z.number('limit_invalid').int('limit_invalid').min(1, 'limit_invalid').max(1000, 'limit_invalid').nullable(),
});
/** Stop (or allow again) one dentist from inviting colleagues. */
export const referralBlockSchema = z.strictObject({ blocked: z.boolean('flag_invalid') });
/** Never list this dentist on a WhatsApp outreach list (they asked not to be contacted there), or allow it again. */
export const whatsappBlockSchema = z.strictObject({ blocked: z.boolean('flag_invalid') });
export const bonusSchema = z.strictObject({
  cases: z.number('cases_invalid').int('cases_invalid').min(1, 'cases_invalid').max(1000, 'cases_invalid'),
  reason,
});
export const grantPlanSchema = z.strictObject({
  planCode,
  billing: z.enum(BILLING_CYCLES, 'billing_invalid'),
  days,
  reason,
  queue: z.boolean('queue_invalid').optional(),
});
export const extendSchema = z.strictObject({ days, reason: reason.optional() });
export const deleteUserSchema = z.strictObject({ confirmEmail: z.string('confirm_invalid').trim().min(1, 'confirm_invalid') });
export const bulkApproveSchema = z.strictObject({
  ids: z.array(z.uuid('id_invalid')).min(1, 'ids_invalid').max(50, 'ids_invalid'),
});
export const cancelSubscriptionSchema = z.strictObject({ reason });

// plans & packs
const nameField = z.string('name_invalid').trim().min(1, 'name_invalid').max(80, 'name_invalid');
const descField = z.string('description_invalid').trim().max(500, 'description_invalid');
const piasters = z.number('price_invalid').int('price_invalid').min(0, 'price_invalid').max(100_000_000, 'price_invalid');

/** The optional yearly price: null = the plan has no yearly option. */
const optionalYearly = z.number('price_invalid').int('price_invalid').min(1, 'price_invalid').max(100_000_000, 'price_invalid').nullable();

/** Extra cases a yearly subscription adds to its pool (0 = none). Same "whole number of cases" message as the monthly cases. */
const yearlyBonus = z.number('cases_invalid').int('cases_invalid').min(0, 'cases_invalid').max(YEARLY_BONUS_MAX, 'cases_invalid');

export const planCreateSchema = z.strictObject({
  code: planCode,
  nameEn: nameField,
  nameAr: nameField,
  descEn: descField.default(''),
  descAr: descField.default(''),
  priceMonthly: piasters,
  priceYearly: optionalYearly.default(null),
  /** null = unlimited. */
  casesPerMonth: z.number('cases_invalid').int('cases_invalid').min(1, 'cases_invalid').max(100_000, 'cases_invalid').nullable(),
  /** Optional: a missing value is 0 (the server fills it in). */
  yearlyBonusCases: yearlyBonus.optional(),
  features: planFeaturesSchema,
  badge: z.enum(['popular'], 'badge_invalid').nullable().default(null),
});
export type PlanCreateInput = z.infer<typeof planCreateSchema>;
/** `code` is immutable: sending it is rejected as an unknown key. */
export const planPatchSchema = z
  .strictObject({
    nameEn: nameField,
    nameAr: nameField,
    descEn: descField,
    descAr: descField,
    priceMonthly: piasters,
    priceYearly: optionalYearly,
    casesPerMonth: z.number('cases_invalid').int('cases_invalid').min(1, 'cases_invalid').max(100_000, 'cases_invalid').nullable(),
    yearlyBonusCases: yearlyBonus,
    features: planFeaturesSchema,
    badge: z.enum(['popular'], 'badge_invalid').nullable(),
  })
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'no_fields' });
export type PlanPatchInput = z.infer<typeof planPatchSchema>;

export const packCreateSchema = z.strictObject({
  code: planCode,
  nameEn: nameField,
  nameAr: nameField,
  cases: z.number('cases_invalid').int('cases_invalid').min(1, 'cases_invalid').max(100_000, 'cases_invalid'),
  price: piasters,
});
export type PackCreateInput = z.infer<typeof packCreateSchema>;
export const packPatchSchema = z
  .strictObject({
    nameEn: nameField,
    nameAr: nameField,
    cases: z.number('cases_invalid').int('cases_invalid').min(1, 'cases_invalid').max(100_000, 'cases_invalid'),
    price: piasters,
  })
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'no_fields' });
export type PackPatchInput = z.infer<typeof packPatchSchema>;

export const orderSchema = z.strictObject({
  codes: z.array(planCode).min(1, 'codes_invalid').max(200, 'codes_invalid'),
});

// team
const staffRole = z.enum(STAFF_ROLES, 'role_invalid');
export const inviteSchema = z.strictObject({
  email: z
    .string('email_invalid')
    .trim()
    .toLowerCase()
    .pipe(z.string().refine((v) => isEmail(v), { message: 'email_invalid' })),
  role: staffRole,
  name: z.string('name_invalid').trim().min(2, 'name_invalid').max(80, 'name_invalid'),
});
export const roleChangeSchema = z.strictObject({ role: staffRole });
/** Give an existing dentist account a console role at once (no invitation). */
export const promoteSchema = z.strictObject({ userId: z.uuid('id_invalid'), role: staffRole });
export type PromoteInput = z.infer<typeof promoteSchema>;
export const rolesPutSchema = z.strictObject({
  roles: z
    .strictObject({
      manager: z.array(z.enum(PERMISSIONS, 'permission_invalid')),
      payments: z.array(z.enum(PERMISSIONS, 'permission_invalid')),
      support: z.array(z.enum(PERMISSIONS, 'permission_invalid')),
      content: z.array(z.enum(PERMISSIONS, 'permission_invalid')),
      marketing: z.array(z.enum(PERMISSIONS, 'permission_invalid')),
      developer: z.array(z.enum(PERMISSIONS, 'permission_invalid')),
      viewer: z.array(z.enum(PERMISSIONS, 'permission_invalid')),
    })
    .partial()
    .refine((v) => Object.keys(v).length > 0, { message: 'roles_invalid' }),
});
export type RolesPutInput = z.infer<typeof rolesPutSchema>;

export const acceptInviteSchema = z.strictObject({
  token: z.string('token_invalid').min(1, 'token_invalid'),
  name: z.string('name_invalid').trim().min(2, 'name_invalid').max(80, 'name_invalid'),
  phone: z.string('phone_invalid').transform((value, ctx) => {
    const normalized = normalizePhone(value);
    if (!normalized) {
      ctx.addIssue({ code: 'custom', message: 'phone_invalid' });
      return z.NEVER;
    }
    return normalized;
  }),
  password: z.string('password_invalid').min(8, 'password_too_short').max(128, 'password_too_long'),
});
export type AcceptInviteInput = z.infer<typeof acceptInviteSchema>;

// two-step login
const totpCode = z.string('code_invalid').trim().regex(/^\d{6}$/, 'code_invalid');
export const mfaEnableSchema = z.strictObject({ code: totpCode });
export const mfaLoginSchema = z
  .strictObject({
    mfaToken: z.string('token_invalid').min(1, 'token_invalid'),
    code: totpCode.optional(),
    recoveryCode: z.string('code_invalid').trim().min(8, 'code_invalid').max(40, 'code_invalid').optional(),
  })
  .refine((v) => (v.code === undefined) !== (v.recoveryCode === undefined), { message: 'code_required' });
export type MfaLoginInput = z.infer<typeof mfaLoginSchema>;

// ---------------------------------------------------------------- DTOs

export interface AdminMeResponse {
  user: { id: string; name: string; email: string; phone: string; role: StaffRole };
  role: StaffRole;
  permissions: Permission[];
  mfa: { enabled: boolean };
}

export interface MfaSetupResponse {
  /** Base32 secret (for typing into an authenticator app by hand). */
  secret: string;
  /** otpauth:// URL; the web app renders it as a QR code. */
  otpauthUrl: string;
}
export interface MfaEnableResponse {
  /** Shown ONCE. Each code works one time. */
  recoveryCodes: string[];
}
/** Login answer when the account has two-step login switched on: no session exists yet. */
export interface MfaRequiredResponse {
  mfaRequired: true;
  /** Valid 5 minutes; send it to POST /v1/auth/mfa together with the 6-digit code (or a recovery code). */
  mfaToken: string;
}

export interface RolesResponse {
  roles: Record<StaffRole, Permission[]>;
  defaults: Record<StaffRole, Permission[]>;
  permissions: Permission[];
}

export interface StaffMemberDto {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: StaffRole;
  status: 'active' | 'suspended';
  mfaEnabled: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}
export interface StaffInviteDto {
  id: string;
  email: string;
  name: string;
  role: StaffRole;
  expiresAt: string;
  expired: boolean;
  invitedBy: { id: string; name: string } | null;
  createdAt: string;
}
export interface TeamResponse {
  members: StaffMemberDto[];
  invites: StaffInviteDto[];
}

export interface SignupSourceCounts {
  share: number;
  file: number;
}

export interface AdminOverviewResponse {
  users: { total: number; new7: number; new30: number; active7: number; active30: number; paying: number };
  /** Piasters, approved payment requests grouped by the month they were approved (UTC). */
  revenue: { thisMonth: number; lastMonth: number };
  conversion: {
    registered30: number;
    converted30: number;
    trialToPaid30d: number | null;
    /** Dentists (role user) who registered in the last 30 days, by where they first met us ('share' = a shared case link, 'file' = an exported file). */
    sources30: SignupSourceCounts;
    /** The same, all time. */
    sourcesTotal: SignupSourceCounts;
  };
  pending: { requests: number };
  expiring7: { count: number };
  sync: { events24h: number };
  /** Last 30 days (UTC), oldest first, one entry per day. */
  trend: { date: string; signups: number; exports: number }[];
  wallet: AdminOverviewWallet;
  /** Invite a colleague: rewards and sign-ups with a code this month (UTC). */
  referrals: AdminReferralKpi;
}

export interface AuditRowDto {
  id: string;
  actor: { id: string; name: string; email: string } | null;
  action: string;
  targetType: string;
  targetId: string;
  before: unknown;
  after: unknown;
  data: unknown;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
}
export interface AuditListResponse {
  items: AuditRowDto[];
  nextCursor: string | null;
}

export type UserPlanFilter = 'trial' | 'none' | (string & {});

export interface AdminUserRowDto {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: Role;
  status: 'active' | 'suspended';
  /** Plan code, or 'trial' when the dentist has no subscription. */
  planCode: string;
  billing: BillingCycle | null;
  subEndsAt: string | null;
  casesUsedThisPeriod: number;
  /** All cases ever counted (trial + plan + bonus). */
  casesTotal: number;
  trialUsed: number;
  trialLimit: number;
  lastActiveAt: string | null;
  createdAt: string;
  governorate: string | null;
  mainSpecialty: string | null;
}
export interface AdminUsersResponse {
  items: AdminUserRowDto[];
  total: number;
  nextCursor: string | null;
}

export interface AdminUserProfileDto extends ProfileFields {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: Role;
  status: 'active' | 'suspended';
  suspendedReason: string | null;
  emailVerified: boolean;
  trialLimitOverride: number | null;
  lastLoginAt: string | null;
  createdAt: string;
  /** Staff set: this dentist never appears on a WhatsApp outreach list. */
  whatsappBlocked: boolean;
}
export interface AdminSubscriptionDto extends SubscriptionDto {
  source: 'payment' | 'admin';
}
export interface AdminCaseDto {
  caseUuid: string;
  specialty: string | null;
  caseTypeIndex: number | null;
  status: string;
  createdAt: string;
  firstExportedAt: string | null;
  lastExportedAt: string | null;
  exportCount: number;
  formats: string[];
  photoCount: number;
  slideCount: number;
  deletedAt: string | null;
}
export interface TimelineItemDto {
  at: string;
  /** 'auth' | 'usage' | 'payment' | 'subscription' | 'bonus' | 'audit' */
  source: string;
  /** e.g. 'login', 'login_failed', 'case_exported' (usage), 'payment_request.approved', 'subscription.started', 'audit:user.suspend'. */
  kind: string;
  /** Usage events are summarised per day: how many happened that day. 1 for everything else. */
  count: number;
  data: Record<string, unknown>;
}
export interface AdminSessionDto {
  id: string;
  deviceLabel: string | null;
  userAgent: string | null;
  ip: string | null;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
}
export interface AdminNoteDto {
  id: string;
  text: string;
  author: { id: string; name: string } | null;
  createdAt: string;
}
export interface AdminUserDetailResponse {
  profile: AdminUserProfileDto;
  quota: {
    trial: { limit: number; used: number; remaining: number; override: number | null };
    /** Cases for the period; for `period: 'year'` this is the yearly pool. */
    monthlyLimit: number | null;
    usedThisPeriod: number;
    periodStart: string | null;
    periodEnd: string | null;
    /** 'year' = a yearly pool: the period is the whole subscription (extending it adds days, never cases). Missing / 'month' = resets every month. */
    period?: QuotaPeriod;
    bonusRemaining: number;
    bonusGranted: number;
  };
  subscriptions: { current: AdminSubscriptionDto | null; scheduled: AdminSubscriptionDto[]; history: AdminSubscriptionDto[] };
  requests: AdminPaymentRequestDto[];
  cases: AdminCaseDto[];
  timeline: { items: TimelineItemDto[]; nextCursor: string | null };
  sessions: AdminSessionDto[];
  notes: AdminNoteDto[];
  /** Balance and reuse flags; the full history is GET /v1/admin/users/:id/wallet. */
  wallet: AdminUserWalletSummary;
  /** Who invited this dentist and how many they invited. */
  referral: AdminReferralInfo;
}

export interface BulkApproveResult {
  id: string;
  ok: boolean;
  /** Error code when `ok` is false (e.g. 'request_not_pending', 'not_found'). */
  error?: string;
}

export interface AdminSubscriptionRowDto {
  id: string;
  user: { id: string; name: string; email: string; phone: string };
  planCode: string;
  planName: LocalizedText;
  billing: BillingCycle;
  /** Effective status (a stored 'active' that is past its end shows as 'expired'). */
  status: 'active' | 'scheduled' | 'expired' | 'cancelled';
  startsAt: string;
  endsAt: string;
  daysLeft: number | null;
  pricePaid: number;
  extraDays: number;
  source: 'payment' | 'admin';
  endedReason: string | null;
}
export interface AdminSubscriptionsResponse {
  items: AdminSubscriptionRowDto[];
  total: number;
  nextCursor: string | null;
}

export interface AdminPlanDto {
  code: string;
  name: LocalizedText;
  description: LocalizedText;
  priceMonthly: number;
  /** null = no yearly option. */
  priceYearly: number | null;
  casesPerMonth: number | null;
  /** Extra cases a yearly subscription adds to its pool: pool = `casesPerMonth x 12 + yearlyBonusCases`. 0 = none. Only used when the plan is limited and has a yearly price. */
  yearlyBonusCases: number;
  features: PlanFeatures;
  badge: 'popular' | null;
  sort: number;
  /** false = archived: hidden from /v1/plans, existing subscriptions keep working. */
  active: boolean;
  /** Dentists with this plan in force right now. */
  activeSubscribers: number;
}
export interface AdminPackDto {
  code: string;
  name: LocalizedText;
  cases: number;
  price: number;
  sort: number;
  active: boolean;
}

/**
 * The TECHNICAL view of one dentist (`GET /v1/admin/users/:id/technical`, for the Developer and anyone with `usage.view`): which devices were seen and which app build each last
 * reported, the latest problem reports, and what the sync did over the last 7 days. Never a patient field, never a phone or e-mail.
 */
export interface AdminUserTechnicalDto {
  /** The devices the dentist's app ran on (a random id made on the device, shortened), newest first, at most 10. */
  devices: {
    deviceId: string;
    lastSeenAt: string;
    /** How many sync events the device sent (all time). */
    events: number;
    /** From the device's latest problem report; null when it never reported one. */
    build: string | null;
    formFactor: string | null;
    os: string | null;
    browser: string | null;
    installed: boolean | null;
  }[];
  /** The latest problem reports of this dentist (needs `issues.view`; empty without it), newest first, at most 20. */
  reports: { id: string; createdAt: string; kind: string; signature: string; build: string | null; formFactor: string; os: string | null; browser: string | null; note: string | null }[];
  /** Last 7 days of the meter for this dentist (all features together). */
  sync: { days: number; requests: number; rowsRead: number; rowsWritten: number; cpuMs: number; lastDay: string | null; lastLoginAt: string | null; activeSessions: number };
}
