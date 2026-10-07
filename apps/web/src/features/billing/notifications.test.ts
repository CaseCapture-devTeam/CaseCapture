import { describe, expect, it, vi } from 'vitest';
import type { NotificationDto } from '@casecapture/shared';
import { changesEntitlement } from './logic';
import { createNotificationHandler, notificationText } from './notifications';

const n = (id: string, type: NotificationDto['type'], over: Partial<NotificationDto> = {}): NotificationDto => ({
  id,
  type,
  data: {},
  readAt: null,
  createdAt: `2026-10-01T00:00:0${id.length}.000Z`,
  ...over,
});

function setup() {
  const seen = new Set<string>();
  const deps = {
    seen: { has: (id: string) => seen.has(id), add: (ids: string[]) => ids.forEach((i) => seen.add(i)) },
    refreshSession: vi.fn(async () => undefined),
    refreshBilling: vi.fn(async () => undefined),
    announce: vi.fn(),
  };
  return { deps, handle: createNotificationHandler(deps) };
}

describe('when notifications arrive', () => {
  it('an approval refreshes the licence and the plan screens, and shows a message', async () => {
    const { deps, handle } = setup();
    expect(await handle([n('a', 'payment_approved')])).toBe(1);
    expect(deps.refreshSession).toHaveBeenCalledTimes(1);
    expect(deps.refreshBilling).toHaveBeenCalledTimes(1);
    expect(deps.announce).toHaveBeenCalledTimes(1);
  });

  it('a rejection shows a message but does not touch the licence', async () => {
    const { deps, handle } = setup();
    await handle([n('a', 'payment_rejected')]);
    expect(deps.announce).toHaveBeenCalledTimes(1);
    expect(deps.refreshSession).not.toHaveBeenCalled();
  });

  it('the same notification (sync sends unread ones again and again) is handled only once', async () => {
    const { deps, handle } = setup();
    await handle([n('a', 'payment_approved')]);
    expect(await handle([n('a', 'payment_approved')])).toBe(0);
    expect(deps.refreshSession).toHaveBeenCalledTimes(1);
    expect(deps.announce).toHaveBeenCalledTimes(1);
  });

  it('two overlapping calls (sync and the bell) do not double up', async () => {
    const { deps, handle } = setup();
    await Promise.all([handle([n('a', 'payment_approved')]), handle([n('a', 'payment_approved')])]);
    expect(deps.refreshSession).toHaveBeenCalledTimes(1);
  });

  it('already-read notifications are ignored', async () => {
    const { deps, handle } = setup();
    expect(await handle([n('a', 'payment_approved', { readAt: '2026-10-01T01:00:00Z' })])).toBe(0);
    expect(deps.refreshSession).not.toHaveBeenCalled();
  });

  it('never buries the screen: at most the two newest messages, but every approval still refreshes once', async () => {
    const { deps, handle } = setup();
    await handle([n('a', 'payment_rejected'), n('bb', 'payment_approved'), n('ccc', 'payment_approved')]);
    expect(deps.announce).toHaveBeenCalledTimes(2);
    expect(deps.refreshSession).toHaveBeenCalledTimes(1);
  });

  it('a failing refresh does not break the handler', async () => {
    const { deps, handle } = setup();
    deps.refreshSession.mockRejectedValueOnce(new Error('offline'));
    await expect(handle([n('a', 'payment_approved')])).resolves.toBe(1);
    expect(deps.refreshBilling).toHaveBeenCalled();
  });
});

