import { describe, expect, it, vi } from 'vitest';
import type { NotificationDto } from '@casecapture/shared';
import { changesEntitlement, describeNotification, noticeTarget } from './logic';
import { createNotificationHandler, notificationText, sharedNoticeText } from './notifications';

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

  it('the sharer reward and "a colleague joined" arriving together pop up as ONE message (the reward); alone, "a colleague joined" still pops up', async () => {
    const { deps, handle } = setup();
    const at = '2026-10-01T10:00:00.000Z';
    const reward = n('rw', 'referral_reward', { data: { role: 'sharer', credits: 1, amount: 2000, trigger: 'first_export' }, createdAt: at });
    expect(await handle([n('j', 'share_signup', { createdAt: at }), reward])).toBe(2);
    expect(deps.announce).toHaveBeenCalledTimes(1);
    expect(deps.announce.mock.calls[0]![0]).toMatchObject({ type: 'referral_reward' });
    const other = setup();
    await other.handle([n('j2', 'share_signup')]);
    expect(other.deps.announce).toHaveBeenCalledTimes(1);
    // an inviter's reward does not hide a share notice (they are about different colleagues)
    const mixed = setup();
    await mixed.handle([n('j3', 'share_signup'), n('rw3', 'referral_reward', { data: { role: 'inviter', credits: 2, amount: 4000, trigger: 'first_export' } })]);
    expect(mixed.deps.announce).toHaveBeenCalledTimes(2);
  });

  it('an offline batch with a reward for one colleague does not hide another colleague’s "joined" pop-up', async () => {
    const { deps, handle } = setup();
    const joinedA = n('a', 'share_signup', { createdAt: '2026-10-01T09:00:00.000Z' });
    const joinedB = n('jb', 'share_signup', { createdAt: '2026-10-01T10:00:00.000Z' });
    const rewardB = n('rwb', 'referral_reward', {
      data: { role: 'sharer', credits: 1, amount: 2000, trigger: 'first_export' },
      createdAt: '2026-10-01T10:00:00.000Z',
    });
    expect(await handle([joinedA, joinedB, rewardB])).toBe(3);
    expect(deps.announce).toHaveBeenCalledTimes(2);
    expect(deps.announce.mock.calls.map(([x]) => x.id).sort()).toEqual(['a', 'rwb']);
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

describe('a team case notice', () => {
  const ID = 'AbCd_fGh-JkLmNoP';
  type SharedType = 'shared_joined' | 'shared_activity' | 'shared_removed' | 'shared_invited' | 'shared_turn' | 'shared_mention' | 'shared_suggested';
  // The wording never goes through i18n: a t that throws proves it.
  const noT = (() => {
    throw new Error('the team notices do not use t');
  }) as never;
  const say = (lang: 'en' | 'ar', type: SharedType, data: Record<string, unknown>) => notificationText({ type, data }, noT, lang);

  it('words the round-7 notices (your turn, a mention, a suggested colleague), in both languages', () => {
    expect(say('en', 'shared_turn', { teamCaseId: ID, fromName: 'Mona' }).title).toBe("It's your turn. Dr Mona finished a stage on a shared case.");
    expect(say('ar', 'shared_turn', { teamCaseId: ID, fromName: 'منى' }).title).toBe('حان دورك. د. منى أنهى مرحلة في حالة مشتركة.');
    expect(say('en', 'shared_mention', { teamCaseId: ID, fromName: 'Mona', stageId: 'p:1' }).title).toBe('Dr Mona mentioned you in a comment.');
    expect(say('ar', 'shared_mention', { teamCaseId: ID, fromName: 'منى' }).title).toBe('أشار إليك د. منى في تعليق.');
    expect(say('en', 'shared_suggested', { teamCaseId: ID, fromName: 'Mona' }).title).toBe('Dr Mona suggests adding a colleague to your case.');
    expect(say('ar', 'shared_suggested', { teamCaseId: ID, fromName: 'منى' }).title).toBe('يقترح د. منى إضافة زميل إلى حالتك.');
    expect(say('en', 'shared_mention', {}).title).toBe('A colleague mentioned you in a comment.');
  });

  it('words an invitation, in both languages, with and without a name', () => {
    expect(say('en', 'shared_invited', { teamCaseId: ID, fromName: 'Mona Adel' })).toEqual({ title: 'Dr Mona Adel invited you to a shared case.', body: '' });
    expect(say('en', 'shared_invited', {}).title).toBe('A colleague invited you to a shared case.');
    expect(say('ar', 'shared_invited', { fromName: 'منى' }).title).toBe('د. منى دعاك إلى حالة مشتركة.');
    expect(say('ar', 'shared_invited', {}).title).toBe('أحد الزملاء دعاك إلى حالة مشتركة.');
  });

  it('words a joined notice', () => {
    expect(say('en', 'shared_joined', { teamCaseId: ID, fromName: 'Mona' }).title).toBe('Dr Mona joined your shared case.');
    expect(say('en', 'shared_joined', {}).title).toBe('A colleague joined your shared case.');
    expect(say('ar', 'shared_joined', { fromName: 'منى' }).title).toBe('د. منى انضم إلى حالتك المشتركة.');
    expect(say('ar', 'shared_joined', {}).title).toBe('أحد الزملاء انضم إلى حالتك المشتركة.');
  });

  it('words every kind of activity, and an unknown or missing kind', () => {
    const en: Record<string, string> = {
      comment: 'Dr Mona commented on a shared case.',
      step: 'Dr Mona updated a step on a shared case.',
      proposal: 'Dr Mona suggested a change on a shared case.',
      decision: 'Dr Mona answered a suggestion on a shared case.',
      photo: 'Dr Mona added a photo to a shared case.',
      chart: 'Dr Mona updated the tooth chart on a shared case.',
    };
    const ar: Record<string, string> = {
      comment: 'د. منى علّق على حالة مشتركة.',
      step: 'د. منى حدّث خطوة في حالة مشتركة.',
      proposal: 'د. منى اقترح تعديلًا في حالة مشتركة.',
      decision: 'د. منى ردّ على اقتراح في حالة مشتركة.',
      photo: 'د. منى أضاف صورة إلى حالة مشتركة.',
      chart: 'د. منى حدّث مخطط الأسنان في حالة مشتركة.',
    };
    for (const kind of Object.keys(en)) {
      expect(say('en', 'shared_activity', { teamCaseId: ID, fromName: 'Mona', kind }).title).toBe(en[kind]);
      expect(say('ar', 'shared_activity', { teamCaseId: ID, fromName: 'منى', kind }).title).toBe(ar[kind]);
    }
    for (const data of [{}, { kind: 'delete' }, { kind: 3 }]) {
      expect(say('en', 'shared_activity', { fromName: 'Mona', ...data }).title).toBe('Dr Mona was active on a shared case.');
      expect(say('ar', 'shared_activity', { fromName: 'منى', ...data }).title).toBe('د. منى لديه نشاط في حالة مشتركة.');
    }
    expect(say('en', 'shared_activity', { kind: 'photo' }).title).toBe('A colleague added a photo to a shared case.');
    expect(say('ar', 'shared_activity', { kind: 'comment' }).title).toBe('أحد الزملاء علّق على حالة مشتركة.');
  });

  it('says only that a case is no longer available, never who did what', () => {
    expect(say('en', 'shared_removed', { teamCaseId: ID, fromName: 'Mona' }).title).toBe('A shared case is no longer available to you.');
    expect(say('ar', 'shared_removed', { fromName: 'منى' }).title).toBe('لم تعد إحدى الحالات المشتركة متاحة لك.');
    expect(say('en', 'shared_removed', {}).title).toBe('A shared case is no longer available to you.');
  });

  it('does not double the title of a name that already has one', () => {
    expect(say('en', 'shared_joined', { fromName: 'Dr Mona' }).title).toBe('Dr Mona joined your shared case.');
    expect(say('ar', 'shared_joined', { fromName: 'د. منى' }).title).toBe('د. منى انضم إلى حالتك المشتركة.');
    expect(say('en', 'shared_joined', { fromName: '  ' }).title).toBe('A colleague joined your shared case.');
  });

  it('shows nothing from the data but the name and the kind (no patient, no case title, no id)', () => {
    const leaky = { teamCaseId: ID, fromName: 'Mona', kind: 'comment', patient: 'Ahmed Ali', caseTitle: 'Root canal', actorId: 'secret-id' };
    for (const lang of ['en', 'ar'] as const) {
      for (const type of ['shared_invited', 'shared_joined', 'shared_activity', 'shared_removed'] as const) {
        const out = JSON.stringify(say(lang, type, leaky));
        expect(out).not.toMatch(/Ahmed|Root canal|secret-id/);
        expect(out).not.toContain(ID);
      }
    }
  });

  it('reads English for any language that is not Arabic', () => {
    expect(sharedNoticeText({ type: 'shared_joined', fromName: 'Mona', entry: null }, 'fr')).toBe('Dr Mona joined your shared case.');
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

describe('the share reward notice (role sharer), real words', () => {
  it('English and Arabic, one line per trigger, never a name', async () => {
    const { default: i18n } = await import('@/i18n');
    for (const [lang, expected] of [
      ['en', { register: 'A colleague joined from a case you shared. You got 1 free case!', first_export: 'A colleague who joined from your shared case exported their first case. You got 1 free case!', first_payment: 'A colleague who joined from your shared case made their first payment. You got 1 free case!' }],
      ['ar', { register: 'انضم زميل من حالة شاركتها. حصلت على', first_export: 'زميل انضم من حالتك المشاركة صدر أول حالة له. حصلت على', first_payment: 'زميل انضم من حالتك المشاركة دفع أول دفعة. حصلت على' }],
    ] as const) {
      await i18n.changeLanguage(lang);
      for (const trigger of ['register', 'first_export', 'first_payment'] as const) {
        const text = notificationText({ type: 'referral_reward', data: { role: 'sharer', credits: 1, amount: 2000, trigger } }, i18n.t.bind(i18n) as never, lang).title;
        if (lang === 'en') expect(text).toBe(expected[trigger]);
        else expect(text.startsWith(expected[trigger])).toBe(true);
      }
    }
    await i18n.changeLanguage('en');
  });
});

describe('the "a colleague joined from a case you shared" notice', () => {
  const say = async (lang: 'en' | 'ar', data: Record<string, unknown> = {}) => {
    const { default: i18n } = await import('@/i18n');
    await i18n.changeLanguage(lang);
    const out = notificationText({ type: 'share_signup' as const, data }, i18n.t.bind(i18n) as never, lang);
    await i18n.changeLanguage('en');
    return out;
  };

  it('says it in English and Arabic, with no name and no case, whatever the notice carries', async () => {
    expect(await say('en')).toEqual({ title: 'A colleague joined from a case you shared', body: '' });
    expect(await say('ar')).toEqual({ title: 'انضم زميل من حالة شاركتها', body: '' });
    // even if something extra sneaked into the stored notice, none of it is printed
    expect(JSON.stringify(await say('en', { fromName: 'Dr Secret', teamCaseId: 'x', email: 'a@b.c' }))).not.toContain('Secret');
  });

  it('opens Home (where the count and the medal are), does not change what the dentist can do, and is worded without an em-dash', async () => {
    expect(noticeTarget(describeNotification({ type: 'share_signup', data: {} }, 'en'))).toBe('/');
    expect(describeNotification({ type: 'share_signup', data: { fromName: 'Dr X' } }, 'en')).toEqual({ kind: 'share_signup' });
    expect(changesEntitlement({ type: 'share_signup' })).toBe(false);
    for (const lang of ['en', 'ar'] as const) expect((await say(lang)).title).not.toContain('—');
  });
});

describe('the "a case you follow was updated" notice', () => {
  const say = async (lang: 'en' | 'ar', data: Record<string, unknown> = {}) => {
    const { default: i18n } = await import('@/i18n');
    await i18n.changeLanguage(lang);
    const out = notificationText({ type: 'share_updated' as const, data }, i18n.t.bind(i18n) as never, lang);
    await i18n.changeLanguage('en');
    return out;
  };

  it('names the sharer only (never the case), in English and Arabic, with or without a name', async () => {
    expect(await say('en', { shareId: 'AbCdEfGhIjKlMnOp', fromName: 'Dr Mona' })).toEqual({ title: 'Dr Mona updated a case you follow', body: '' });
    expect(await say('en', { fromName: 'Mona' })).toEqual({ title: 'Dr Mona updated a case you follow', body: '' });
    expect(await say('ar', { fromName: 'منى' })).toEqual({ title: 'د. منى حدّث حالة تتابعها', body: '' });
    expect(await say('en')).toEqual({ title: 'A colleague updated a case you follow', body: '' });
    expect(JSON.stringify(await say('en', { fromName: 'Dr Mona', title: 'Secret case', key: 'KEY' }))).not.toMatch(/Secret|KEY/);
  });

  it('opens the Cases page (where Followed cases lists it with Open), like the phone notice, and changes nothing about the plan', () => {
    expect(noticeTarget(describeNotification({ type: 'share_updated', data: { fromName: 'Dr X' } }, 'en'))).toBe('/cases');
    expect(changesEntitlement({ type: 'share_updated' })).toBe(false);
  });
});

describe('the "a patient needs your attention" notice', () => {
  const say = async (lang: 'en' | 'ar', data: Record<string, unknown> = {}) => {
    const { default: i18n } = await import('@/i18n');
    await i18n.changeLanguage(lang);
    const out = notificationText({ type: 'patient_low' as const, data }, i18n.t.bind(i18n) as never, lang);
    await i18n.changeLanguage('en');
    return out;
  };

  it('says it in English and Arabic with no word about the patient, whatever the stored notice carries', async () => {
    expect(await say('en')).toEqual({ title: 'A patient needs your attention', body: '' });
    expect(await say('ar')).toEqual({ title: 'مريض يحتاج إلى اهتمامك', body: '' });
    const noisy = JSON.stringify(await say('en', { patient: 'Nour Hassan', stars: 1, note: 'rude', caseId: 'abc' }));
    for (const word of ['Nour', 'Hassan', 'rude', 'abc']) expect(noisy).not.toContain(word);
  });

  it('opens Patient feedback (where "Needs a look" lists who needs a look), the same place the phone notice opens, and does not change what the dentist can do', async () => {
    expect(describeNotification({ type: 'patient_low', data: { patient: 'x' } }, 'en')).toEqual({ kind: 'patient_low' });
    expect(noticeTarget(describeNotification({ type: 'patient_low', data: {} }, 'en'))).toBe('/feedback');
    const { pushLink } = await import('@casecapture/shared');
    expect(pushLink({ type: 'patient_low' })).toBe('/feedback');
    expect(changesEntitlement({ type: 'patient_low' })).toBe(false);
    for (const lang of ['en', 'ar'] as const) expect((await say(lang)).title).not.toContain('—');
  });
});
