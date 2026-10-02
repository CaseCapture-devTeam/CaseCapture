import { describe, expect, it } from 'vitest';
import {
  AUTOPILOT_KEYS,
  AUTOPILOT_TEMPLATES,
  DEFAULT_WHATSAPP_TEMPLATES,
  WHATSAPP_ONLY_BUILTINS,
  WHATSAPP_VARIABLES,
  autopilotPatchSchema,
  autopilotProblems,
  isWhatsappOnlyBuiltin,
  messagingSettingsSchema,
  renderWhatsappTemplate,
  templateVariables,
  unknownVariables,
  whatsappTemplateSchema,
  type WhatsappVars,
} from './autopilot.js';
import { campaignContentSchema } from './campaigns.js';
import { OPPORTUNITY_IDS } from './insights.js';
import { ruleIssues } from './segments.js';
import { whatsappUrl } from './support.js';

const VARS: WhatsappVars = { name: 'Dr Mona Ali', firstName: 'Mona', casesLeft: '3', planEnds: '2026-10-09', inviteLink: 'https://app.example.com/register?ref=ABC' };

describe('Autopilot templates', () => {
  it('there is one for each of the five in-app reasons, and none for the two groups that do not open the app', () => {
    expect([...AUTOPILOT_KEYS]).toEqual(['trial_finished', 'plan_ending_3d', 'one_credit_left', 'first_export_invite', 'would_save_on_monthly']);
    expect([...WHATSAPP_ONLY_BUILTINS]).toEqual(['quiet_14d', 'never_created_case']);
    for (const t of Object.values(AUTOPILOT_TEMPLATES)) expect(t.audience.builtinId, t.key).not.toSatisfy(isWhatsappOnlyBuiltin);
    expect(isWhatsappOnlyBuiltin('quiet_14d')).toBe(true);
    expect(isWhatsappOnlyBuiltin('one_credit_left')).toBe(false);
    expect(isWhatsappOnlyBuiltin(null)).toBe(false);
  });

  it('every template has valid English and Arabic text, a valid audience and an allowed button', () => {
    for (const t of Object.values(AUTOPILOT_TEMPLATES)) {
      expect(campaignContentSchema.safeParse(t.content).success, t.key).toBe(true);
      if (t.audience.builtinId) expect(OPPORTUNITY_IDS).toContain(t.audience.builtinId);
      else expect(ruleIssues(t.audience.rule), t.key).toEqual([]);
      expect(autopilotProblems({ content: t.content, cooldownDays: t.cooldownDays, giftCredits: 0, monthlyGiftCap: null }), t.key).toEqual([]);
      expect(t.content.titleAr).toMatch(/[؀-ۿ]/);
    }
    expect(AUTOPILOT_TEMPLATES.trial_finished.content.cta?.kind).toBe('recharge');
    expect(AUTOPILOT_TEMPLATES.plan_ending_3d.content.cta?.kind).toBe('plans');
    expect(AUTOPILOT_TEMPLATES.one_credit_left.content.cta?.kind).toBe('recharge');
    expect(AUTOPILOT_TEMPLATES.first_export_invite.content.cta?.kind).toBe('invite');
    expect(AUTOPILOT_TEMPLATES.would_save_on_monthly.content.cta?.kind).toBe('plans');
  });

  it('a gift needs a monthly cap, and a cap needs a gift; a rule cannot carry a free link', () => {
    const base = { content: AUTOPILOT_TEMPLATES.trial_finished.content, cooldownDays: 7 };
    expect(autopilotProblems({ ...base, giftCredits: 1, monthlyGiftCap: null })).toEqual([{ path: 'monthlyGiftCap', code: 'cap_required' }]);
    expect(autopilotProblems({ ...base, giftCredits: 0, monthlyGiftCap: 5 })).toEqual([{ path: 'monthlyGiftCap', code: 'cap_not_allowed' }]);
    expect(autopilotProblems({ ...base, giftCredits: 2, monthlyGiftCap: 5 })).toEqual([]);
    const link = { ...base.content, cta: { kind: 'link' as const, labelEn: 'Go', labelAr: 'اذهب', url: 'https://example.com' } };
    expect(autopilotProblems({ content: link, cooldownDays: 7, giftCredits: 0, monthlyGiftCap: null })).toEqual([{ path: 'content.cta.kind', code: 'cta_invalid' }]);
  });

  it('the patch body: at least one field, sane ranges, no unknown fields', () => {
    expect(autopilotPatchSchema.safeParse({}).success).toBe(false);
    expect(autopilotPatchSchema.safeParse({ enabled: true }).success).toBe(true);
    expect(autopilotPatchSchema.safeParse({ cooldownDays: 0 }).success).toBe(false);
    expect(autopilotPatchSchema.safeParse({ cooldownDays: 366 }).success).toBe(false);
    expect(autopilotPatchSchema.safeParse({ giftCredits: 21 }).success).toBe(false);
    expect(autopilotPatchSchema.safeParse({ giftCredits: 1, monthlyGiftCap: 50 }).success).toBe(true);
    expect(autopilotPatchSchema.safeParse({ enabled: true, key: 'x' }).success).toBe(false);
  });

  it('the frequency limits: whole numbers in range', () => {
    expect(messagingSettingsSchema.safeParse({ frequencyHours: 24, maxPopups: 1, maxBanners: 1, whatsappRecentDays: 7 }).success).toBe(true);
    expect(messagingSettingsSchema.safeParse({ frequencyHours: 0, maxPopups: 1, maxBanners: 1, whatsappRecentDays: 7 }).success).toBe(false);
    expect(messagingSettingsSchema.safeParse({ frequencyHours: 24, maxPopups: 6, maxBanners: 1, whatsappRecentDays: 7 }).success).toBe(false);
    expect(messagingSettingsSchema.safeParse({ frequencyHours: 24, maxPopups: 1, maxBanners: 1 }).success).toBe(false);
  });
});