describe('notificationText()', () => {
  // A stand-in for i18next's t(): shows the key and the values it was given.
  const t = ((key: string, o?: Record<string, unknown>) => `${key}${o ? ':' + JSON.stringify(o) : ''}`) as never;

  it('approved plan → "active until {date}"', () => {
    const r = notificationText({ type: 'payment_approved', data: { kind: 'plan', name: { en: 'Pro', ar: 'برو' }, endsAt: '2026-11-01T00:00:00Z' } }, t, 'en');
    expect(r.title).toContain('notice.planActive');
    expect(r.title).toContain('"name":"Pro"');
  });
  it('early renewal → "renewed and active now" with the new cases in the body', () => {
    const data = { kind: 'plan', name: { en: 'Monthly', ar: 'شهري' }, endsAt: '2026-11-01T00:00:00Z', scheduled: false, renewedEarly: true, monthlyCases: 15 };
    const r = notificationText({ type: 'payment_approved', data }, t, 'en');
    expect(r.title).toBe('notice.planRenewedNow:{"name":"Monthly"}');
    expect(r.body).toContain('notice.planRenewedBody');
    expect(r.body).toContain('"count":15');
    expect(notificationText({ type: 'payment_approved', data: { ...data, monthlyCases: null } }, t, 'en').body).toContain('notice.planRenewedBodyUnlimited');
  });
  it('queued renewal keeps its own wording', () => {
    const r = notificationText({ type: 'payment_approved', data: { kind: 'plan', name: { en: 'Monthly', ar: 'شهري' }, scheduled: true, startsAt: '2026-10-30T00:00:00Z', endsAt: '2026-11-29T00:00:00Z', renewedEarly: false } }, t, 'en');
    expect(r.title).toMatch(/^notice.planScheduled:/);
  });
  it('a queued renewal that also starts when the current cases run out says so; one that cannot (a long tail of extra days) names the date only', () => {
    const data = { kind: 'plan', name: { en: 'Monthly', ar: 'شهري' }, scheduled: true, startsAt: '2026-10-30T00:00:00Z', endsAt: '2026-11-29T00:00:00Z', renewedEarly: false };
    expect(notificationText({ type: 'payment_approved', data: { ...data, startsWhenUsedUp: true } }, t, 'en').title).toMatch(/^notice.planScheduledEarly:/);
    expect(notificationText({ type: 'payment_approved', data: { ...data, startsWhenUsedUp: false } }, t, 'en').title).toMatch(/^notice.planScheduled:/);
    expect(notificationText({ type: 'payment_approved', data }, t, 'en').title).toMatch(/^notice.planScheduled:/); // a notice saved before this existed
  });
  it('approved pack → "+5 cases added"', () => {
    const r = notificationText({ type: 'payment_approved', data: { kind: 'pack', cases: 5 } }, t, 'en');
    expect(r.title).toBe('notice.packAdded:{"count":5}');
  });
  it('rejected → the reason goes in the body', () => {
    const r = notificationText({ type: 'payment_rejected', data: { name: { en: 'Pro', ar: 'برو' }, note: 'Amount did not match' } }, t, 'en');
    expect(r.body).toBe('Amount did not match');
  });
});

describe('the "you were added to the console" notice', () => {
  it('names the role in English and Arabic, and falls back to a plain sentence for an unknown role', async () => {
    const { default: i18n } = await import('@/i18n');
    const notice = (role: string) => ({ type: 'team_promoted' as const, data: { role } });
    await i18n.changeLanguage('en');
    expect(notificationText(notice('support'), i18n.t.bind(i18n) as never, 'en').title).toBe('You were added to the CaseCapture console as Support');
    expect(notificationText(notice('support'), i18n.t.bind(i18n) as never, 'en').body).toContain('two-step login');
    expect(notificationText(notice('nonsense'), i18n.t.bind(i18n) as never, 'en').title).toBe('You were added to the CaseCapture console');
    await i18n.changeLanguage('ar');
    expect(notificationText(notice('support'), i18n.t.bind(i18n) as never, 'ar').title).toBe('تمت إضافتك إلى لوحة تحكم CaseCapture بدور الدعم');
    await i18n.changeLanguage('en');
  });
});

describe('the "a colleague named you specialist" notice', () => {
  const notice = (data: Record<string, unknown>) => ({ type: 'stage_specialist' as const, data });
  const say = async (lang: 'en' | 'ar', data: Record<string, unknown>) => {
    const { default: i18n } = await import('@/i18n');
    await i18n.changeLanguage(lang);
    const out = notificationText(notice(data), i18n.t.bind(i18n) as never, lang);
    await i18n.changeLanguage('en');
    return out;
  };

  it('English: "Dr {{name}} named you specialist for the {{stage}} stage of a case. Case sharing is coming soon."', async () => {
    expect(await say('en', { fromName: 'Mona Adel', stageTitle: 'Orthodontics' })).toEqual({
      title: 'Dr Mona Adel named you specialist for the Orthodontics stage of a case. Case sharing is coming soon.',
      body: '',
    });
  });

  it('never doubles the title: a name that already starts with Dr or د. is printed once', async () => {
    expect((await say('en', { fromName: 'Dr Mona Adel', stageTitle: 'Endodontics' })).title).toBe('Dr Mona Adel named you specialist for the Endodontics stage of a case. Case sharing is coming soon.');
    expect((await say('en', { fromName: 'Dr. Mona Adel', stageTitle: 'Endodontics' })).title).toMatch(/^Dr Mona Adel named you/);
    expect((await say('ar', { fromName: 'د. منى عادل', stageTitle: 'تقويم' })).title).toBe('د. منى عادل اختارك أخصائيًا لمرحلة تقويم في إحدى الحالات. مشاركة الحالات قادمة قريبًا.');
    expect((await say('ar', { fromName: 'Dr Mona Adel', stageTitle: 'Endodontics' })).title).toMatch(/^د\. Mona Adel اختارك/);
  });

  it('Arabic: natural wording with the name and the stage', async () => {
    expect(await say('ar', { fromName: 'منى عادل', stageTitle: 'تقويم الأسنان' })).toEqual({
      title: 'د. منى عادل اختارك أخصائيًا لمرحلة تقويم الأسنان في إحدى الحالات. مشاركة الحالات قادمة قريبًا.',
      body: '',
    });
  });

  it('a notice with no name or no stage still reads well; nothing else in the data is ever shown', async () => {
    expect((await say('en', { stageTitle: 'Surgery' })).title).toBe('A colleague named you specialist for the Surgery stage of a case. Case sharing is coming soon.');
    expect((await say('en', { fromName: 'Mona' })).title).toBe('Dr Mona named you specialist for the treatment stage of a case. Case sharing is coming soon.');
    expect((await say('ar', { fromName: 'منى' })).title).toContain('لمرحلة العلاج');
    const leaky = await say('en', { fromName: 'Mona', stageTitle: 'Surgery', actorId: 'secret-id', patient: 'Ahmed Ali' });
    expect(JSON.stringify(leaky)).not.toMatch(/secret-id|Ahmed/);
  });

  it('is a plain notice: it does not touch the licence', () => {
    expect(changesEntitlement({ type: 'stage_specialist' })).toBe(false);
  });
});

