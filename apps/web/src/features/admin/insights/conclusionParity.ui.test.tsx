import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CONCLUSION_IDS, OPPORTUNITY_IDS, conclude, renderConclusions, type AdminInsightsResponse } from '@casecapture/shared';
import i18n from '@/i18n';
import { ConclusionItem } from './ConclusionList';
import { emptyInsights, makeInsights } from './fixture';

/**
 * The weekly e-mail and this page must say the same thing. Both write their sentences with the shared package; this test renders the
 * page's own component for several different answers and compares what a reader sees with `renderConclusions` (the e-mail's function),
 * in both languages, tone word included (that one goes through i18next, so it also proves the page's translation files serve the shared words).
 */

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  await i18n.changeLanguage('en');
});

const steps = (counts: [number, number, number, number]): Partial<AdminInsightsResponse> => ({
  funnel: { steps: (['registered', 'created_case', 'exported', 'paid'] as const).map((id, i) => ({ id, count: counts[i]!, prevCount: 0, ofPrevious: null, ofRegistered: null })) },
});
const month = (plan: number) => ({ month: '2026-10', plan, topup: 0, pack: 0, total: plan });

/** Answers that between them make the engine write most of its sentences. */
function answers(): AdminInsightsResponse[] {
  const busy = makeInsights();
  const noFix: AdminInsightsResponse = { ...busy, opportunities: OPPORTUNITY_IDS.map((id) => ({ id, count: 0 })), ...steps([48, 48, 48, 48]) };
  const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  grid[0]![8] = 14;
  const trouble = emptyInsights({
    ...steps([10, 4, 4, 4]),
    totals: { dentists: 9 },
    opportunities: OPPORTUNITY_IDS.map((id) => ({ id, count: id === 'trial_used_up_unpaid' ? 3 : 0 })),
    revenue: { months: [{ ...month(100_000), month: '2026-09' }, month(50_000)], totals: { plan: 150_000, topup: 0, pack: 0, total: 150_000 } },
    retention: { weeks: 12, cohorts: [{ weekStart: '2026-08-03', size: 20, active: [20, 20, 20, 20, 3, null] }] },
    shareFunnel: { ...emptyInsights().shareFunnel, linksCreated: 4, visits: 0 },
    activity: { timezone: 'Africa/Cairo', total: 14, grid, activeDentists: 5, prevActiveDentists: 0 },
  });
  const first = emptyInsights({ revenue: { months: [{ ...month(0), month: '2026-09' }, month(300_000)], totals: { plan: 300_000, topup: 0, pack: 0, total: 300_000 } } });
  return [busy, noFix, trouble, first];
}

describe('the page says what the e-mail says', () => {
  it('for every sentence, in English and in Arabic', async () => {
    const seen = new Set<string>();
    for (const lang of ['en', 'ar'] as const) {
      await i18n.changeLanguage(lang);
      for (const data of answers()) {
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        await act(async () => root!.render(<MemoryRouter><ul>{conclude(data).map((c) => <ConclusionItem key={c.id} conclusion={c} count={0} permissions={[]} lang={lang} />)}</ul></MemoryRouter>));
        const onPage = [...host.querySelectorAll('li[data-conclusion]')].map((li) => ({
          id: li.getAttribute('data-conclusion'),
          toneWord: li.querySelector('.sr-only')?.textContent,
          title: li.querySelectorAll('p')[0]?.textContent,
          body: li.querySelectorAll('p')[1]?.textContent,
        }));
        const forEmail = renderConclusions(data, lang).map(({ id, toneWord, title, body }) => ({ id, toneWord, title, body }));
        expect(onPage).toEqual(forEmail);
        for (const c of forEmail) seen.add(c.id);
        act(() => root?.unmount());
        host.remove();
        root = host = null;
      }
    }
    // the answers above exercise most of the sentences the engine knows
    expect(seen.size).toBeGreaterThanOrEqual(14);
    for (const id of seen) expect(CONCLUSION_IDS).toContain(id);
  });
});
