import { describe, expect, it } from 'vitest';
import {
  CLINIC_TYPES,
  DEFAULT_ROLE_PERMISSIONS,
  GOVERNORATES,
  OWNER_ONLY_PERMISSIONS,
  PERMISSIONS,
  ROLES,
  BASE_ROLES,
  MARKED_ROLES,
  baseRoleOf,
  STAFF_ROLES,
  acceptInviteSchema,
  bonusSchema,
  correctEmailSchema,
  grantPlanSchema,
  hasPermission,
  isPermission,
  isStaff,
  isStaffRole,
  legalInputSchema,
  mfaLoginSchema,
  paymentsSettingsPutSchema,
  paymentsSettingsSchema,
  planCreateSchema,
  planPatchSchema,
  profileSchema,
  rolesPutSchema,
  rulesSettingsSchema,
  supportSettingsSchema,
  trialLimitSchema,
} from './index.js';

describe('roles', () => {
  it('has the eight staff roles plus user, and treats every non-user as staff', () => {
    expect(STAFF_ROLES).toEqual(['owner', 'manager', 'payments', 'support', 'content', 'marketing', 'developer', 'viewer']);
    expect(ROLES).toEqual(['user', ...STAFF_ROLES]);
    expect(isStaff('user')).toBe(false);
    for (const r of STAFF_ROLES) expect(isStaff(r)).toBe(true);
    expect(isStaffRole('admin')).toBe(false);
    expect(isStaffRole('user')).toBe(false);
    expect(isStaffRole('viewer')).toBe(true);
    expect(isStaffRole('developer')).toBe(true);
  });

  it('a developer is stored as a viewer account (the users role CHECK cannot hold it); every other role is stored as itself', () => {
    expect(BASE_ROLES).toEqual(['user', 'owner', 'manager', 'payments', 'support', 'content', 'marketing', 'viewer']);
    expect(baseRoleOf('developer')).toBe('viewer');
    for (const r of BASE_ROLES) expect(baseRoleOf(r)).toBe(r);
    expect([...MARKED_ROLES]).toEqual(['developer']);
  });
});

describe('default permissions', () => {
  const p = DEFAULT_ROLE_PERMISSIONS;

  it('owner has everything', () => {
    expect([...p.owner]).toEqual([...PERMISSIONS]);
  });

  it('manager has everything except team management, account deletion and the hosting figures', () => {
    expect(PERMISSIONS.filter((x) => !p.manager.includes(x))).toEqual(['users.delete', 'team.manage', 'usage.view']);
    expect([...OWNER_ONLY_PERMISSIONS]).toEqual(['team.manage', 'users.delete']);
  });

  it('payments: requests, subscriptions view, users view, may give plans', () => {
    expect([...p.payments].sort()).toEqual(['overview.view', 'requests.decide', 'requests.view', 'subscriptions.view', 'users.billing', 'users.contact', 'users.grant_plan', 'users.view']);
  });

  it('support can edit users but cannot give plans', () => {
    expect([...p.support].sort()).toEqual(['overview.view', 'requests.view', 'support.reply', 'users.billing', 'users.contact', 'users.edit', 'users.view']);
    expect(p.support).not.toContain('users.grant_plan');
  });

  it('content, marketing, developer and viewer', () => {
    expect([...p.content].sort()).toEqual(['content.edit', 'overview.view']);
    expect([...p.marketing].sort()).toEqual(['insights.view', 'messaging.send', 'overview.view', 'users.billing', 'users.contact', 'users.view']);
    expect([...p.viewer].sort()).toEqual(['audit.view', 'insights.view', 'overview.view', 'requests.view', 'settings.features', 'settings.view', 'subscriptions.view', 'users.billing', 'users.contact', 'users.view']);
    // the viewer changes nothing: every permission it holds is a looking one
    expect(p.viewer.filter((x) => !x.endsWith('.view') && !['users.contact', 'users.billing', 'settings.features'].includes(x))).toEqual([]);
    expect([...p.developer].sort()).toEqual(['audit.view', 'issues.manage', 'issues.view', 'settings.features', 'support.reply', 'usage.view', 'users.view']);
  });

  it('every listed permission is a real one, and nobody but the owner gets the owner-only ones', () => {
    for (const role of STAFF_ROLES) for (const x of p[role]) expect(isPermission(x)).toBe(true);
    for (const role of STAFF_ROLES.filter((r) => r !== 'owner')) for (const x of OWNER_ONLY_PERMISSIONS) expect(p[role]).not.toContain(x);
    // the developer holds nothing that touches money, accounts, plans, messaging, the team or phone numbers
    for (const x of ['users.contact', 'users.billing', 'users.edit', 'users.grant_plan', 'users.delete', 'requests.view', 'requests.decide', 'subscriptions.view', 'subscriptions.edit', 'plans.edit', 'settings.view', 'settings.edit', 'messaging.send', 'insights.view', 'content.edit', 'overview.view'] as const) expect(p.developer).not.toContain(x);
    expect(hasPermission(['a', 'b'], 'overview.view')).toBe(false);
    expect(hasPermission(['overview.view'], 'overview.view')).toBe(true);
  });
});