describe('a team case notice (neutral wording until the team screens word each one)', () => {
  const say = async (lang: 'en' | 'ar', type: 'shared_joined' | 'shared_activity', data: Record<string, unknown>) => {
    const { default: i18n } = await import('@/i18n');
    await i18n.changeLanguage(lang);
    const out = notificationText({ type, data }, i18n.t.bind(i18n) as never, lang);
    await i18n.changeLanguage('en');
    return out;
  };

  it('reads well with and without a name, in both languages, and shows nothing else from the data', async () => {
    expect(await say('en', 'shared_joined', { teamCaseId: 'AbCd_fGh-JkLmNoP', fromName: 'Mona Adel' })).toEqual({ title: 'Dr Mona Adel: news on a case you share', body: '' });
    expect((await say('en', 'shared_activity', {})).title).toBe('News on a case you share');
    expect((await say('ar', 'shared_activity', { fromName: 'منى' })).title).toBe('د. منى: جديد في حالة مشتركة');
    expect((await say('ar', 'shared_joined', {})).title).toBe('جديد في حالة مشتركة');
    expect(JSON.stringify(await say('en', 'shared_joined', { fromName: 'Mona', patient: 'Ahmed Ali' }))).not.toMatch(/Ahmed/);
  });
});

describe('the invite reward notice follows the trigger', () => {
  const inviter = (trigger?: string) => ({ type: 'referral_reward' as const, data: { role: 'inviter', credits: 2, amount: 2000, ...(trigger ? { trigger } : {}) } });
  const t = ((key: string, opts?: Record<string, unknown>) => `${key}|${opts?.cases ?? ''}`) as never;

  it('uses the wording of the trigger that paid; an old notice (no trigger) is the first-export wording', () => {
    expect(notificationText(inviter('register'), t, 'en').title).toMatch(/^invite\.rewardInviter_register\|/);
    expect(notificationText(inviter('first_export'), t, 'en').title).toMatch(/^invite\.rewardInviter_first_export\|/);
    expect(notificationText(inviter('first_payment'), t, 'en').title).toMatch(/^invite\.rewardInviter_first_payment\|/);
    expect(notificationText(inviter(), t, 'en').title).toMatch(/^invite\.rewardInviter_first_export\|/);
    expect(notificationText({ type: 'referral_reward', data: { role: 'invitee', credits: 1, amount: 1000, trigger: 'register' } }, t, 'en').title).toMatch(/^invite\.rewardInvitee\|/);
  });
});

describe('the invite reward notice, real words', () => {
  it('English and Arabic, one line per trigger', async () => {
    const { default: i18n } = await import('@/i18n');
    for (const [lang, expected] of [
      ['en', { register: 'Your colleague registered. You got 2 free cases!', first_export: 'Your colleague exported their first case. You got 2 free cases!', first_payment: 'Your colleague made their first payment. You got 2 free cases!' }],
      ['ar', { register: 'سجّل زميلك. حصلت على', first_export: 'صدّر زميلك أول حالة له. حصلت على', first_payment: 'دفع زميلك أول دفعة. حصلت على' }],
    ] as const) {
      await i18n.changeLanguage(lang);
      for (const trigger of ['register', 'first_export', 'first_payment'] as const) {
        const text = notificationText({ type: 'referral_reward', data: { role: 'inviter', credits: 2, amount: 2000, trigger } }, i18n.t.bind(i18n) as never, lang).title;
        if (lang === 'en') expect(text).toBe(expected[trigger]);
        else expect(text.startsWith(expected[trigger])).toBe(true);
      }
    }
    await i18n.changeLanguage('en');
  });
});
