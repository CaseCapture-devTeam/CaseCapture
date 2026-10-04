import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, type SettingsResponse } from '@casecapture/shared';
import i18n from '@/i18n';

const put = vi.fn();
vi.mock('../../api', () => ({ adminApi: { settings: { put: (...args: unknown[]) => put(...args) } } }));

import { EngagementGroup } from './groups';
import { engagementProblems, nextLevel } from './engagementLogic';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  put.mockReset();
  await i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

const TRIAL = { cases: 1, features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true } };
const settings = { engagement: DEFAULT_ENGAGEMENT_SETTINGS, trial: TRIAL, rules: { countRule: 'export', offlineGraceDays: 14 } } as unknown as SettingsResponse;

async function show(canEdit = true) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  function Page() {
    const [s, setS] = useState(settings);
    return <EngagementGroup settings={s} onSaved={setS} canEdit={canEdit} />;
  }
  await act(async () => root!.render(<Page />));
}

function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const field = (id: string) => host!.querySelector(`#${id}`) as HTMLInputElement;
const saveButton = () => [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Save') as HTMLButtonElement;
const tierIds = () => [...host!.querySelectorAll('input[id^="lv-en-"]')].map((i) => i.id.replace('lv-en-', ''));
const click = (el: Element | null | undefined) => act(() => (el as HTMLElement).click());
const buttonByText = (text: string) => [...host!.querySelectorAll('button')].find((b) => b.textContent === text);
const saved = (patch: Record<string, unknown>) => put.mockResolvedValue({ ...settings, engagement: { ...DEFAULT_ENGAGEMENT_SETTINGS, ...patch } });

const LEVELS_MESSAGE =
  'Check the levels (up to five): the first starts at 0 cases, each needs more cases than the one before, every level has a name in English and Arabic, gifts are whole numbers.';

describe('engagementLogic', () => {
  it('nextLevel gives the first unused id in the natural order, 100 cases above the last, and nothing after five', () => {
    const three = DEFAULT_ENGAGEMENT_SETTINGS.levels.tiers;
    expect(nextLevel(three)).toMatchObject({ id: 'platinum', minCases: 200, giftCredits: 0, name: { en: 'Platinum', ar: 'بلاتيني' } });
    const five = [...three, nextLevel(three)!];
    expect(nextLevel([...five, nextLevel(five)!])).toBeNull();
  });

  it('engagementProblems names exactly what the server would refuse', () => {
    expect(engagementProblems(DEFAULT_ENGAGEMENT_SETTINGS)).toEqual({});
    const d = structuredClone(DEFAULT_ENGAGEMENT_SETTINGS);
    d.levels.tiers[1]!.minCases = 0;
    expect(engagementProblems(d).levels).toBe('level_invalid');
    const e = structuredClone(DEFAULT_ENGAGEMENT_SETTINGS);
    e.weeklyGoal = { enabled: true, cases: 3, giftCredits: 3 };
    e.streak = { enabled: true, everyWeeks: 1, giftCredits: 0 };
    expect(engagementProblems(e)).toEqual({ weeklyGoal: 'weekly_goal_invalid', streak: 'streak_invalid' });
  });
});

describe('Owner Console: up to five loyalty levels', () => {
  it('adds the next levels in the natural order up to five, then stops, and removes any level except the first', async () => {
    await show();
    expect(tierIds()).toEqual(['bronze', 'silver', 'gold']);
    click(buttonByText('Add level'));
    expect(tierIds()).toEqual(['bronze', 'silver', 'gold', 'platinum']);
    expect(field('lv-en-platinum').value).toBe('Platinum');
    expect(field('lv-ar-platinum').value).toBe('بلاتيني');
    expect(field('lv-min-platinum').value).toBe('200');
    click(buttonByText('Add level'));
    expect(tierIds()).toEqual(['bronze', 'silver', 'gold', 'platinum', 'diamond']);
    expect((buttonByText('Add level') as HTMLButtonElement).disabled).toBe(true);
    expect(host!.textContent).toContain('You have all 5 levels.');
    expect(host!.querySelector('button[aria-label="Remove the level Bronze"]')).toBeNull();
    click(host!.querySelector('button[aria-label="Remove the level Gold"]'));
    expect(tierIds()).toEqual(['bronze', 'silver', 'platinum', 'diamond']);
    click(buttonByText('Add level'));
    expect(tierIds()).toEqual(['bronze', 'silver', 'platinum', 'diamond', 'gold']);
    // Its cases are above the last one, so the list stays in order.
    expect(field('lv-min-gold').value).toBe('400');
  });

  it('saves five tiers as the owner set them', async () => {
    saved({});
    await show();
    click(buttonByText('Add level'));
    click(buttonByText('Add level'));
    type(field('lv-gift-diamond'), '10');
    await act(async () => saveButton().click());
    const sent = put.mock.calls[0]![1] as { levels: { tiers: { id: string; minCases: number; giftCredits: number }[] } };
    expect(sent.levels.tiers.map((t) => [t.id, t.minCases, t.giftCredits])).toEqual([
      ['bronze', 0, 0],
      ['silver', 25, 2],
      ['gold', 100, 5],
      ['platinum', 200, 0],
      ['diamond', 300, 10],
    ]);
  });

  it('says what is wrong before saving and does not send it', async () => {
    await show();
    type(field('lv-min-gold'), '10'); // below silver's 25
    expect(host!.textContent).toContain(LEVELS_MESSAGE);
    await act(async () => saveButton().click());
    expect(put).not.toHaveBeenCalled();
    type(field('lv-min-gold'), '100');
    expect(host!.textContent).not.toContain(LEVELS_MESSAGE);
    type(field('lv-ar-silver'), ' ');
    expect(host!.textContent).toContain(LEVELS_MESSAGE);
  });
});

describe('Owner Console: streak reward and weekly goal', () => {
  it('start at the defaults: both on, both free, with the plain note and no cost', async () => {
    await show();
    expect(field('streak-weeks').value).toBe('4');
    expect(field('streak-gift').value).toBe('0');
    expect(field('weekly-cases').value).toBe('3');
    expect(field('weekly-gift').value).toBe('0');
    expect(host!.querySelector('#streak-cost')!.textContent).toBe('The gift is 0, so the streak is shown but costs you nothing.');
    expect(host!.querySelector('#weekly-cost')!.textContent).toBe('The gift is 0, so the goal is shown but costs you nothing.');
    expect(host!.textContent).toContain('Only new paid cases count. Re-exports and free-trial cases do not.');
    for (const id of ['streak-weeks', 'streak-gift', 'weekly-cases', 'weekly-gift']) expect(field(id).className).toContain('h-11');
  });

  it('writes the plain cost line as the owner types', async () => {
    await show();
    type(field('streak-gift'), '1');
    expect(host!.querySelector('#streak-cost')!.textContent).toBe('A dentist who adds a new case every week earns 1 free case every 4 weeks.');
    type(field('streak-gift'), '2');
    type(field('streak-weeks'), '6');
    expect(host!.querySelector('#streak-cost')!.textContent).toBe('A dentist who adds a new case every week earns 2 free cases every 6 weeks.');
    type(field('weekly-gift'), '1');
    expect(host!.querySelector('#weekly-cost')!.textContent).toBe('A dentist who adds 3 new cases in a week earns 1 free case. That is at most 1 free per 3 paid cases, once a week.');
  });

  it('saves both blocks with the rest of the group', async () => {
    saved({ streak: { enabled: true, everyWeeks: 6, giftCredits: 2 }, weeklyGoal: { enabled: false, cases: 5, giftCredits: 1 } });
    await show();
    type(field('streak-weeks'), '6');
    type(field('streak-gift'), '2');
    type(field('weekly-cases'), '5');
    type(field('weekly-gift'), '1');
    click(host!.querySelector('#eng-weekly'));
    await act(async () => saveButton().click());
    expect(put).toHaveBeenCalledTimes(1);
    const sent = put.mock.calls[0]![1] as { streak: unknown; weeklyGoal: unknown };
    expect(sent.streak).toEqual({ enabled: true, everyWeeks: 6, giftCredits: 2 });
    expect(sent.weeklyGoal).toEqual({ enabled: false, cases: 5, giftCredits: 1 });
  });

  it('refuses a weekly gift that is not smaller than the goal, and a streak outside 2 to 12 weeks, with plain sentences', async () => {
    await show();
    type(field('weekly-gift'), '3'); // the goal is 3
    const weekly = 'Weekly goal: use 1 to 50 cases a week and a gift of 0 to 100 free cases. The gift must be smaller than the goal.';
    expect(host!.textContent).toContain(weekly);
    expect(host!.querySelector('#weekly-cost')!.textContent).toContain('costs you nothing');
    await act(async () => saveButton().click());
    expect(put).not.toHaveBeenCalled();
    type(field('weekly-gift'), '2');
    expect(host!.textContent).not.toContain(weekly);
    type(field('streak-weeks'), '1');
    expect(host!.textContent).toContain('Streak: use a whole number of weeks from 2 to 12 and a gift of 0 to 100 free cases.');
    type(field('streak-weeks'), '13');
    expect(host!.textContent).toContain('Streak: use a whole number of weeks from 2 to 12');
    type(field('streak-weeks'), '12');
    expect(host!.textContent).not.toContain('Streak: use a whole number');
  });

  it('is read-only without permission (no add or remove buttons either)', async () => {
    await show(false);
    for (const id of ['streak-weeks', 'streak-gift', 'weekly-cases', 'weekly-gift']) expect(field(id).disabled).toBe(true);
    expect(buttonByText('Add level')).toBeUndefined();
    expect(host!.querySelector('button[aria-label^="Remove the level"]')).toBeNull();
  });

  it('reads in Arabic with the right plural of the free cases', async () => {
    await i18n.changeLanguage('ar');
    await show();
    const cost = (n: string) => {
      type(field('streak-gift'), n);
      return host!.querySelector('#streak-cost')!.textContent;
    };
    expect(cost('1')).toBe('طبيب يضيف حالة جديدة كل أسبوع يربح حالة مجانية واحدة عند اكتمال 4 من الأسابيع المتتالية.');
    expect(cost('2')).toContain('حالتين مجانيتين');
    expect(cost('5')).toContain('5 حالات مجانية');
    expect(cost('11')).toContain('11 حالة مجانية');
    expect(host!.textContent).toContain('تُحسب الحالات الجديدة المدفوعة فقط.');
    expect(host!.textContent).toContain('الاستمرارية');
    expect(host!.textContent).toContain('الهدف الأسبوعي');
    expect(host!.textContent).toContain('إضافة مستوى');
    await i18n.changeLanguage('en');
  });

  it('no longer lists the old export milestones in the celebrations help', async () => {
    await show();
    expect(host!.textContent).not.toContain('10 / 50 / 100 exports');
    expect(host!.textContent).toContain('milestone exports (10, 25, 50, 100, 250, 500 and 1000)');
  });
});
