// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { AUTOPILOT_KEYS, AUTOPILOT_TEMPLATES, type AutopilotRuleDto } from '@casecapture/shared';
import { buildRulePatch, previewRule, ruleFormChanged, ruleFormFrom, ruleFormFromTemplate, ruleGiftCost } from './autopilotLogic';

const dto = (over: Partial<AutopilotRuleDto> = {}): AutopilotRuleDto => ({
  key: 'trial_finished',
  enabled: false,
  builtinId: 'trial_used_up_unpaid',
  content: AUTOPILOT_TEMPLATES.trial_finished.content,
  cooldownDays: 7,
  giftCredits: 0,
  monthlyGiftCap: null,
  needsInvites: false,
  audienceCount: 3,
  stats: { delivered: 0, seen: 0, clicked: 0, dismissed: 0, gifted: 0, giftTotal: 0 },
  isDefault: true,
  updatedAt: '2026-10-02T00:00:00.000Z',
  ...over,
});

describe('Autopilot rule form', () => {
  it('starts from the rule and goes back to the template: text, button and cooldown, no gift', () => {
    for (const key of AUTOPILOT_KEYS) {
      const t = AUTOPILOT_TEMPLATES[key];
      const f = ruleFormFromTemplate(key);
      expect(f.titleEn).toBe(t.content.titleEn);
      expect(f.ctaKind).toBe(t.content.cta?.kind ?? 'none');
      expect(f.cooldownDays).toBe(String(t.cooldownDays));
      expect(f.giftCredits).toBe('0');
      expect(f.monthlyGiftCap).toBe('');
      expect(buildRulePatch(f, { isOwner: true }).ok, key).toBe(true);
    }
    const f = ruleFormFrom(dto({ giftCredits: 2, monthlyGiftCap: 10, cooldownDays: 14 }));
    expect(f).toMatchObject({ giftCredits: '2', monthlyGiftCap: '10', cooldownDays: '14' });
    expect(ruleFormChanged(f, ruleFormFrom(dto({ giftCredits: 2, monthlyGiftCap: 10, cooldownDays: 14 })))).toBe(false);
    expect(ruleFormChanged({ ...f, titleEn: 'x' }, f)).toBe(true);
  });

  it('builds a PATCH body; only the owner\'s body mentions the gift', () => {
    const f = ruleFormFromTemplate('one_credit_left');
    const other = buildRulePatch(f, { isOwner: false });
    expect(other.ok).toBe(true);
    if (other.ok) expect(Object.keys(other.body).sort()).toEqual(['content', 'cooldownDays']);
    const owner = buildRulePatch({ ...f, giftCredits: '2', monthlyGiftCap: '5' }, { isOwner: true });
    expect(owner.ok).toBe(true);
    if (owner.ok) expect(owner.body).toMatchObject({ giftCredits: 2, monthlyGiftCap: 5, cooldownDays: 14 });
    // someone who is not the owner cannot smuggle a gift in through the form
    const sneaky = buildRulePatch({ ...f, giftCredits: '5', monthlyGiftCap: '5' }, { isOwner: false });
    if (sneaky.ok) expect(sneaky.body).not.toHaveProperty('giftCredits');
  });

  it('says what is wrong with the server\'s own codes', () => {
    const f = ruleFormFromTemplate('trial_finished');
    const errs = (over: Partial<typeof f>, isOwner = true) => {
      const r = buildRulePatch({ ...f, ...over }, { isOwner });
      return r.ok ? {} : r.errors;
    };
    expect(errs({ titleEn: '' })['content.titleEn']).toBe('title_invalid');
    expect(errs({ bodyAr: '' })['content.bodyAr']).toBe('body_invalid');
    expect(errs({ cooldownDays: '0' }).cooldownDays).toBe('cooldown_invalid');
    expect(errs({ cooldownDays: '400' }).cooldownDays).toBe('cooldown_invalid');
    expect(errs({ cooldownDays: 'x' }).cooldownDays).toBe('cooldown_invalid');
    expect(errs({ giftCredits: '1' }).monthlyGiftCap).toBe('cap_required');
    expect(errs({ giftCredits: '21', monthlyGiftCap: '5' }).giftCredits).toBe('gift_invalid');
    expect(errs({ giftCredits: '0', monthlyGiftCap: '5' }).monthlyGiftCap).toBe('cap_not_allowed');
    expect(errs({ giftCredits: '1', monthlyGiftCap: '0' }).monthlyGiftCap).toBe('cap_invalid');
    // a person who is not the owner is not asked about gifts at all
    expect(errs({ giftCredits: 'junk', monthlyGiftCap: 'junk' }, false)).toEqual({});
  });

  it('the gift cost: per dentist and the most per month', () => {
    expect(ruleGiftCost({ giftCredits: '2', monthlyGiftCap: '50' }, 1000)).toEqual({ credits: 2, perDentist: 2000, cap: 50, monthlyMax: 100_000 });
    expect(ruleGiftCost({ giftCredits: '0', monthlyGiftCap: '50' }, 1000)).toBeNull();
    expect(ruleGiftCost({ giftCredits: '2', monthlyGiftCap: '' }, 1000)).toBeNull();
    expect(ruleGiftCost({ giftCredits: '2', monthlyGiftCap: '50' }, 0)).toBeNull();
  });

  it('the live preview shows the form as the dentist\'s app would, with the gift when there is one', () => {
    const f = { ...ruleFormFromTemplate('trial_finished'), giftCredits: '2', monthlyGiftCap: '5', titleEn: '' };
    const p = previewRule(f, { title: 'Your title', body: 'Your message' });
    expect(p).toMatchObject({ display: 'popup', title: { en: 'Your title', ar: 'انتهت حالاتك المجانية' }, cta: { kind: 'recharge' }, gift: { credits: 2 } });
    expect(previewRule(ruleFormFromTemplate('plan_ending_3d'), { title: 'x', body: 'y' }).gift).toBeNull();
  });
});
