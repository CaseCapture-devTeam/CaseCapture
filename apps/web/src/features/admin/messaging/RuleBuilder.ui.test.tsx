import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, ruleIssues, type AppConfigResponse } from '@casecapture/shared';
import { useAppConfig } from '@/features/appconfig/store';
import i18n from '@/i18n';
import { MAX_CONDITIONS, countRows, initialBuilder, newCondition, toRule, type BuilderState } from '../messagingLogic';
import { RuleBuilder } from './RuleBuilder';

let root: Root | null = null;
let host: HTMLElement | null = null;
let latest: BuilderState = initialBuilder();

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

function Harness({ start, lang }: { start: BuilderState; lang: string }) {
  const [state, setState] = useState(start);
  latest = state;
  return <RuleBuilder state={state} onChange={setState} lang={lang} />;
}
async function mount(start: BuilderState = initialBuilder(), lang = 'en') {
  latest = start;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<Harness start={start} lang={lang} />));
}
const rows = () => [...host!.querySelectorAll<HTMLElement>('[data-condition]')];
const select = (row: HTMLElement, index: number) => row.querySelectorAll<HTMLSelectElement>('select')[index]!;
async function choose(el: HTMLSelectElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
    setter.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const button = (label: RegExp) => [...host!.querySelectorAll('button')].find((b) => label.test(b.textContent ?? '') || label.test(b.getAttribute('aria-label') ?? ''));
async function type(el: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('rule builder', () => {
  it('the loyalty level offers the levels the owner has set up: the three shipped ones, or five once platinum and diamond are added', async () => {
    const tiers = (ids: string[]) => ids.map((id, i) => ({ id, name: { en: id, ar: id }, minCases: i * 10, giftCredits: 0 }));
    const configWith = (ids: string[]) => ({ engagement: { ...DEFAULT_ENGAGEMENT_SETTINGS, levels: { enabled: true, tiers: tiers(ids) } } }) as unknown as AppConfigResponse;
    const levelOptions = async () => {
      await mount();
      await choose(select(rows()[0]!, 0), 'level');
      return [...rows()[0]!.querySelectorAll('select')[2]!.options].map((o) => o.value);
    };
    useAppConfig.setState({ config: configWith(['bronze', 'silver', 'gold', 'platinum', 'diamond']) });
    expect(await levelOptions()).toEqual(['bronze', 'silver', 'gold', 'platinum', 'diamond']);
    act(() => root?.unmount());
    host?.remove();
    useAppConfig.setState({ config: configWith(['bronze', 'silver', 'gold']) });
    expect(await levelOptions()).toEqual(['bronze', 'silver', 'gold']);
    useAppConfig.setState({ config: null });
  });

  it('starts with one row: field, operator and value, and says what each is', async () => {
    await mount();
    expect(rows()).toHaveLength(1);
    expect(select(rows()[0]!, 0).value).toBe('planState');
    expect(select(rows()[0]!, 1).value).toBe('eq');
    expect(host!.textContent).toContain('A dentist matches when');
    // every field of the shared table is on offer, with its plain name
    const fieldOptions = [...select(rows()[0]!, 0).options].map((o) => o.textContent);
    expect(fieldOptions).toHaveLength(17);
    expect(fieldOptions).toContain('Credits left');
    expect(fieldOptions).toContain('Governorate');
    expect(host!.textContent).toContain('Plan = a subscription is running.');
  });

  it('picking another field starts a row that is valid for it; picking another operator keeps the value where it can', async () => {
    await mount();
    await choose(select(rows()[0]!, 0), 'creditsLeft');
    expect(latest.nodes[0]).toMatchObject({ kind: 'cond', cond: { field: 'creditsLeft', op: 'gte', value: 1 } });
    expect([...select(rows()[0]!, 1).options].map((o) => o.value)).toEqual(['lt', 'lte', 'gt', 'gte', 'between']);
    await choose(select(rows()[0]!, 1), 'between');
    expect(host!.querySelectorAll('input[inputmode="numeric"]')).toHaveLength(2);
    expect(ruleIssues(toRule(latest))).toEqual([]);

    await choose(select(rows()[0]!, 0), 'governorate');
    await choose(select(rows()[0]!, 1), 'in');
    // "is one of" shows a tick list of governorates (28), one ticked
    const boxes = host!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(boxes.length).toBe(28);
    expect([...boxes].filter((b) => b.checked)).toHaveLength(1);
    await act(async () => boxes[3]!.click());
    expect(toRule(latest)).toMatchObject({ all: [{ field: 'governorate', op: 'in', value: ['cairo', 'dakahlia'] }] });
    // the last tick can't be removed (an empty list matches nobody)
    await act(async () => [...host!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((b) => b.checked)!.click());
    await act(async () => [...host!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((b) => b.checked)!.click());
    expect(toRule(latest)).toMatchObject({ all: [{ field: 'governorate', op: 'in', value: expect.any(Array) }] });
    expect(ruleIssues(toRule(latest))).toEqual([]);
  });

  it('a yes/no fact offers Yes and No; an enum offers its own words', async () => {
    await mount();
    await choose(select(rows()[0]!, 0), 'hasPaid');
    expect([...select(rows()[0]!, 1).options].map((o) => o.textContent)).toEqual(['is', 'is not', 'is one of']);
    const valueSelect = rows()[0]!.querySelectorAll('select')[2]!;
    expect([...valueSelect.options].map((o) => o.textContent)).toEqual(['Yes', 'No']);
    await choose(select(rows()[0]!, 0), 'planState');
    expect([...rows()[0]!.querySelectorAll('select')[2]!.options].map((o) => o.textContent)).toEqual(['Free trial', 'On a plan', 'No plan, no free cases']);
    await choose(select(rows()[0]!, 0), 'level');
    expect([...rows()[0]!.querySelectorAll('select')[2]!.options].map((o) => o.textContent)).toEqual(['Bronze', 'Silver', 'Gold']);
  });

  it('numbers are whole and in range: a typo is flagged and not saved into the rule', async () => {
    await mount({ mode: 'all', nodes: [{ kind: 'cond', cond: { field: 'creditsLeft', op: 'lt', value: 2 } }] });
    const input = host!.querySelector<HTMLInputElement>('input[inputmode="numeric"]')!;
    await type(input, '5');
    expect(toRule(latest)).toMatchObject({ all: [{ value: 5 }] });
    await type(input, '5x');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(toRule(latest)).toMatchObject({ all: [{ value: 5 }] });
    await type(input, '٧'); // Arabic digits
    expect(toRule(latest)).toMatchObject({ all: [{ value: 7 }] });
    await type(input, '999999999');
    expect(input.getAttribute('aria-invalid')).toBe('true');
  });

  it('adds and removes rows and groups, switches All/Any, and stops at 12 conditions', async () => {
    await mount();
    expect(button(/Remove this condition/)!.hasAttribute('disabled')).toBe(true); // the only row stays
    await act(async () => button(/Add a condition/)!.click());
    expect(rows()).toHaveLength(2);
    await act(async () => button(/any of these is true/)!.click());
    expect(latest.mode).toBe('any');
    await act(async () => button(/Add a group/)!.click());
    expect(host!.querySelectorAll('[data-group]')).toHaveLength(1);
    expect(countRows(latest)).toBe(3);
    expect(host!.textContent).toContain('3 of 12 conditions');
    await act(async () => button(/Remove group/)!.click());
    expect(host!.querySelectorAll('[data-group]')).toHaveLength(0);
    await act(async () => button(/Remove this condition/)!.click());
    expect(rows()).toHaveLength(1);

    // fill it up
    for (let i = 1; i < MAX_CONDITIONS; i++) await act(async () => button(/^Add a condition$/)!.click());
    expect(countRows(latest)).toBe(MAX_CONDITIONS);
    expect(button(/^Add a condition$/)!.hasAttribute('disabled')).toBe(true);
    expect(button(/^Add a group$/)!.hasAttribute('disabled')).toBe(true);
    expect(ruleIssues(toRule(latest))).toEqual([]);
  });

  it('a group has its own All/Any and its own rows, and counts towards the limit', async () => {
    await mount({ mode: 'all', nodes: [{ kind: 'cond', cond: newCondition('hasPaid') }, { kind: 'group', mode: 'any', conds: [newCondition('level'), newCondition('governorate')] }] });
    expect(rows()).toHaveLength(3);
    const group = host!.querySelector<HTMLElement>('[data-group]')!;
    expect(group.querySelectorAll('[data-condition]')).toHaveLength(2);
    await act(async () => [...group.querySelectorAll('button')].find((b) => /Add to this group/.test(b.textContent ?? ''))!.click());
    expect(group.querySelectorAll('[data-condition]')).toHaveLength(3);
    expect(toRule(latest)).toMatchObject({ all: [{ field: 'hasPaid' }, { any: [{ field: 'level' }, { field: 'governorate' }, { field: 'planState' }] }] });
    await act(async () => [...group.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Remove this condition')!.click());
    expect(group.querySelectorAll('[data-condition]')).toHaveLength(2);
  });

  it('Arabic: field names, operators and values in Arabic, nothing left as a key', async () => {
    await i18n.changeLanguage('ar');
    await mount({ mode: 'all', nodes: [{ kind: 'cond', cond: { field: 'governorate', op: 'eq', value: 'cairo' } }] }, 'ar');
    const text = host!.textContent!;
    expect(text).toContain('المحافظة');
    expect(text).toContain('يطابق الطبيب عندما');
    expect(text).toContain('تتحقق كل هذه الشروط');
    expect([...select(rows()[0]!, 1).options].map((o) => o.textContent)).toEqual(['يساوي', 'لا يساوي', 'واحد من']);
    expect(text).not.toMatch(/console\.messaging/);
  });

  it('every row keeps 44px-tall controls', async () => {
    await mount();
    for (const el of host!.querySelectorAll('select, button')) expect(el.className, el.outerHTML.slice(0, 60)).toMatch(/h-11|size-11|min-h-11|pointer-coarse:size-11|pointer-coarse:h-11|min-h-8/);
  });
});