describe('profile schema', () => {
  it('lists the 27 governorates and "other"', () => {
    expect(GOVERNORATES).toHaveLength(28);
    expect(new Set(GOVERNORATES).size).toBe(28);
    expect(GOVERNORATES).toContain('cairo');
    expect(GOVERNORATES.at(-1)).toBe('other');
    expect(CLINIC_TYPES).toEqual(['private', 'center', 'hospital', 'university', 'other']);
  });

  it('accepts partial updates, nulls to clear, and trims the city', () => {
    expect(profileSchema.parse({ governorate: 'giza' })).toEqual({ governorate: 'giza' });
    expect(profileSchema.parse({ city: ' Maadi ', mainSpecialty: 'ortho', clinicType: null, marketingOptIn: false })).toEqual({ city: 'Maadi', mainSpecialty: 'ortho', clinicType: null, marketingOptIn: false });
    expect(profileSchema.parse({ city: null })).toEqual({ city: null });
  });

  it('rejects empty objects, unknown keys and bad values', () => {
    for (const bad of [{}, { governorate: 'mars' }, { city: '' }, { city: 'x'.repeat(61) }, { mainSpecialty: 'A' }, { clinicType: 'home' }, { marketingOptIn: 1 }, { role: 'owner' }]) {
      expect(profileSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('admin request schemas', () => {
  it('validates grant-plan, bonus and trial-limit bodies', () => {
    const good = { planCode: 'pro', billing: 'monthly', days: 30, reason: 'gift' };
    expect(grantPlanSchema.parse(good)).toEqual(good);
    expect(grantPlanSchema.parse({ ...good, queue: true }).queue).toBe(true);
    expect(grantPlanSchema.safeParse({ ...good, days: 3651 }).success).toBe(false);
    expect(grantPlanSchema.safeParse({ ...good, days: 0 }).success).toBe(false);
    expect(grantPlanSchema.safeParse({ ...good, reason: '   ' }).success).toBe(false);
    expect(bonusSchema.safeParse({ cases: 1000, reason: 'x' }).success).toBe(true);
    expect(bonusSchema.safeParse({ cases: 1001, reason: 'x' }).success).toBe(false);
    expect(trialLimitSchema.parse({ limit: null })).toEqual({ limit: null });
    expect(trialLimitSchema.safeParse({ limit: 0 }).success).toBe(false);
  });

  it('plans: prices are whole piasters >= 0, cases 1..100000 or null, code is a slug', () => {
    const features = { formats: ['pdf'], watermark: false, branding: true, driveBackup: false, templates: true, maxDevices: 1, prioritySupport: false };
    const plan = { code: 'gold', nameEn: 'Gold', nameAr: 'ذهبية', priceMonthly: 0, priceYearly: 100, casesPerMonth: null, features };
    expect(planCreateSchema.parse(plan)).toMatchObject({ descEn: '', badge: null });
    for (const bad of [{ priceMonthly: -1 }, { priceYearly: 0.5 }, { casesPerMonth: 0 }, { casesPerMonth: 100_001 }, { code: 'Gold' }, { code: '' }, { badge: 'hot' }]) {
      expect(planCreateSchema.safeParse({ ...plan, ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('plans: the yearly bonus is optional, a whole number of cases 0..100000', () => {
    const features = { formats: ['pdf'], watermark: false, branding: true, driveBackup: false, templates: true, maxDevices: 1, prioritySupport: false };
    const plan = { code: 'gold', nameEn: 'Gold', nameAr: 'ذهبية', priceMonthly: 100, priceYearly: 1000, casesPerMonth: 15, features };
    // missing is fine (the server counts it as 0); the schema does not invent a value, so an un-updated console keeps working
    expect(planCreateSchema.parse(plan).yearlyBonusCases).toBeUndefined();
    expect(planCreateSchema.parse({ ...plan, yearlyBonusCases: 20 }).yearlyBonusCases).toBe(20);
    expect(planCreateSchema.safeParse({ ...plan, yearlyBonusCases: 0 }).success).toBe(true);
    expect(planCreateSchema.safeParse({ ...plan, yearlyBonusCases: 100_000 }).success).toBe(true);
    for (const bad of [-1, 100_001, 1.5, '20', null]) {
      const created = planCreateSchema.safeParse({ ...plan, yearlyBonusCases: bad });
      expect(created.success, `create ${String(bad)}`).toBe(false);
      expect(planPatchSchema.safeParse({ yearlyBonusCases: bad }).success, `patch ${String(bad)}`).toBe(false);
    }
    expect(planPatchSchema.safeParse({ yearlyBonusCases: 20 }).success).toBe(true);
    // the error is the same "whole number of cases" message as the monthly cases
    const r = planPatchSchema.safeParse({ yearlyBonusCases: -1 });
    expect(r.success ? [] : r.error.issues.map((i) => i.message)).toContain('cases_invalid');
  });

  it('roles editor: only non-owner roles, only real permissions, at least one role', () => {
    expect(rolesPutSchema.safeParse({ roles: { viewer: ['overview.view'] } }).success).toBe(true);
    expect(rolesPutSchema.safeParse({ roles: {} }).success).toBe(false);
    expect(rolesPutSchema.safeParse({ roles: { owner: [] } }).success).toBe(false);
    expect(rolesPutSchema.safeParse({ roles: { viewer: ['nope'] } }).success).toBe(false);
  });

  it('two-step login bodies need exactly one of code / recoveryCode', () => {
    expect(mfaLoginSchema.safeParse({ mfaToken: 't', code: '123456' }).success).toBe(true);
    expect(mfaLoginSchema.safeParse({ mfaToken: 't', recoveryCode: 'abcde-fghij' }).success).toBe(true);
    expect(mfaLoginSchema.safeParse({ mfaToken: 't' }).success).toBe(false);
    expect(mfaLoginSchema.safeParse({ mfaToken: 't', code: '123456', recoveryCode: 'abcde-fghij' }).success).toBe(false);
    expect(mfaLoginSchema.safeParse({ mfaToken: 't', code: '12345' }).success).toBe(false);
  });

  it('accept-invite normalises the phone number', () => {
    expect(acceptInviteSchema.parse({ token: 't', name: 'Nour Adel', phone: '01012345678', password: 'longenough' }).phone).toBe('+201012345678');
    expect(acceptInviteSchema.safeParse({ token: 't', name: 'Nour Adel', phone: 'abc', password: 'longenough' }).success).toBe(false);
    expect(acceptInviteSchema.safeParse({ token: 't', name: 'Nour Adel', phone: '01012345678', password: 'short' }).success).toBe(false);
  });
});

describe('settings schemas', () => {
  it('rules', () => {
    expect(rulesSettingsSchema.safeParse({ countRule: 'export', offlineGraceDays: 1, pulseEveryMs: 20_000, patientPagesMax: 50, patientPageFree: 2, patientEngineFree: 3, teamCaseFree: 2, videoFree: 1, shareLinksTrial: 2, shareLinksWallet: 3 }).success).toBe(true);
    expect(rulesSettingsSchema.safeParse({ countRule: 'export', offlineGraceDays: 60, pulseEveryMs: 20_000, patientPagesMax: 50, patientPageFree: 2, patientEngineFree: 3, teamCaseFree: 2, videoFree: 1, shareLinksTrial: 2, shareLinksWallet: 3 }).success).toBe(true);
    expect(rulesSettingsSchema.safeParse({ countRule: 'export', offlineGraceDays: 61, pulseEveryMs: 20_000, patientPagesMax: 50, patientPageFree: 2, patientEngineFree: 3, teamCaseFree: 2, videoFree: 1, shareLinksTrial: 2, shareLinksWallet: 3 }).success).toBe(false);
    expect(rulesSettingsSchema.safeParse({ countRule: 'never', offlineGraceDays: 5, pulseEveryMs: 20_000, patientPagesMax: 50, patientPageFree: 2, patientEngineFree: 3, teamCaseFree: 2, videoFree: 1, shareLinksTrial: 2, shareLinksWallet: 3 }).success).toBe(false);
  });

  it('support: phone becomes E.164, empty allowed, email checked', () => {
    expect(supportSettingsSchema.parse({ whatsapp: '01012345678', email: '', helpEn: '', helpAr: '' }).whatsapp).toBe('+201012345678');
    expect(supportSettingsSchema.parse({ whatsapp: '', email: 'a@b.co', helpEn: '', helpAr: '' }).whatsapp).toBe('');
    expect(supportSettingsSchema.safeParse({ whatsapp: '', email: 'nope', helpEn: '', helpAr: '' }).success).toBe(false);
  });

  it('payments: the InstaPay phone number is an Egyptian mobile number or empty (normalised); the older-console body may leave it out', () => {
    const base = { instapay: { ipa: 'a@b', link: '', holder: '', number: '', qrFileId: null }, vodafone_cash: { number: '', holder: '' }, note_en: '', note_ar: '' };
    const withNumber = (number: unknown) => ({ ...base, instapay: { ...base.instapay, number } });
    // valid and empty
    expect(paymentsSettingsSchema.safeParse(base).success).toBe(true);
    const ok = paymentsSettingsSchema.safeParse(withNumber('0101 234 5678'));
    expect(ok.success && ok.data.instapay.number).toBe('+201012345678');
    // invalid
    for (const bad of ['123', 'abc', '0212345678', 5]) expect(paymentsSettingsSchema.safeParse(withNumber(bad)).success, String(bad)).toBe(false);
    // the saved shape always has the key; the console's PUT body may leave it out (an older tab), and then "missing" means "keep what is stored"
    const { number: _gone, ...noNumber } = base.instapay;
    void _gone;
    expect(paymentsSettingsSchema.safeParse({ ...base, instapay: noNumber }).success).toBe(false);
    const put = paymentsSettingsPutSchema.safeParse({ ...base, instapay: noNumber });
    expect(put.success && 'number' in put.data.instapay).toBe(false);
    expect(paymentsSettingsPutSchema.safeParse(withNumber('01012345678')).success).toBe(true);
    expect(paymentsSettingsPutSchema.safeParse(withNumber('nope')).success).toBe(false);
    expect(paymentsSettingsPutSchema.safeParse({ ...base, instapay: { ...noNumber, extra: 1 } }).success).toBe(false);
  });

  it('payments: https links only', () => {
    const base = { instapay: { ipa: 'a@b', link: '', holder: '', number: '', qrFileId: null }, vodafone_cash: { number: '', holder: '' }, note_en: '', note_ar: '' };
    expect(paymentsSettingsSchema.safeParse(base).success).toBe(true);
    expect(paymentsSettingsSchema.safeParse({ ...base, instapay: { ...base.instapay, link: 'https://ipn.eg/x' } }).success).toBe(true);
    expect(paymentsSettingsSchema.safeParse({ ...base, instapay: { ...base.instapay, link: 'http://ipn.eg/x' } }).success).toBe(false);
  });

  it('legal input has no version field (the server owns it)', () => {
    expect(legalInputSchema.safeParse({ termsEn: '', termsAr: '', privacyEn: '', privacyAr: '' }).success).toBe(true);
    expect(legalInputSchema.safeParse({ termsEn: '', termsAr: '', privacyEn: '', privacyAr: '', version: 3 }).success).toBe(false);
  });
});

describe('correctEmailSchema', () => {
  it('takes one address (trimmed, lower-cased) and refuses anything else', () => {
    const parsed = correctEmailSchema.safeParse({ email: '  Dr.Ali@Gmail.com ' });
    expect(parsed.success && parsed.data).toEqual({ email: 'dr.ali@gmail.com' });
    for (const bad of [{ email: 'nope' }, { email: '' }, { email: 5 }, {}, { email: 'a@b.co', extra: 1 }]) expect(correctEmailSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
});