describe('WhatsApp message templates', () => {
  it('fills in the whitelisted variables, also with spaces inside the braces', () => {
    expect(renderWhatsappTemplate('Hello Dr {{firstName}} ({{ name }}): {{casesLeft}} cases, plan ends {{planEnds}}. {{inviteLink}}', VARS)).toBe(
      'Hello Dr Mona (Dr Mona Ali): 3 cases, plan ends 2026-10-09. https://app.example.com/register?ref=ABC',
    );
    expect(WHATSAPP_VARIABLES).toEqual(['name', 'firstName', 'casesLeft', 'planEnds', 'inviteLink']);
  });

  it('lists the variables a template uses, and refuses unknown ones', () => {
    expect(templateVariables('{{name}} and {{ firstName }} and {{nope}}')).toEqual(['name', 'firstName', 'nope']);
    expect(unknownVariables('{{name}} {{nope}} {{nope}} {{ other }}')).toEqual(['nope', 'other']);
    expect(unknownVariables('no variables here')).toEqual([]);
    const input = { templateEn: 'Hi {{firstName}}', templateAr: 'مرحبا {{firstName}}', language: 'ar' as const };
    expect(whatsappTemplateSchema.safeParse(input).success).toBe(true);
    const bad = whatsappTemplateSchema.safeParse({ ...input, templateEn: 'Hi {{surname}}' });
    expect(bad.success).toBe(false);
    expect(bad.error!.issues[0]!.message).toBe('template_unknown_variable');
    expect(whatsappTemplateSchema.safeParse({ ...input, templateAr: '' }).success).toBe(false);
    expect(whatsappTemplateSchema.safeParse({ ...input, templateEn: 'x'.repeat(801) }).success).toBe(false);
    expect(whatsappTemplateSchema.safeParse({ ...input, language: 'fr' }).success).toBe(false);
  });

  it('an unknown or empty variable is left as written (the editor refuses to save it), never turned into code', () => {
    expect(renderWhatsappTemplate('Hi {{constructor}} {{__proto__}}', VARS)).toBe('Hi {{constructor}} {{__proto__}}');
    expect(renderWhatsappTemplate('Plan: {{planEnds}}', { ...VARS, planEnds: '' })).toBe('Plan:');
  });

  it('Arabic text and a link survive the trip into a wa.me address', () => {
    const text = renderWhatsappTemplate(DEFAULT_WHATSAPP_TEMPLATES.plan_ends_7d!.ar, { ...VARS, firstName: 'منى' });
    expect(text).toContain('مرحبًا دكتور منى');
    const url = whatsappUrl('+201001234567', text);
    expect(url.startsWith('https://wa.me/201001234567?text=')).toBe(true);
    expect(url).not.toMatch(/[؀-ۿ ]/); // everything is percent-encoded
    expect(decodeURIComponent(url.split('?text=')[1]!)).toBe(text);
    const withLink = renderWhatsappTemplate('Join: {{inviteLink}}', VARS);
    expect(decodeURIComponent(whatsappUrl('01001234567', withLink).split('?text=')[1]!)).toBe('Join: https://app.example.com/register?ref=ABC');
    expect(whatsappUrl('+20 100 123 4567')).toBe('https://wa.me/201001234567');
  });

  it('every default template uses only whitelisted variables', () => {
    for (const [key, t] of Object.entries(DEFAULT_WHATSAPP_TEMPLATES)) {
      expect(unknownVariables(t.en), key).toEqual([]);
      expect(unknownVariables(t.ar), key).toEqual([]);
    }
  });
});
