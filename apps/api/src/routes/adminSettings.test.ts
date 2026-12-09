import { DEFAULT_ENGAGEMENT_SETTINGS, DEFAULT_SUPPORT_CHAT } from '@casecapture/shared';
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { JPEG_BYTES, PDF_BYTES, PNG_BYTES, api, json, licenceOf, makeUser, submitPlanRequest, syncEvents } from '../test/adminHelpers.js';
import { adminAuditLog, files } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';

const put = (ctx: TestContext, token: string, group: string, body: unknown) => api(ctx, token, `/v1/admin/settings/${group}`, { method: 'PUT', body });

function uploadQr(ctx: TestContext, token: string, bytes: Uint8Array | null, name = 'qr.png', field = 'file') {
  const form = new FormData();
  if (bytes) form.append(field, new File([bytes as Uint8Array<ArrayBuffer>], name));
  return ctx.app.request('/v1/admin/settings/payments/qr', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${token}` }, body: form });
}

describe('GET /v1/admin/settings', () => {
  it('returns every group with sensible defaults (viewers may look, dentists may not)', async () => {
    const ctx = await createTestContext();
    const viewer = await makeUser(ctx, 'viewer');
    const dentist = await makeUser(ctx, 'user');
    const res = await api(ctx, viewer.token, '/v1/admin/settings');
    expect(res.status).toBe(200);
    const s = await json(res);
    expect(Object.keys(s).sort()).toEqual(['credits', 'engagement', 'features', 'legal', 'maintenance', 'payments', 'registration', 'rules', 'support', 'trial']);
    expect(s.payments).toEqual({
      instapay: { ipa: 'casecapture@instapay', link: '', holder: 'CaseCapture', number: '', qrFileId: null, qrUrl: null },
      vodafone_cash: { number: '+201000000000', holder: 'CaseCapture' },
      note_en: expect.any(String),
      note_ar: expect.any(String),
    });
    expect(s.trial).toEqual({ cases: 3, features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: true, templates: true } });
    expect(s.rules).toEqual({ countRule: 'export', offlineGraceDays: 14, pulseEveryMs: 20_000, patientPagesMax: 50, patientPageFree: 2, patientEngineFree: 3, teamCaseFree: 2, videoFree: 1, shareLinksTrial: 5, shareLinksWallet: 5 });
    expect(s.features).toEqual({ ocr: true, htmlExport: true, templates: true, backup: true, driveBackup: true, journey: true, patientPage: true, teams: false, cycle: true, portfolio: true, portfolioIndexable: false, syncNotes: false });
    expect(s.registration).toEqual({ open: true, emailVerificationRequired: false });
    expect(s.support).toEqual({ whatsapp: '', email: '', helpEn: '', helpAr: '', chat: DEFAULT_SUPPORT_CHAT });
    expect(s.legal).toEqual({ termsEn: '', termsAr: '', privacyEn: '', privacyAr: '', version: 1 });
    expect(s.maintenance).toEqual({ active: false, messageEn: '', messageAr: '' });
    expect((await api(ctx, dentist.token, '/v1/admin/settings')).status).toBe(403);
    await ctx.close();
  });
});

describe('PUT /v1/admin/settings/:group', () => {
  it('saves each group, audits before -> after, and only people with settings.edit may save', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const viewer = await makeUser(ctx, 'viewer');
    const bodies: Record<string, unknown> = {
      payments: { instapay: { ipa: 'clinic@instapay', link: 'https://ipn.eg/S/clinic', holder: 'Dr Owner', qrFileId: null }, vodafone_cash: { number: '01012345678', holder: 'Dr Owner' }, note_en: 'Send the exact amount', note_ar: 'ارسل المبلغ' },
      trial: { cases: 5, features: { formats: ['pptx'], watermark: true, branding: true, driveBackup: false, templates: false } },
      rules: { countRule: 'create', offlineGraceDays: 30, pulseEveryMs: 45_000, patientPagesMax: 120, patientPageFree: 5, patientEngineFree: 3, teamCaseFree: 7, videoFree: 1, shareLinksTrial: 5, shareLinksWallet: 5 },
      features: { ocr: false, htmlExport: true, templates: true, backup: false, driveBackup: false, journey: false, patientPage: true, teams: true, cycle: true },
      registration: { open: true, emailVerificationRequired: true },
      support: { whatsapp: '01099887766', email: 'help@casecapture.app', helpEn: '# Help', helpAr: '# مساعدة', chat: { ...DEFAULT_SUPPORT_CHAT, replyMinutes: 30 } },
      legal: { termsEn: 'Terms', termsAr: 'الشروط', privacyEn: 'Privacy', privacyAr: 'الخصوصية' },
      maintenance: { active: true, messageEn: 'Back soon', messageAr: 'قريبا' },
    };
    for (const [group, body] of Object.entries(bodies)) {
      expect([group, (await put(ctx, viewer.token, group, body)).status]).toEqual([group, 403]);
      const res = await put(ctx, owner.token, group, body);
      expect([group, res.status]).toEqual([group, 200]);
    }
    const s = await json(await api(ctx, owner.token, '/v1/admin/settings'));
    expect(s.payments.vodafone_cash.number).toBe('+201012345678'); // normalised
    expect(s.payments.instapay).toMatchObject({ ipa: 'clinic@instapay', link: 'https://ipn.eg/S/clinic' });
    expect(s.trial).toEqual(bodies.trial);
    expect(s.rules).toEqual(bodies.rules);
    expect(s.features).toEqual({ ...(bodies.features as object), portfolio: true, portfolioIndexable: false, syncNotes: false });
    expect(s.registration).toEqual(bodies.registration);
    expect(s.support).toEqual({ ...(bodies.support as object), whatsapp: '+201099887766' });
    expect(s.legal).toEqual({ ...(bodies.legal as object), version: 2 });
    expect(s.maintenance).toEqual(bodies.maintenance);

    const rows = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'settings.update'));
    expect(rows.map((r) => r.targetId).sort()).toEqual(Object.keys(bodies).sort());
    const rules = rows.find((r) => r.targetId === 'rules')!;
    expect(rules).toMatchObject({ actorId: owner.id, targetType: 'settings', before: { countRule: 'export', offlineGraceDays: 14, pulseEveryMs: 20_000, patientPagesMax: 50, patientPageFree: 2, patientEngineFree: 3, teamCaseFree: 2, videoFree: 1, shareLinksTrial: 5, shareLinksWallet: 5 }, after: { countRule: 'create', offlineGraceDays: 30, pulseEveryMs: 45_000, patientPagesMax: 120, patientPageFree: 5, patientEngineFree: 3, teamCaseFree: 7, videoFree: 1, shareLinksTrial: 5, shareLinksWallet: 5 } });
    await ctx.close();
  });

  it('rejects invalid values with field codes, unknown keys and unknown groups', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const ok = {
      payments: { instapay: { ipa: 'a@b', link: '', holder: 'H', qrFileId: null }, vodafone_cash: { number: '', holder: '' }, note_en: '', note_ar: '' },
      trial: { cases: 3, features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true } },
    };
    const bad: [string, unknown, string][] = [
      ['rules', { countRule: 'sometimes', offlineGraceDays: 14 }, 'countRule'],
      ['rules', { countRule: 'export', offlineGraceDays: 0 }, 'offlineGraceDays'],
      ['rules', { countRule: 'export', offlineGraceDays: 61 }, 'offlineGraceDays'],
      ['rules', { countRule: 'export', offlineGraceDays: 1.5 }, 'offlineGraceDays'],
      ['rules', { countRule: 'export', offlineGraceDays: 14, extra: 1 }, ''],
      ['rules', { countRule: 'export', offlineGraceDays: 14, pulseEveryMs: 4_999 }, 'pulseEveryMs'],
      ['rules', { countRule: 'export', offlineGraceDays: 14, pulseEveryMs: 600_001 }, 'pulseEveryMs'],
      ['rules', { countRule: 'export', offlineGraceDays: 14, pulseEveryMs: 20_000.5 }, 'pulseEveryMs'],
      ['rules', { countRule: 'export', offlineGraceDays: 14, pulseEveryMs: '20000' }, 'pulseEveryMs'],
      ['rules', { countRule: 'export', offlineGraceDays: 14, patientPagesMax: 0 }, 'patientPagesMax'],
      ['rules', { countRule: 'export', offlineGraceDays: 14, patientPagesMax: 501 }, 'patientPagesMax'],
      ['rules', { countRule: 'export', offlineGraceDays: 14, patientPagesMax: 2.5 }, 'patientPagesMax'],
      ['rules', { countRule: 'export', offlineGraceDays: 14, patientPagesMax: '50' }, 'patientPagesMax'],
      ['rules', { countRule: 'export', offlineGraceDays: 14, patientPagesMax: null }, 'patientPagesMax'],
      ['trial', { ...ok.trial, cases: -1 }, 'cases'],
      ['trial', { ...ok.trial, cases: 1001 }, 'cases'],
      ['trial', { ...ok.trial, features: { ...ok.trial.features, formats: [] } }, 'features.formats'],
      ['trial', { ...ok.trial, features: { ...ok.trial.features, formats: ['docx'] } }, 'features.formats.0'],
      ['features', { ocr: true }, 'htmlExport'],
      ['features', { ocr: 'yes', htmlExport: true, templates: true, backup: true, driveBackup: true }, 'ocr'],
      ['features', { ocr: true, htmlExport: true, templates: true, backup: true, driveBackup: true, journey: 'yes' }, 'journey'],
      ['features', { ocr: true, htmlExport: true, templates: true, backup: true, driveBackup: true, teams: 1 }, 'teams'],
      ['features', { ocr: true, htmlExport: true, templates: true, backup: true, driveBackup: true, somethingNew: true }, ''],
      ['registration', { open: 'no', emailVerificationRequired: false }, 'open'],
      ['support', { whatsapp: 'call me', email: '', helpEn: '', helpAr: '' }, 'whatsapp'],
      ['support', { whatsapp: '', email: 'not-an-email', helpEn: '', helpAr: '' }, 'email'],
      ['support', { whatsapp: '', email: '', helpEn: 'x'.repeat(5001), helpAr: '' }, 'helpEn'],
      ['support', { whatsapp: '', email: '', helpEn: '', helpAr: '', chat: { ...DEFAULT_SUPPORT_CHAT, replyMinutes: 0 } }, 'chat.replyMinutes'],
      ['support', { whatsapp: '', email: '', helpEn: '', helpAr: '', chat: { ...DEFAULT_SUPPORT_CHAT, hours: { days: [9], from: '10:00', to: '20:00' } } }, 'chat.hours.days.0'],
      ['support', { whatsapp: '', email: '', helpEn: '', helpAr: '', chat: { ...DEFAULT_SUPPORT_CHAT, hours: { days: [1], from: '20:00', to: '10:00' } } }, 'chat.hours.to'],
      ['support', { whatsapp: '', email: '', helpEn: '', helpAr: '', chat: { ...DEFAULT_SUPPORT_CHAT, tz: 'Mars/Base' } }, 'chat.tz'],
      ['legal', { termsEn: 'x'.repeat(50_001), termsAr: '', privacyEn: '', privacyAr: '' }, 'termsEn'],
      ['legal', { termsEn: '', termsAr: '', privacyEn: '', privacyAr: '', version: 9 }, ''],
      ['maintenance', { active: true, messageEn: 'x'.repeat(501), messageAr: '' }, 'messageEn'],
      ['payments', { ...ok.payments, instapay: { ...ok.payments.instapay, link: 'http://insecure.example' } }, 'instapay.link'],
      ['payments', { ...ok.payments, instapay: { ...ok.payments.instapay, link: 'javascript:alert(1)' } }, 'instapay.link'],
      ['payments', { ...ok.payments, vodafone_cash: { number: '123', holder: '' } }, 'vodafone_cash.number'],
      ['payments', { ...ok.payments, instapay: { ...ok.payments.instapay, ipa: 'x'.repeat(101) } }, 'instapay.ipa'],
      ['payments', { ...ok.payments, instapay: { ...ok.payments.instapay, qrFileId: 'nope' } }, 'instapay.qrFileId'],
      ['payments', { ...ok.payments, instapay: { ...ok.payments.instapay, number: '123' } }, 'instapay.number'],
    ];
    for (const [group, body, path] of bad) {
      const res = await put(ctx, owner.token, group, body);
      expect([group, path, res.status]).toEqual([group, path, 422]);
      if (path) expect((await json(res)).error.fields.map((f: any) => f.path)).toContain(path);
    }
    // A QR id that we never stored is refused (422), not silently accepted.
    const unknownQr = await put(ctx, owner.token, 'payments', { ...ok.payments, instapay: { ...ok.payments.instapay, qrFileId: randomUUID() } });
    expect(unknownQr.status).toBe(422);
    expect((await json(unknownQr)).error.fields).toContainEqual({ path: 'instapay.qrFileId', code: 'qr_invalid' });

    expect((await put(ctx, owner.token, 'nonsense', {})).status).toBe(404);
    expect((await api(ctx, owner.token, '/v1/admin/settings/rules', { method: 'PUT' })).status).toBe(422);
    // Nothing above changed anything.
    const s = await json(await api(ctx, owner.token, '/v1/admin/settings'));
    expect(s.rules).toEqual({ countRule: 'export', offlineGraceDays: 14, pulseEveryMs: 20_000, patientPagesMax: 50, patientPageFree: 2, patientEngineFree: 3, teamCaseFree: 2, videoFree: 1, shareLinksTrial: 5, shareLinksWallet: 5 });
    expect(s.legal.version).toBe(1);
    expect(await ctx.db.select().from(adminAuditLog)).toHaveLength(0);
    await ctx.close();
  });

  it('a features save from an older console tab (no journey / patientPage / teams / cycle) keeps the stored values instead of failing or resetting them', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const five = { ocr: true, htmlExport: true, templates: true, backup: true, driveBackup: true };
    // Nothing stored yet: the defaults apply (journey and patient page on, team cases off).
    expect((await json(await api(ctx, owner.token, '/v1/admin/settings'))).features).toEqual({ ...five, journey: true, patientPage: true, teams: false, cycle: true, portfolio: true, portfolioIndexable: false, syncNotes: false });
    expect((await put(ctx, owner.token, 'features', { ...five, journey: false, patientPage: false, teams: true, cycle: false })).status).toBe(200);
    // An older tab sends only the five keys it knows, with a change of its own.
    const older = await put(ctx, owner.token, 'features', { ...five, ocr: false });
    expect(older.status).toBe(200);
    expect((await json(older)).features).toEqual({ ...five, ocr: false, journey: false, patientPage: false, teams: true, cycle: false, portfolio: true, portfolioIndexable: false, syncNotes: false });
    const lic = (await json(await ctx.app.request('/v1/plans'))).globalFeatures;
    expect(lic).toEqual({ ...five, ocr: false, journey: false, patientPage: false, teams: true, cycle: false, portfolio: true, portfolioIndexable: false, syncNotes: false });
    await ctx.close();
  });

  it('the change-notes switch (syncNotes) is off by default (the real site), the owner can turn it on and off, a save from an older console tab keeps it, and it reaches the public config', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const five = { ocr: true, htmlExport: true, templates: true, backup: true, driveBackup: true };
    const flag = async () => (await json(await api(ctx, owner.token, '/v1/admin/settings'))).features.syncNotes;
    expect(await flag()).toBe(false);
    expect((await put(ctx, owner.token, 'features', { ...five, syncNotes: true })).status).toBe(200);
    expect(await flag()).toBe(true);
    expect((await json(await ctx.app.request('/v1/plans'))).globalFeatures.syncNotes).toBe(true);
    // an older tab (no syncNotes) saves something else: the owner's choice is kept
    expect((await put(ctx, owner.token, 'features', { ...five, ocr: false })).status).toBe(200);
    expect(await flag()).toBe(true);
    expect((await put(ctx, owner.token, 'features', { ...five, syncNotes: false })).status).toBe(200);
    expect(await flag()).toBe(false);
    // a value that is not true / false is refused
    expect((await put(ctx, owner.token, 'features', { ...five, syncNotes: 'yes' })).status).toBe(422);
    await ctx.close();
  });

  it('rules.pulseEveryMs reaches the public app config, and a save from an older console tab (no pulseEveryMs) keeps the stored value', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    expect((await json(await ctx.app.request('/v1/app-config'))).pulseEveryMs).toBe(20_000);
    expect((await put(ctx, owner.token, 'rules', { countRule: 'export', offlineGraceDays: 14, pulseEveryMs: 5_000 })).status).toBe(200);
    expect((await json(await ctx.app.request('/v1/app-config'))).pulseEveryMs).toBe(5_000);
    // an older console tab: the body has no pulseEveryMs
    const older = await put(ctx, owner.token, 'rules', { countRule: 'create', offlineGraceDays: 9 });
    expect(older.status).toBe(200);
    expect((await json(older)).rules).toEqual({ countRule: 'create', offlineGraceDays: 9, pulseEveryMs: 5_000, patientPagesMax: 50, patientPageFree: 2, patientEngineFree: 3, teamCaseFree: 2, videoFree: 1, shareLinksTrial: 5, shareLinksWallet: 5 });
    expect((await json(await ctx.app.request('/v1/app-config'))).pulseEveryMs).toBe(5_000);
    // a stored value that is out of range (edited by hand in the database) falls back to the default
    await ctx.db.run(sql`update app_settings set value = '1' where key = 'pulse_every_ms'`);
    expect((await json(await ctx.app.request('/v1/app-config'))).pulseEveryMs).toBe(20_000);
    await ctx.close();
  });

  it('rules.patientPagesMax: default 50, 1 to 500, kept in its own settings row, and a save from an older console tab (no patientPagesMax) keeps the stored value', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const row = async () => (await ctx.db.all<{ value: string }>(sql`select value from app_settings where key = 'patient_pages_max'`))[0]?.value;
    expect(await row()).toBeUndefined();
    expect((await json(await api(ctx, owner.token, '/v1/admin/settings'))).rules.patientPagesMax).toBe(50);
    for (const ok of [1, 500, 75]) {
      const res = await put(ctx, owner.token, 'rules', { countRule: 'export', offlineGraceDays: 14, patientPagesMax: ok });
      expect([ok, res.status]).toEqual([ok, 200]);
      expect((await json(res)).rules.patientPagesMax).toBe(ok);
      expect(await row()).toBe(String(ok));
    }
    // an older console tab: the body has no patientPagesMax (nor pulseEveryMs); both stored values stay
    const older = await put(ctx, owner.token, 'rules', { countRule: 'create', offlineGraceDays: 9 });
    expect(older.status).toBe(200);
    expect((await json(older)).rules).toEqual({ countRule: 'create', offlineGraceDays: 9, pulseEveryMs: 20_000, patientPagesMax: 75, patientPageFree: 2, patientEngineFree: 3, teamCaseFree: 2, videoFree: 1, shareLinksTrial: 5, shareLinksWallet: 5 });
    expect(await row()).toBe('75');
    // a save that includes it does not touch the other rules rows, and a save without it does not touch this one
    await put(ctx, owner.token, 'rules', { countRule: 'create', offlineGraceDays: 9, pulseEveryMs: 8_000 });
    expect(await row()).toBe('75');
    // it is not part of the public config (the app reads the cap from the list answer)
    expect(await json(await ctx.app.request('/v1/app-config'))).not.toHaveProperty('patientPagesMax');
    // a stored value that is out of range or not a number (edited by hand in the database) falls back to the default
    for (const bad of ['0', '501', '"x"', '2.5']) {
      await ctx.db.run(sql`update app_settings set value = ${bad} where key = 'patient_pages_max'`);
      expect([bad, (await json(await api(ctx, owner.token, '/v1/admin/settings'))).rules.patientPagesMax]).toEqual([bad, 50]);
    }
    await ctx.close();
  });

  it('rules.patientPageFree: default 2, 0 to 20, kept in its own settings row, audited, and a save from an older console tab keeps the stored value', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const row = async () => (await ctx.db.all<{ value: string }>(sql`select value from app_settings where key = 'patient_page_free'`))[0]?.value;
    expect(await row()).toBeUndefined();
    expect((await json(await api(ctx, owner.token, '/v1/admin/settings'))).rules.patientPageFree).toBe(2);
    for (const ok of [0, 20, 5]) {
      const res = await put(ctx, owner.token, 'rules', { countRule: 'export', offlineGraceDays: 14, patientPageFree: ok });
      expect([ok, res.status]).toEqual([ok, 200]);
      expect((await json(res)).rules.patientPageFree).toBe(ok);
      expect(await row()).toBe(String(ok));
      expect((await json(await api(ctx, owner.token, '/v1/admin/settings'))).rules.patientPageFree).toBe(ok);
    }
    // an older console tab (no patientPageFree in the body) keeps it, and a save of another rule does not touch the row
    const older = await put(ctx, owner.token, 'rules', { countRule: 'create', offlineGraceDays: 9 });
    expect(older.status).toBe(200);
    expect((await json(older)).rules).toMatchObject({ countRule: 'create', patientPageFree: 5 });
    expect(await row()).toBe('5');
    // refused values name the field
    for (const bad of [-1, 21, 2.5, '2', null]) {
      const res = await put(ctx, owner.token, 'rules', { countRule: 'export', offlineGraceDays: 14, patientPageFree: bad });
      expect([bad, res.status]).toEqual([bad, 422]);
      expect(JSON.stringify(await json(res))).toContain('patientPageFree');
    }
    expect(await row()).toBe('5');
    // a stored value that is out of range (edited by hand) falls back to the default
    for (const bad of ['-1', '21', '"x"', '1.5']) {
      await ctx.db.run(sql`update app_settings set value = ${bad} where key = 'patient_page_free'`);
      expect([bad, (await json(await api(ctx, owner.token, '/v1/admin/settings'))).rules.patientPageFree]).toEqual([bad, 2]);
    }
    await ctx.close();
  });

  it('rules.teamCaseFree: default 2, 0 to 20, kept in its own settings row, audited, and a save from an older console tab keeps the stored value', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const row = async () => (await ctx.db.all<{ value: string }>(sql`select value from app_settings where key = 'team_case_free'`))[0]?.value;
    expect(await row()).toBeUndefined();
    expect((await json(await api(ctx, owner.token, '/v1/admin/settings'))).rules.teamCaseFree).toBe(2);
    for (const ok of [0, 20, 5]) {
      const res = await put(ctx, owner.token, 'rules', { countRule: 'export', offlineGraceDays: 14, teamCaseFree: ok });
      expect([ok, res.status]).toEqual([ok, 200]);
      expect((await json(res)).rules.teamCaseFree).toBe(ok);
      expect(await row()).toBe(String(ok));
      expect((await json(await api(ctx, owner.token, '/v1/admin/settings'))).rules.teamCaseFree).toBe(ok);
    }
    // an older console tab (no teamCaseFree in the body) keeps it, and a save of another rule does not touch the row
    const older = await put(ctx, owner.token, 'rules', { countRule: 'create', offlineGraceDays: 9 });
    expect(older.status).toBe(200);
    expect((await json(older)).rules).toMatchObject({ countRule: 'create', teamCaseFree: 5, patientPageFree: 2 });
    expect(await row()).toBe('5');
    // refused values name the field
    for (const bad of [-1, 21, 2.5, '2', null]) {
      const res = await put(ctx, owner.token, 'rules', { countRule: 'export', offlineGraceDays: 14, teamCaseFree: bad });
      expect([bad, res.status]).toEqual([bad, 422]);
      expect(JSON.stringify(await json(res))).toContain('teamCaseFree');
    }
    expect(await row()).toBe('5');
    // a stored value that is out of range (edited by hand) falls back to the default
    for (const bad of ['-1', '21', '"x"', '1.5']) {
      await ctx.db.run(sql`update app_settings set value = ${bad} where key = 'team_case_free'`);
      expect([bad, (await json(await api(ctx, owner.token, '/v1/admin/settings'))).rules.teamCaseFree]).toEqual([bad, 2]);
    }
    await ctx.close();
  });

  it('rules.videoFree: default 1, 0 to 20, kept in its own settings row, audited, and a save from an older console tab keeps the stored value', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const row = async () => (await ctx.db.all<{ value: string }>(sql`select value from app_settings where key = 'video_free'`))[0]?.value;
    expect(await row()).toBeUndefined();
    expect((await json(await api(ctx, owner.token, '/v1/admin/settings'))).rules.videoFree).toBe(1);
    for (const ok of [0, 20, 3]) {
      const res = await put(ctx, owner.token, 'rules', { countRule: 'export', offlineGraceDays: 14, videoFree: ok });
      expect([ok, res.status]).toEqual([ok, 200]);
      expect((await json(res)).rules.videoFree).toBe(ok);
      expect(await row()).toBe(String(ok));
      expect((await json(await api(ctx, owner.token, '/v1/admin/settings'))).rules.videoFree).toBe(ok);
    }
    // an older console tab (no videoFree in the body) keeps it, and a save of another rule does not touch the row
    const older = await put(ctx, owner.token, 'rules', { countRule: 'create', offlineGraceDays: 9 });
    expect(older.status).toBe(200);
    expect((await json(older)).rules).toMatchObject({ countRule: 'create', videoFree: 3, teamCaseFree: 2 });
    expect(await row()).toBe('3');
    for (const bad of [-1, 21, 1.5, '1', null]) {
      const res = await put(ctx, owner.token, 'rules', { countRule: 'export', offlineGraceDays: 14, videoFree: bad });
      expect([bad, res.status]).toEqual([bad, 422]);
      expect(JSON.stringify(await json(res))).toContain('videoFree');
    }
    expect(await row()).toBe('3');
    // a stored value that is out of range (edited by hand) falls back to the default
    for (const bad of ['-1', '21', '"x"', '1.5']) {
      await ctx.db.run(sql`update app_settings set value = ${bad} where key = 'video_free'`);
      expect([bad, (await json(await api(ctx, owner.token, '/v1/admin/settings'))).rules.videoFree]).toEqual([bad, 1]);
    }
    await ctx.close();
  });

  it('accepts long legal texts (4 x 50,000 characters, including Arabic) despite the default size limit', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const long = { termsEn: 'a'.repeat(50_000), termsAr: 'ع'.repeat(50_000), privacyEn: 'b'.repeat(50_000), privacyAr: 'خ'.repeat(50_000) };
    const res = await put(ctx, owner.token, 'legal', long);
    expect(res.status).toBe(200);
    expect((await json(await ctx.app.request('/v1/legal/terms'))).ar).toHaveLength(50_000);
    const tooLong = await put(ctx, owner.token, 'legal', { ...long, termsEn: 'a'.repeat(50_001) });
    expect(tooLong.status).toBe(422);
    await ctx.close();
  });

  it('the legal version goes up only when a text really changes, and the audit log keeps hashes, not the texts', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const texts = { termsEn: 'Secret terms wording', termsAr: 'ar', privacyEn: 'pe', privacyAr: 'pa' };
    const version = async () => (await json(await api(ctx, owner.token, '/v1/admin/settings'))).legal.version;
    expect(await version()).toBe(1);
    await put(ctx, owner.token, 'legal', { termsEn: '', termsAr: '', privacyEn: '', privacyAr: '' });
    expect(await version()).toBe(1);
    await put(ctx, owner.token, 'legal', texts);
    expect(await version()).toBe(2);
    await put(ctx, owner.token, 'legal', texts);
    expect(await version()).toBe(2);
    await put(ctx, owner.token, 'legal', { ...texts, privacyAr: 'changed' });
    expect(await version()).toBe(3);
    const rows = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'settings.update'));
    expect(JSON.stringify(rows)).not.toContain('Secret terms wording');
    expect(rows.find((r) => (r.after as any).version === 2)!.after).toMatchObject({ version: 2, termsEn: { length: 20, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) } });
    await ctx.close();
  });
});

describe('settings reach the app', () => {
  it('trial size, counting rule and grace days show in the licence; kill switches in the licence and /v1/plans', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const d = await makeUser(ctx, 'user');
    let lic = await licenceOf(ctx, d.token);
    expect(lic.quota.trialLimit).toBe(3);
    expect(lic.countRule).toBe('export');
    expect(lic.offlineUntil - lic.serverTime).toBe(14 * DAY_MS);
    expect(lic.globalFeatures).toEqual({ ocr: true, htmlExport: true, templates: true, backup: true, driveBackup: true, journey: true, patientPage: true, teams: false, cycle: true, portfolio: true, portfolioIndexable: false, syncNotes: false });

    await put(ctx, owner.token, 'trial', { cases: 5, features: { formats: ['pptx', 'pdf', 'html'], watermark: true, branding: true, driveBackup: false, templates: true } });
    await put(ctx, owner.token, 'rules', { countRule: 'create', offlineGraceDays: 7 });
    await put(ctx, owner.token, 'features', { ocr: false, htmlExport: true, templates: true, backup: true, driveBackup: false });
    lic = await licenceOf(ctx, d.token);
    expect(lic.quota.trialLimit).toBe(5);
    expect(lic.features.watermark).toBe(true);
    expect(lic.countRule).toBe('create');
    expect(lic.offlineUntil - lic.serverTime).toBe(7 * DAY_MS);
    expect(lic.globalFeatures).toEqual({ ocr: false, htmlExport: true, templates: true, backup: true, driveBackup: false, journey: true, patientPage: true, teams: false, cycle: true, portfolio: true, portfolioIndexable: false, syncNotes: false });
    expect((await json(await ctx.app.request('/v1/plans'))).globalFeatures).toEqual(lic.globalFeatures);

    // A per-dentist trial override still wins over the app-wide number.
    await api(ctx, owner.token, `/v1/admin/users/${d.id}/trial-limit`, { body: { limit: 9 } });
    expect((await licenceOf(ctx, d.token)).quota.trialLimit).toBe(9);
    await ctx.close();
  });

  it('payment details appear in /v1/plans', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    await put(ctx, owner.token, 'payments', { instapay: { ipa: 'new@instapay', link: '', holder: 'New Holder', qrFileId: null }, vodafone_cash: { number: '01155554444', holder: 'VC Holder' }, note_en: 'Note EN', note_ar: 'Note AR' });
    const plans = await json(await ctx.app.request('/v1/plans'));
    expect(plans.payment).toEqual({
      instapay: { ipa: 'new@instapay', link: '', holder: 'New Holder', number: '', qrUrl: null },
      vodafone_cash: { number: '+201155554444', holder: 'VC Holder' },
      note_en: 'Note EN',
      note_ar: 'Note AR',
    });
    await ctx.close();
  });

  it('the InstaPay phone number: saved normalised, shown to the console and to dentists, empty clears it, and an older console tab (no number) keeps the stored one', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const base = { instapay: { ipa: 'new@instapay', link: '', holder: 'New Holder', qrFileId: null }, vodafone_cash: { number: '01155554444', holder: 'VC Holder' }, note_en: '', note_ar: '' };
    const withNumber = (number?: string) => ({ ...base, instapay: { ...base.instapay, ...(number === undefined ? {} : { number }) } });

    expect((await put(ctx, owner.token, 'payments', withNumber('0101 234 5678'))).status).toBe(200);
    const s = await json(await api(ctx, owner.token, '/v1/admin/settings'));
    expect(s.payments.instapay.number).toBe('+201012345678'); // normalised, like the Vodafone Cash number
    expect((await json(await ctx.app.request('/v1/plans'))).payment.instapay.number).toBe('+201012345678');

    // an older console tab does not send `number`: the stored number stays
    const older = await put(ctx, owner.token, 'payments', { ...withNumber(), note_en: 'changed' });
    expect(older.status).toBe(200);
    const after = await json(await api(ctx, owner.token, '/v1/admin/settings'));
    expect(after.payments.instapay.number).toBe('+201012345678');
    expect(after.payments.note_en).toBe('changed');

    // a QR upload (which rewrites the payments row) keeps it too
    expect((await uploadQr(ctx, owner.token, PNG_BYTES)).status).toBe(201);
    expect((await json(await api(ctx, owner.token, '/v1/admin/settings'))).payments.instapay.number).toBe('+201012345678');

    // an empty number clears it; a number that is not an Egyptian mobile is refused
    expect((await put(ctx, owner.token, 'payments', withNumber(''))).status).toBe(200);
    expect((await json(await api(ctx, owner.token, '/v1/admin/settings'))).payments.instapay.number).toBe('');
    const bad = await put(ctx, owner.token, 'payments', withNumber('12345'));
    expect(bad.status).toBe(422);
    expect((await json(bad)).error.fields).toContainEqual({ path: 'instapay.number', code: 'phone_invalid' });
    await ctx.close();
  });

  it('registration can be closed; the owner account can still be created; login is unaffected', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const existing = await makeUser(ctx, 'user', { email: 'old@example.com' });
    await put(ctx, owner.token, 'registration', { open: false, emailVerificationRequired: false });

    const reg = (email: string, phone: string) =>
      api(ctx, null, '/v1/auth/register', { body: { name: 'New Dentist', phone, email, password: 'goodpass1' } });
    const closed = await reg('new@example.com', '01011112222');
    expect(closed.status).toBe(403);
    expect((await json(closed)).error.code).toBe('registration_closed');
    expect((await json(await api(ctx, null, '/v1/app-config'))).registrationOpen).toBe(false);
    expect((await api(ctx, existing.token, '/v1/me')).status).toBe(200);
    expect((await reg('admin@casecapture.test', '01099999999')).status).toBe(201); // ADMIN_EMAIL is never locked out

    await put(ctx, owner.token, 'registration', { open: true, emailVerificationRequired: false });
    expect((await reg('new@example.com', '01011112222')).status).toBe(201);
    await ctx.close();
  }, 30_000);

  it('email verification can be required before a device may sync', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const unverified = await makeUser(ctx, 'user', { emailVerifiedAt: null });
    const verified = await makeUser(ctx, 'user');
    const sync = (token: string) => api(ctx, token, '/v1/sync', { body: { deviceId: randomUUID(), events: [] } });

    expect((await sync(unverified.token)).status).toBe(200);
    await put(ctx, owner.token, 'registration', { open: true, emailVerificationRequired: true });
    const res = await sync(unverified.token);
    expect(res.status).toBe(403);
    expect((await json(res)).error.code).toBe('email_unverified');
    expect((await sync(verified.token)).status).toBe(200);
    expect((await json(await api(ctx, null, '/v1/app-config'))).emailVerificationRequired).toBe(true);
    // The licence endpoint still works so the app can show the "please verify" screen.
    expect((await api(ctx, unverified.token, '/v1/licence')).status).toBe(200);
    await ctx.close();
  });
});

describe('public endpoints', () => {
  it('GET /v1/app-config needs no login and reflects support, maintenance, legal version and switches', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const before = await ctx.app.request('/v1/app-config');
    expect(before.status).toBe(200);
    expect(before.headers.get('cache-control')).toContain('max-age');
    expect(await json(before)).toEqual({
      registrationOpen: true,
      emailVerificationRequired: false,
      maintenance: { active: false, messageEn: '', messageAr: '' },
      support: { whatsapp: '', email: '', helpEn: '', helpAr: '', chat: DEFAULT_SUPPORT_CHAT },
      legalVersion: 1,
      globalFeatures: { ocr: true, htmlExport: true, templates: true, backup: true, driveBackup: true, journey: true, patientPage: true, teams: false, cycle: true, portfolio: true, portfolioIndexable: false, syncNotes: false },
      engagement: DEFAULT_ENGAGEMENT_SETTINGS,
      pulseEveryMs: 20_000,
      // No Google client id is configured in the test setup: Drive backup is not set up on this server.
      driveClientId: null,
      // no AI reader is set up in the test setup, so the screenshot cannot be read on the server: the app shows the typed flow
      paymentsRead: false,
    });
    await put(ctx, owner.token, 'maintenance', { active: true, messageEn: 'Upgrading', messageAr: 'ترقية' });
    await put(ctx, owner.token, 'support', { whatsapp: '01000000009', email: 'help@casecapture.app', helpEn: 'FAQ', helpAr: 'أسئلة' });
    await put(ctx, owner.token, 'legal', { termsEn: 'T', termsAr: 'ت', privacyEn: 'P', privacyAr: 'خ' });
    const after = await json(await ctx.app.request('/v1/app-config'));
    expect(after.maintenance).toEqual({ active: true, messageEn: 'Upgrading', messageAr: 'ترقية' });
    expect(after.support).toEqual({ whatsapp: '+201000000009', email: 'help@casecapture.app', helpEn: 'FAQ', helpAr: 'أسئلة', chat: DEFAULT_SUPPORT_CHAT });
    expect(after.legalVersion).toBe(2);
    await ctx.close();
  });

  it('GET /v1/legal/:doc serves terms and privacy in both languages with the version', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    await put(ctx, owner.token, 'legal', { termsEn: 'Terms EN', termsAr: 'Terms AR', privacyEn: 'Privacy EN', privacyAr: 'Privacy AR' });
    expect(await json(await ctx.app.request('/v1/legal/terms'))).toEqual({ en: 'Terms EN', ar: 'Terms AR', version: 2 });
    expect(await json(await ctx.app.request('/v1/legal/privacy'))).toEqual({ en: 'Privacy EN', ar: 'Privacy AR', version: 2 });
    expect((await ctx.app.request('/v1/legal/cookies')).status).toBe(404);
    await ctx.close();
  });
});

describe('payment QR image', () => {
  it('upload stores the image, publishes it, and a new upload replaces (and deletes) the old one', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const res = await uploadQr(ctx, owner.token, PNG_BYTES);
    expect(res.status).toBe(201);
    const first = await json(res);
    expect(first.url).toBe(`/v1/public/files/${first.fileId}`);
    expect(first.settings.instapay).toMatchObject({ qrFileId: first.fileId, qrUrl: first.url });

    // Public: no login, right type, safe headers, allowed to be shown from the web app's origin.
    const img = await ctx.app.request(first.url);
    expect(img.status).toBe(200);
    expect(img.headers.get('content-type')).toBe('image/png');
    expect(img.headers.get('x-content-type-options')).toBe('nosniff');
    expect(img.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect([...new Uint8Array(await img.arrayBuffer())]).toEqual([...PNG_BYTES]);
    const plans = await json(await ctx.app.request('/v1/plans'));
    expect(plans.payment.instapay.qrUrl).toBe(first.url);
    expect((await json(await api(ctx, owner.token, '/v1/admin/settings'))).payments.instapay.qrFileId).toBe(first.fileId);
    expect(ctx.storage.files.size).toBe(1);

    // Replace with a JPEG.
    const second = await json(await uploadQr(ctx, owner.token, JPEG_BYTES, 'qr.jpg'));
    expect(second.fileId).not.toBe(first.fileId);
    expect((await ctx.app.request(second.url)).headers.get('content-type')).toBe('image/jpeg');
    expect((await ctx.app.request(first.url)).status).toBe(404);
    expect(ctx.storage.files.size).toBe(1);
    expect(await ctx.db.select().from(files)).toHaveLength(1);

    // Removing it through the payments settings deletes the file too.
    const s = await json(await api(ctx, owner.token, '/v1/admin/settings'));
    await put(ctx, owner.token, 'payments', { ...s.payments, instapay: { ipa: s.payments.instapay.ipa, link: s.payments.instapay.link, holder: s.payments.instapay.holder, qrFileId: null } });
    expect((await ctx.app.request(second.url)).status).toBe(404);
    expect(ctx.storage.files.size).toBe(0);
    expect(await ctx.db.select().from(files)).toHaveLength(0);
    expect((await json(await ctx.app.request('/v1/plans'))).payment.instapay.qrUrl).toBeNull();

    const audited = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'settings.update'));
    expect(audited.length).toBe(3);
    await ctx.close();
  });

  it('checks the real file type and size, and who is asking', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const support = await makeUser(ctx, 'support');
    const viewer = await makeUser(ctx, 'viewer');

    expect((await uploadQr(ctx, support.token, PNG_BYTES)).status).toBe(403);
    expect((await uploadQr(ctx, viewer.token, PNG_BYTES)).status).toBe(403);
    expect((await ctx.app.request('/v1/admin/settings/payments/qr', { method: 'POST', body: new FormData() })).status).toBe(401);

    const pdf = await uploadQr(ctx, owner.token, PDF_BYTES, 'qr.png');
    expect(pdf.status).toBe(422);
    expect((await json(pdf)).error.fields).toContainEqual({ path: 'file', code: 'file_type_invalid' });
    const text = await uploadQr(ctx, owner.token, new TextEncoder().encode('<svg onload=alert(1)>'), 'qr.png');
    expect(text.status).toBe(422);
    const none = await uploadQr(ctx, owner.token, null);
    expect(none.status).toBe(422);
    expect((await json(none)).error.fields).toContainEqual({ path: 'file', code: 'file_required' });
    expect((await uploadQr(ctx, owner.token, PNG_BYTES, 'qr.png', 'image')).status).toBe(422); // wrong field name
    expect((await uploadQr(ctx, owner.token, new Uint8Array(0))).status).toBe(422);

    const big = new Uint8Array(2 * 1024 * 1024 + 1);
    big.set(PNG_BYTES);
    const tooBig = await uploadQr(ctx, owner.token, big);
    expect(tooBig.status).toBe(413);
    expect((await json(tooBig)).error.code).toBe('file_too_large');
    const atLimit = new Uint8Array(2 * 1024 * 1024);
    atLimit.set(PNG_BYTES);
    expect((await uploadQr(ctx, owner.token, atLimit)).status).toBe(201);

    const asJson = await api(ctx, owner.token, '/v1/admin/settings/payments/qr', { body: {} });
    expect(asJson.status).toBe(415);
    expect(ctx.storage.files.size).toBe(1); // failed uploads left nothing behind
    await ctx.close();
  });

  it('only QR images are public: receipts and unknown ids answer 404', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const d = await makeUser(ctx, 'user');
    await submitPlanRequest(ctx, d.token);
    const [receipt] = await ctx.db.select().from(files);
    expect(receipt!.purpose).toBe('receipt');
    expect((await ctx.app.request(`/v1/public/files/${receipt!.id}`)).status).toBe(404);
    expect((await ctx.app.request(`/v1/public/files/${randomUUID()}`)).status).toBe(404);
    expect((await ctx.app.request('/v1/public/files/not-a-uuid')).status).toBe(404);
    // The receipt is still reachable the private way.
    expect((await api(ctx, owner.token, `/v1/payment-requests/${(await json(await api(ctx, owner.token, '/v1/admin/payment-requests'))).items[0].id}/receipt`)).status).toBe(200);
    await syncEvents(ctx, d.token, []);
    await ctx.close();
  });
});
