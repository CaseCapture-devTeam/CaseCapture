// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { OPS_BY_KIND, SEGMENT_FIELDS, SEGMENT_FIELD_IDS, ruleIssues, type CampaignDto, type SegmentCondition } from '@casecapture/shared';
import {
  EVERYONE_RULE,
  MAX_CONDITIONS,
  buildCampaignBody,
  builderProblems,
  campaignActions,
  canAddRow,
  capUsed,
  changeField,
  changeOp,
  contentFromForm,
  countRows,
  defaultValueFor,
  emptyCampaignForm,
  formFromCampaign,
  fromLocalInput,
  giftCost,
  initialBuilder,
  newCondition,
  opsFor,
  previewAnnouncement,
  replaceNode,
  segmentIdForParam,
  toBuilder,
  toLocalInput,
  toRule,
  type CampaignForm,
} from './messagingLogic';

const filled = (over: Partial<CampaignForm> = {}): CampaignForm => ({
  ...emptyCampaignForm(),
  name: 'Spring offer',
  titleEn: 'Hello',
  titleAr: 'مرحبا',
  bodyEn: 'A message',
  bodyAr: 'رسالة',
  ...over,
});

describe('rule builder model', () => {
  it('every field starts with an operator it allows and a value that validates', () => {
    for (const field of SEGMENT_FIELD_IDS) {
      const cond = newCondition(field);
      expect(OPS_BY_KIND[SEGMENT_FIELDS[field].kind]).toContain(cond.op);
      expect(ruleIssues({ all: [cond] }), field).toEqual([]);
      // and every operator the field allows starts valid too
      for (const op of opsFor(field)) expect(ruleIssues({ all: [{ field, op, value: defaultValueFor(field, op) }] }), `${field} ${op}`).toEqual([]);
    }
  });

  it('changing the operator carries the value over: one value, a list, a range', () => {
    const c: SegmentCondition = { field: 'governorate', op: 'eq', value: 'giza' };
    expect(changeOp(c, 'in')).toEqual({ field: 'governorate', op: 'in', value: ['giza'] });
    expect(changeOp(changeOp(c, 'in'), 'neq')).toEqual({ field: 'governorate', op: 'neq', value: 'giza' });
    const n: SegmentCondition = { field: 'creditsLeft', op: 'gte', value: 3 };
    expect(changeOp(n, 'between')).toEqual({ field: 'creditsLeft', op: 'between', value: [3, 13] });
    expect(changeOp(changeOp(n, 'between'), 'lt')).toEqual({ field: 'creditsLeft', op: 'lt', value: 3 });
    // the range never goes past the field's own maximum
    expect(changeOp({ field: 'planEndsInDays', op: 'gte', value: 3649 }, 'between')).toEqual({ field: 'planEndsInDays', op: 'between', value: [3649, 3650] });
    for (const f of SEGMENT_FIELD_IDS) for (const op of opsFor(f)) expect(ruleIssues({ all: [changeOp(newCondition(f), op)] }), `${f} ${op}`).toEqual([]);
  });

  it('changing the field starts again for that kind of field', () => {
    expect(changeField({ field: 'creditsLeft', op: 'lt', value: 4 }, 'level')).toEqual({ field: 'level', op: 'eq', value: 'bronze' });
    expect(changeField({ field: 'level', op: 'eq', value: 'gold' }, 'daysSinceActive')).toEqual({ field: 'daysSinceActive', op: 'gte', value: 14 });
  });

  it('round-trips a rule with a group through the builder', () => {
    const rule = { any: [{ field: 'hasPaid', op: 'eq', value: false }, { all: [{ field: 'creditsLeft', op: 'lte', value: 1 }, { field: 'governorate', op: 'in', value: ['cairo', 'giza'] }] }] } as const;
    const state = toBuilder(rule as never);
    expect(state.mode).toBe('any');
    expect(state.nodes.map((n) => n.kind)).toEqual(['cond', 'group']);
    expect(toRule(state)).toEqual(rule);
    expect(countRows(state)).toBe(3);
  });

  it('limits rows to 12 (groups count their rows) and reports what is missing', () => {
    let state = initialBuilder();
    for (let i = 1; i < MAX_CONDITIONS; i++) state = { ...state, nodes: [...state.nodes, { kind: 'cond', cond: newCondition('hasPaid') }] };
    expect(countRows(state)).toBe(MAX_CONDITIONS);
    expect(canAddRow(state)).toBe(false);
    expect(builderProblems(state)).toEqual([]);
    expect(builderProblems({ mode: 'all', nodes: [] })).toEqual(['rule_empty']);
    expect(builderProblems({ mode: 'all', nodes: [{ kind: 'group', mode: 'any', conds: [] }] })).toEqual(['group_invalid']);
    // removing a row makes room again
    expect(canAddRow(replaceNode(state, 0, null))).toBe(true);
  });
});

describe('everyone', () => {
  it('is a valid rule every dentist matches (so it can be counted like any segment)', () => {
    expect(ruleIssues(EVERYONE_RULE)).toEqual([]);
  });
});

