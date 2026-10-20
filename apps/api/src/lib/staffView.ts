import type {
  AdminSupportUser,
  AdminUserDetailResponse,
  AdminUserRowDto,
  AuditRowDto,
  Permission,
} from '@casecapture/shared';

/**
 * What a staff member may see of a dentist. Two permissions decide it, read from the database on every request (see requirePermission):
 *   - `users.contact`: phone number and e-mail address (and the private notes and the connection address of a device),
 *   - `users.billing`: plan, subscription, payments, wallet and invite figures.
 * A role without them (the Developer) gets the same shapes with those parts emptied or masked, so a screen built for the full view still renders, and the server
 * never sends what the role may not read. The screen hides the same parts, but this is the protection.
 */
export interface ViewCaps {
  contact: boolean;
  billing: boolean;
}

export const capsOf = (permissions: readonly Permission[]): ViewCaps => ({
  contact: permissions.includes('users.contact'),
  billing: permissions.includes('users.billing'),
});

/** "dr.ahmed@gmail.com" -> "d***@gmail.com" (enough to tell two accounts apart, not enough to write to someone). */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return email ? '***' : '';
  return `${email.slice(0, 1)}***${email.slice(at)}`;
}

/** The data keys that hold an address or a number to reach someone. */
const CONTACT_KEY = /e-?mail|phone/i;

/** Copy of `value` where every field named like an e-mail or phone (at any depth) is masked (e-mail) or emptied (phone). */
export function redactContact<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => redactContact(v)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      if (CONTACT_KEY.test(key) && typeof inner === 'string') out[key] = /phone/i.test(key) ? '' : maskEmail(inner);
      else out[key] = redactContact(inner);
    }
    return out as T;
  }
  return value;
}

export function scrubUserRow(row: AdminUserRowDto, caps: ViewCaps): AdminUserRowDto {
  let out = row;
  if (!caps.contact) out = { ...out, email: maskEmail(out.email), phone: '' };
  if (!caps.billing) out = { ...out, planCode: '', billing: null, subEndsAt: null, casesUsedThisPeriod: 0, trialUsed: 0, trialLimit: 0 };
  return out;
}

export function scrubSupportUser(user: AdminSupportUser, caps: ViewCaps): AdminSupportUser {
  let out = user;
  if (!caps.contact) out = { ...out, email: maskEmail(out.email), phone: '' };
  if (!caps.billing) out = { ...out, planCode: '', planName: { en: '', ar: '' } };
  return out;
}

/** Timeline sources that are about money. */
const MONEY_SOURCES = new Set(['payment', 'subscription', 'bonus']);

export function scrubUserDetail(detail: AdminUserDetailResponse, caps: ViewCaps): AdminUserDetailResponse {
  let out = detail;
  if (!caps.contact) {
    out = {
      ...out,
      profile: { ...out.profile, email: maskEmail(out.profile.email), phone: '' },
      notes: [],
      sessions: out.sessions.map((s) => ({ ...s, ip: null })),
      timeline: { ...out.timeline, items: out.timeline.items.map((i) => ({ ...i, data: redactContact(i.data) })) },
    };
  }
  if (!caps.billing) {
    out = {
      ...out,
      quota: {
        trial: { limit: 0, used: 0, remaining: 0, override: null },
        monthlyLimit: null,
        usedThisPeriod: 0,
        periodStart: null,
        periodEnd: null,
        bonusRemaining: 0,
        bonusGranted: 0,
      },
      profile: { ...out.profile, trialLimitOverride: null },
      subscriptions: { current: null, scheduled: [], history: [] },
      requests: [],
      wallet: { balance: 0, reuseFlags: 0 },
      referral: { invitedBy: null, invited: 0, joined: 0, code: null, blocked: out.referral.blocked },
      timeline: { ...out.timeline, items: out.timeline.items.filter((i) => !MONEY_SOURCES.has(i.source)) },
    };
  }
  return out;
}

export function scrubAuditRow(row: AuditRowDto, caps: ViewCaps): AuditRowDto {
  if (caps.contact) return row;
  return {
    ...row,
    actor: row.actor ? { ...row.actor, email: maskEmail(row.actor.email) } : null,
    before: redactContact(row.before),
    after: redactContact(row.after),
    data: redactContact(row.data),
    ip: null,
  };
}