describe('campaign form to request', () => {
  it('builds a valid announcement body and trims the text', () => {
    const r = buildCampaignBody(filled({ name: '  Spring offer ', titleEn: ' Hello ' }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.body).toMatchObject({ kind: 'announcement', name: 'Spring offer', segmentId: null, giftCredits: 0, maxRecipients: null, startsAt: null, endsAt: null });
    expect(r.body.content).toMatchObject({ display: 'banner', titleEn: 'Hello', dismissible: true });
  });

  it('says which field is wrong, with the same codes the server uses', () => {
    const errs = (f: Partial<CampaignForm>) => {
      const r = buildCampaignBody(filled(f));
      return r.ok ? {} : r.errors;
    };
    expect(errs({ name: '' }).name).toBe('name_invalid');
    expect(errs({ titleEn: '' })['content.titleEn']).toBe('title_invalid');
    expect(errs({ bodyAr: 'x'.repeat(601) })['content.bodyAr']).toBe('body_invalid');
    expect(errs({ ctaKind: 'link', labelEn: 'Open', labelAr: 'افتح', url: 'javascript:alert(1)' })['content.cta.url']).toBe('url_invalid');
    expect(errs({ ctaKind: 'link', labelEn: 'Open', labelAr: 'افتح', url: 'http://example.com' })['content.cta.url']).toBe('url_invalid');
    expect(errs({ ctaKind: 'link', labelEn: '', labelAr: '', url: 'https://example.com' })['content.cta.labelEn']).toBe('label_invalid');
    expect(errs({ ctaKind: 'recharge', url: 'https://example.com' })['content.cta.url']).toBeUndefined(); // an address is ignored for other buttons
    expect(errs({ startMode: 'later', startsAt: '' }).startsAt).toBe('date_invalid');
    expect(errs({ endMode: 'on', endsAt: 'nope' }).endsAt).toBe('date_invalid');
    expect(errs({ startMode: 'later', startsAt: '2030-01-02T10:00', endMode: 'on', endsAt: '2030-01-01T10:00' }).endsAt).toBe('end_before_start');
    expect(errs({ maxRecipients: '12x' }).maxRecipients).toBe('cap_invalid');
  });

  it('a link button keeps its address and both labels; other buttons keep optional labels only', () => {
    const link = contentFromForm(filled({ ctaKind: 'link', labelEn: ' Open ', labelAr: 'افتح', url: ' https://example.com/x ' }));
    expect(link.cta).toEqual({ kind: 'link', labelEn: 'Open', labelAr: 'افتح', url: 'https://example.com/x' });
    expect(contentFromForm(filled({ ctaKind: 'recharge', url: 'https://ignored' })).cta).toEqual({ kind: 'recharge' });
    expect(contentFromForm(filled()).cta).toBeUndefined();
  });

  it('a gift needs credits and a limit', () => {
    const gift = (f: Partial<CampaignForm>) => buildCampaignBody(filled({ ...emptyCampaignForm('gift'), ...{ name: 'G', titleEn: 'a', titleAr: 'b', bodyEn: 'c', bodyAr: 'd' }, ...f }));
    expect(gift({}).ok).toBe(true);
    const noCredits = gift({ giftCredits: '0' });
    expect(!noCredits.ok && noCredits.errors.giftCredits).toBe('gift_required');
    const noCap = gift({ maxRecipients: '' });
    expect(!noCap.ok && noCap.errors.maxRecipients).toBe('cap_required');
    const text = gift({ giftCredits: 'two' });
    expect(!text.ok && text.errors.giftCredits).toBe('gift_invalid');
  });

  it('local date inputs round-trip and a "start now" campaign sends no start date', () => {
    const iso = fromLocalInput('2030-03-04T09:30')!;
    expect(toLocalInput(iso)).toBe('2030-03-04T09:30');
    expect(fromLocalInput('')).toBeNull();
    expect(fromLocalInput('garbage')).toBeNull();
    expect(toLocalInput('garbage')).toBe('');
  });

  it('an existing campaign fills the form back in', () => {
    const c = {
      id: 'x',
      kind: 'gift',
      name: 'G',
      status: 'paused',
      segment: { id: '5e6d0c00-0000-4000-8000-000000000009', name: 'S', builtinId: null },
      content: { display: 'popup', titleEn: 'a', titleAr: 'b', bodyEn: 'c', bodyAr: 'd', cta: { kind: 'link', labelEn: 'Go', labelAr: 'اذهب', url: 'https://example.com' }, dismissible: false },
      giftCredits: 3,
      maxRecipients: 40,
      startsAt: '2030-03-04T09:30:00.000Z',
      endsAt: null,
      createdAt: '',
      updatedAt: '',
      stats: { delivered: 0, seen: 0, clicked: 0, dismissed: 0, gifted: 0, giftTotal: 0 },
    } as CampaignDto;
    const f = formFromCampaign(c);
    expect(f).toMatchObject({ kind: 'gift', segmentId: '5e6d0c00-0000-4000-8000-000000000009', display: 'popup', ctaKind: 'link', url: 'https://example.com', dismissible: false, giftCredits: '3', maxRecipients: '40', endMode: 'never', startMode: 'later' });
    // and builds the same campaign again
    const r = buildCampaignBody(f);
    expect(r.ok ? {} : r.errors).toEqual({});
  });
});

describe('gift cost line', () => {
  it('is credits x dentists x price, with the dentists limited by the cap', () => {
    expect(giftCost({ giftCredits: '1', maxRecipients: '' }, 23, 1000)).toEqual({ recipients: 23, credits: 1, piasters: 23_000 });
    expect(giftCost({ giftCredits: '2', maxRecipients: '10' }, 23, 1000)).toEqual({ recipients: 10, credits: 2, piasters: 20_000 });
    expect(giftCost({ giftCredits: '2', maxRecipients: '100' }, 23, 1000)).toEqual({ recipients: 23, credits: 2, piasters: 46_000 });
  });
  it('is unknown until the audience, the credits and the price are known', () => {
    expect(giftCost({ giftCredits: '1', maxRecipients: '' }, null, 1000)).toBeNull();
    expect(giftCost({ giftCredits: '', maxRecipients: '' }, 5, 1000)).toBeNull();
    expect(giftCost({ giftCredits: '0', maxRecipients: '' }, 5, 1000)).toBeNull();
    expect(giftCost({ giftCredits: '1', maxRecipients: '' }, 5, 0)).toBeNull();
  });
});

describe('preview', () => {
  it('shows the form as the dentist\'s app receives it, with placeholders for empty text', () => {
    const f = { ...emptyCampaignForm('gift'), display: 'popup' as const, ctaKind: 'plans' as const };
    const p = previewAnnouncement(f, { title: 'Your title', body: 'Your message' });
    expect(p).toMatchObject({ display: 'popup', title: { en: 'Your title', ar: 'Your title' }, cta: { kind: 'plans' }, gift: { credits: 1 } });
    expect(previewAnnouncement(filled(), { title: 'x', body: 'y' })).toMatchObject({ title: { en: 'Hello', ar: 'مرحبا' }, gift: null, cta: null });
    expect(previewAnnouncement(filled({ ctaKind: 'link', labelEn: 'Go', labelAr: 'اذهب', url: 'https://example.com' }), { title: 'x', body: 'y' }).cta).toEqual({ kind: 'link', label: { en: 'Go', ar: 'اذهب' }, url: 'https://example.com' });
  });
});

describe('what can be done to a campaign', () => {
  it('follows the status, and gifts need the owner', () => {
    expect(campaignActions({ kind: 'announcement', status: 'draft' }, false)).toEqual(['edit', 'activate', 'duplicate', 'end']);
    expect(campaignActions({ kind: 'announcement', status: 'active' }, false)).toEqual(['pause', 'end', 'duplicate']);
    expect(campaignActions({ kind: 'announcement', status: 'paused' }, false)).toEqual(['edit', 'resume', 'duplicate', 'end']);
    expect(campaignActions({ kind: 'announcement', status: 'ended' }, false)).toEqual(['duplicate']);
    // a gift: anyone can pause or end it; only the owner can edit, start or copy it
    expect(campaignActions({ kind: 'gift', status: 'draft' }, false)).toEqual(['end']);
    expect(campaignActions({ kind: 'gift', status: 'active' }, false)).toEqual(['pause', 'end']);
    expect(campaignActions({ kind: 'gift', status: 'paused' }, false)).toEqual(['end']);
    expect(campaignActions({ kind: 'gift', status: 'ended' }, false)).toEqual([]);
    expect(campaignActions({ kind: 'gift', status: 'draft' }, true)).toEqual(['edit', 'activate', 'duplicate', 'end']);
  });
});

describe('links and progress', () => {
  it('picks the built-in group for ?segment=<opportunity id> or a segment id', () => {
    const builtin = [
      { id: 'uuid-1', builtinId: 'quiet_14d' },
      { id: 'uuid-2', builtinId: 'plan_ends_7d' },
    ];
    expect(segmentIdForParam('quiet_14d', builtin)).toBe('uuid-1');
    expect(segmentIdForParam('uuid-2', builtin)).toBe('uuid-2');
    expect(segmentIdForParam('unknown', builtin)).toBeNull();
    expect(segmentIdForParam('', builtin)).toBeNull();
    expect(segmentIdForParam(null, builtin)).toBeNull();
  });
  it('how much of a gift campaign\'s places are used', () => {
    expect(capUsed({ maxRecipients: 10, stats: { delivered: 4 } as never })).toBe(0.4);
    expect(capUsed({ maxRecipients: 10, stats: { delivered: 40 } as never })).toBe(1);
    expect(capUsed({ maxRecipients: null, stats: { delivered: 4 } as never })).toBeNull();
  });
});
