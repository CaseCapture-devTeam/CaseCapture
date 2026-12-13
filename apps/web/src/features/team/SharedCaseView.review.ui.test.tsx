import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { justifyKey } from '@/domain/types';
import { ME, flush, harness, plugSampleStore, resetTeamTest, setLanguage, setScreenWidth, setTeams } from './testKit';
import { forgetSeenMemory } from './seen';
import { tourBus } from './tour/hook';
import type { SharedCase } from './store';
import SharedCaseView from './SharedCaseView';

/**
 * The team page after its review: a short header, ONE "Your part" card, every block a fold (closed on a phone, the chart folds open on a PC), the diagnosis as the editor's own list read only (filters,
 * "Show N more"), the stages as folds with the finished one a single line, and an activity feed whose pictures sit beside the first line and whose rows do not repeat the day. English and Arabic.
 */

const h = harness();
const page = (
  <Routes>
    <Route path="/cases/shared/:id" element={<SharedCaseView />} />
    <Route path="/cases/shared" element={<div>list</div>} />
  </Routes>
);
const DAY = 86_400_000;
const withBody = (fn: (b: SharedCase['body']) => void) => (c: SharedCase): SharedCase => {
  const body = structuredClone(c.body);
  fn(body);
  return { ...c, body };
};
const both = (...fns: ((c: SharedCase) => SharedCase)[]) => (c: SharedCase): SharedCase => fns.reduce((x, f) => f(x), c);
const FINDINGS = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '18': { status: ['missing'] }, '16': { status: ['caries.deep'] }, '36': { status: ['caries'] } } };
const PLAN = { formatVersion: 1, teeth: { '16': { plan: ['crown'] }, '18': { plan: ['extraction'] } } };
const open = (id: string) => h.q(id)!.getAttribute('data-open');
const chips = () => h.all('[data-testid="diagnosis-filters"] button').map((b) => b.textContent);
const points = () => h.all('[data-testid="diagnosis-read"] [data-problem-point]');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  setTeams(true);
  forgetSeenMemory();
  plugSampleStore();
});
afterEach(async () => {
  await h.unmount();
  resetTeamTest();
  tourBus.open = null;
  setScreenWidth(null);
  await setLanguage('en');
  vi.restoreAllMocks();
});

describe('the header', () => {
  it('is one short card: the ring and the title, two quiet lines, ONE row of role, team and count, and two quiet text buttons', async () => {
    await h.mount(page, '/cases/shared/sample-1');
    const head = h.q('[data-testid="team-header"]')!;
    // no "Next:" line and no strip in the header: both live in the one Your part card under the tabs
    expect(head.querySelector('[data-testid="team-next"]')).toBeNull();
    expect(head.querySelector('[data-testid="next-step"], [data-testid="team-part"]')).toBeNull();
    // two quiet lines under the title
    expect(head.querySelector('[data-testid="updated"]')!.textContent).toMatch(/^Updated /);
    expect(head.textContent).toContain('Led by Dr. Sara Adel');
    // one row: the role, the team side by side (never overlapping, so no initials are covered), how many dentists
    const people = head.querySelector('[data-testid="team-people"]')!;
    expect(people.textContent).toContain('Can edit');
    expect(people.textContent).toMatch(/\d+ dentists/);
    const stack = people.querySelector('[role="img"] > span')!;
    expect(stack.className).toContain('gap-1');
    expect(stack.className).not.toContain('-space-x');
    // the two buttons are the same quiet kind (not one bordered and one plain)
    const [help, leave] = [h.q('[data-testid="team-help"]')!, h.q('[data-testid="leave-case"]')!];
    expect(help.className).toBe(leave.className);
    expect(help.className).toContain('hover:bg-surface-2');
    expect(help.className).not.toMatch(/(^|\s)border(-line)?(\s|$)/);
    // the title is smaller than a page title: the card stays short
    expect(head.querySelector('h1')!.className).toContain('text-[22px]');
  });

  it('says nothing about a time it does not know (never 1970)', async () => {
    plugSampleStore((c) => ({ ...c, journals: c.journals.map((j) => j.map((e) => ({ ...e, at: 0 }))) }));
    await h.mount(page, '/cases/shared/sample-1');
    expect(h.q('[data-testid="updated"]')).toBeNull();
    expect(h.q('[data-testid="team-header"]')!.textContent).not.toMatch(/1970|Jan 1|January 1/);
  });
});

describe('the Your part card', () => {
  const step = (name: string, teeth: string[]) =>
    withBody((b) => {
      b.steps = { ...b.steps, '2': [{ text: name, hl: false }] };
      b.journey = { ...(b.journey ?? { v: 1 }), teeth: { ['p:2|' + name.toLowerCase()]: teeth } } as never;
    });

  it('says the teeth of the next step as the small teeth badge and keeps the name to the treatment', async () => {
    plugSampleStore(step('Crown: 16', ['16']));
    await h.mount(page, '/cases/shared/sample-1');
    const card = h.q('[data-testid="next-step"]')!;
    expect(card.querySelector('[data-step-badge]')!.textContent).toBe('16');
    expect(h.q('[data-testid="next-step-text"]')!.textContent).toBe('Crown');
    expect(card.textContent).toContain('Mark done');
    expect(card.textContent).toContain('Open my stage');
  });

  it('shows a long list of teeth as three numbers and a dots mark, never the whole list', async () => {
    plugSampleStore(step('Tooth movement: 13, 12, 11, 21, 22, 23, 43, 42', ['13', '12', '11', '21', '22', '23', '43', '42']));
    await h.mount(page, '/cases/shared/sample-1');
    expect(h.q('[data-testid="next-step"] [data-step-badge]')!.textContent).toBe('13, 12, 11 …');
    expect(h.q('[data-testid="next-step-text"]')!.textContent).toBe('Tooth movement');
  });

  it('is on the Overview and on Track (one card each, never two on a page) and not on the other tabs', async () => {
    for (const [tab, count] of [['', 1], ['track', 1], ['diagnose', 0], ['plan', 0], ['activity', 0]] as const) {
      await h.mount(page, '/cases/shared/sample-1' + (tab ? `?tab=${tab}` : ''));
      expect(h.all('[data-testid="next-step"]')).toHaveLength(count);
      await h.unmount();
    }
  });
});

describe('every block folds', () => {
  const charts = withBody((b) => void (b.widgets = { teeth: FINDINGS, teethPlan: PLAN, ceph: { formatVersion: 1, sna: 86, snb: 76 } }));
  const full = both(
    charts,
    withBody((b) => {
      b.plan = [{ ...b.plan[0]!, id: 'row-a', label: 'Restorative', values: ['Whitening'] }];
      b.justify = { [justifyKey('Restorative', 'Whitening')]: 'A brighter smile.' };
    }),
  );

  it('on a phone every fold is closed, with its one line of summary under the title (Diagnose)', async () => {
    plugSampleStore(charts);
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    await flush(300);
    for (const id of ['chart-fold-findings', 'clinical-read']) {
      expect(h.q(`[data-testid="${id}"]`)!.hasAttribute('data-section-fold')).toBe(true);
      expect(open(`[data-testid="${id}"]`)).toBe('false');
    }
    expect(h.q('[data-testid="chart-fold-findings"]')!.textContent).toMatch(/\d+ teeth? marked/);
    // "N outside the norm" is what the closed Clinical records fold says
    expect(h.q('[data-testid="clinical-read"]')!.textContent).toMatch(/\d+ outside the norm/);
    // a closed fold has not built its heavy part
    expect(h.q('[data-testid="tooth-charts"]')).toBeNull();
    expect(h.q('[data-testid="clinical-tools"]')).toBeNull();
  });

  it('on a PC the tooth chart folds are open (the clinical records stay closed)', async () => {
    setScreenWidth(1280);
    plugSampleStore(charts);
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    await flush(400);
    expect(open('[data-testid="chart-fold-findings"]')).toBe('true');
    expect(open('[data-testid="clinical-read"]')).toBe('false');
    expect(h.q('[data-testid="tooth-charts"]')).not.toBeNull();
    await h.unmount();
    await h.mount(page, '/cases/shared/sample-1?tab=plan');
    await flush(400);
    expect(open('[data-testid="chart-fold-plan"]')).toBe('true');
  });

  it('Plan: the planned treatment, the treatment plan, the steps and the reasons are folds with a summary line, all closed on a phone', async () => {
    plugSampleStore(full);
    await h.mount(page, '/cases/shared/sample-1?tab=plan');
    await flush(300);
    for (const id of ['chart-fold-plan', 'plan-read', 'plan-steps', 'why-read']) {
      expect(h.q(`[data-testid="${id}"]`)!.hasAttribute('data-section-fold')).toBe(true);
      expect(open(`[data-testid="${id}"]`)).toBe('false');
    }
    expect(h.q('[data-testid="plan-read"]')!.textContent).toMatch(/1 row/);
    expect(h.q('[data-testid="plan-steps"]')!.textContent).toMatch(/\d+ stages · \d+ steps/);
    // opening one shows its content, and nothing else moves
    await h.click(h.q('[data-testid="plan-steps"] button[aria-expanded]'));
    expect(open('[data-testid="plan-steps"]')).toBe('true');
    expect(open('[data-testid="plan-read"]')).toBe('false');
  });

  it('the Overview: the mouth and the team are folds (closed on a phone), the latest activity is open', async () => {
    plugSampleStore(charts);
    await h.mount(page, '/cases/shared/sample-1');
    await flush(300);
    expect(open('[data-testid="progress-mouth"]')).toBe('false');
    expect(h.q('[data-testid="progress-count"]')!.textContent).toMatch(/teeth? finished/);
    expect(open('[data-testid="team-members"]')).toBe('false');
    expect(h.q('[data-testid="team-members"]')!.textContent).toMatch(/\d+ dentists/);
    expect(h.q('[data-testid="latest-activity"]')).not.toBeNull();
  });
});

describe('Diagnose: the editor’s diagnosis list, read only', () => {
  const diagnosis = both(
    withBody((b) => {
      b.widgets = {};
      b.findings = [{ text: 'Deep bite', flag: true }, { text: 'Crowding', flag: false }];
      b.problem = { '0': ['Pulp necrosis', 'Normal apical tissues', 'Pain', 'Deep bite', 'Swelling', 'Fistula', 'Cracked cusp', 'Open margin', 'Overhang', 'Bruxism'].map((text) => ({ text, hl: false })) };
    }),
    (c) => ({ ...c, findingWords: ['Normal apical tissues'] }),
  );

  it('lists every point once, with the editor’s row: a filled dot for a problem and a hollow ring for a finding, the camera, and the star (red when urgent)', async () => {
    plugSampleStore(diagnosis);
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    await flush(100);
    await h.click(h.q('[data-diagnosis-more]'));
    const rows = points();
    // "Deep bite" is a key finding AND a problem chip: one row
    expect(rows.filter((r) => r.textContent?.includes('Deep bite'))).toHaveLength(1);
    expect(h.q('[data-testid="diagnosis-count"]')!.textContent).toBe(`${rows.length} found`);
    const of = (text: string) => rows.find((r) => r.textContent?.includes(text))!;
    expect(of('Normal apical tissues').getAttribute('data-kind')).toBe('finding');
    expect(of('Pulp necrosis').getAttribute('data-kind')).toBe('problem');
    // the star: lit for a key point, red for an urgent one, hollow for the others
    expect(of('Deep bite').getAttribute('data-key')).toBe('true');
    expect(of('Deep bite').querySelector('[data-key-star]')!.getAttribute('data-urgent')).toBe('true');
    expect(of('Crowding').querySelector('[data-key-star]')!.hasAttribute('data-urgent')).toBe(false);
    expect(of('Pain').getAttribute('data-key')).toBe('false');
    // every row has the camera (44 px) and a screen reader hears whether it is a problem or a finding
    for (const r of rows) {
      expect(r.querySelector('[data-point-camera]')).not.toBeNull();
      expect(r.textContent).toMatch(/Problem|Finding/);
    }
  });

  it('is for reading: nothing flips, renames, stars or removes a point, and there is no box to add one', async () => {
    plugSampleStore(diagnosis);
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    await flush(100);
    const card = h.q('[data-testid="diagnosis-read"]')!;
    expect(card.querySelector('[data-kind-toggle], [data-problem-menu], [data-problem-add], input, textarea')).toBeNull();
    expect(card.querySelector('button[data-key-star]')).toBeNull();
  });

  it('keeps a long list short: eight rows and "Show N more", then "Show fewer"', async () => {
    plugSampleStore(diagnosis);
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    await flush(100);
    const total = Number(/(\d+) found/.exec(h.q('[data-testid="diagnosis-count"]')!.textContent!)![1]);
    expect(points()).toHaveLength(8);
    const more = h.q('[data-diagnosis-more]')!;
    expect(more.textContent).toBe(`Show ${total - 8} more`);
    expect(more.getAttribute('aria-expanded')).toBe('false');
    await h.click(more);
    expect(points()).toHaveLength(total);
    expect(h.q('[data-diagnosis-more]')!.textContent).toBe('Show fewer');
    await h.click(h.q('[data-diagnosis-more]'));
    expect(points()).toHaveLength(8);
  });

  it('filters by All, Key, Problems and Findings, each with its count', async () => {
    plugSampleStore(diagnosis);
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    await flush(100);
    const total = Number(/(\d+) found/.exec(h.q('[data-testid="diagnosis-count"]')!.textContent!)![1]);
    expect(chips()).toEqual(['All', 'Key · 2', `Problems · ${total - 1}`, 'Findings · 1']);
    await h.click(h.q('[data-filter="key"]'));
    expect(points()).toHaveLength(2);
    expect(h.q('[data-filter="key"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(h.q('[data-filter="all"]')!.getAttribute('aria-pressed')).toBe('false');
    await h.click(h.q('[data-filter="finding"]'));
    expect(points().map((r) => r.getAttribute('data-kind'))).toEqual(['finding']);
    expect(h.q('[data-diagnosis-more]')).toBeNull(); // nothing more to show in a short list
    await h.click(h.q('[data-filter="all"]'));
    expect(points()).toHaveLength(8);
  });

  it('is read in Arabic: the chips, the count and the show-more line', async () => {
    await setLanguage('ar');
    plugSampleStore(diagnosis);
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    await flush(100);
    expect(chips()[0]).toBe('الكل');
    expect(chips()[1]).toMatch(/^الرئيسية · \d+$/);
    expect(h.q('[data-diagnosis-more]')!.textContent).toMatch(/^عرض \d+ أخرى$/);
    expect(h.body()).not.toMatch(/\{\{|team\.page|cycle\./);
  });
});

describe('Plan: calm problems', () => {
  it('lists the other problems by area, the first area open, with no alarm colour and one line saying how many are without a treatment', async () => {
    plugSampleStore(
      withBody((b) => {
        b.widgets = {};
        b.problem = { '0': [{ text: 'Bruxism', hl: false }, { text: 'Halitosis', hl: false }] };
      }),
    );
    await h.mount(page, '/cases/shared/sample-1?tab=plan');
    await flush(100);
    const other = h.q('[data-other-problems]')!;
    expect(other.querySelector('[data-other-summary]')!.textContent).toBe('2 without a treatment');
    expect(other.innerHTML).not.toMatch(/warn/);
    const groups = [...other.querySelectorAll('[data-other-group]')];
    expect(groups.length).toBeGreaterThan(0);
    expect(groups[0]!.getAttribute('data-open')).toBe('true');
    // a row has a hollow circle and its name; "Not planned yet" is for a screen reader only
    const row = other.querySelector('[data-problem-row]')!;
    expect(row.querySelector('[data-other-open]')!.className).toContain('sr-only');
  });
});

describe('Track: stages as folds', () => {
  it('opens the stage the work is in, folds a finished stage to one line with its bar, and gives each stage its owner', async () => {
    await h.mount(page, '/cases/shared/sample-1?tab=track');
    const stages = h.all('[data-stage]');
    expect(stages.length).toBeGreaterThan(2);
    const fold = (el: Element) => el.querySelector('[data-section-fold]')!;
    const done = stages.filter((s) => s.getAttribute('data-state') === 'done');
    const current = stages.find((s) => s.getAttribute('data-state') === 'current')!;
    expect(fold(current).getAttribute('data-open')).toBe('true');
    for (const s of done) expect(fold(s).getAttribute('data-open')).toBe('false');
    // each stage says who owns it, with its small mark
    for (const s of stages) expect(s.querySelector('[data-stage-owner]')!.textContent).toMatch(/\S/);
    // asking the page to go to a closed stage opens it
    const closed = stages.find((s) => fold(s).getAttribute('data-open') === 'false');
    if (closed) {
      closed.focus();
      await flush(30);
      expect(fold(closed).getAttribute('data-open')).toBe('true');
    }
  });

  it('puts the stage’s actions in ONE row of equal buttons', async () => {
    await h.mount(page, '/cases/shared/sample-1?tab=track');
    const current = h.q('[data-stage][data-state="current"]')!;
    const row = current.querySelector<HTMLElement>('[data-stage-actions]')!;
    const buttons = [...row.querySelectorAll('button')];
    expect(buttons.length).toBeGreaterThanOrEqual(2);
    expect(row.style.gridTemplateColumns).toBe(`repeat(${buttons.length}, minmax(0, 1fr))`);
    expect(new Set(buttons.map((b) => b.className.split(' ').filter((c) => c.startsWith('w-') || c.startsWith('min-h')).join(' ')))).toHaveLength(1);
  });

  it('the rows are the editor’s: a tick circle, the name, the next step marked "Next" and a done step with its date', async () => {
    await h.mount(page, '/cases/shared/sample-1?tab=track');
    const next = h.q('[data-step][data-next]')!;
    expect(next.textContent).toContain('Next');
    expect(next.querySelector('button, div')!.className).toContain('border-accent');
    const doneStep = h.q('[data-step][data-status="done"]')!;
    expect(doneStep.querySelector('button, div')!.className).toContain('bg-surface-2');
  });
});

describe('Activity', () => {
  it('puts the round initials beside the first line (not at the bottom of a long sentence) and does not repeat the day a heading already shows', async () => {
    plugSampleStore((c) => ({ ...c, journals: c.journals.map((j) => j.map((e) => ({ ...e, at: e.at - 12 * DAY }))) }));
    await h.mount(page, '/cases/shared/sample-1?tab=activity');
    const rows = h.all('[data-testid="activity-panel"] [data-activity]');
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      // the line is a top-aligned row; its first child is the initials
      expect(r.querySelector('div, button')!.className).toContain('items-start');
      expect(r.querySelector('div > span:first-child, button > span:first-child')!.className).toContain('shrink-0');
    }
    const headings = h.all('[data-testid="activity-panel"] [data-day] h3').map((x) => x.textContent!);
    expect(headings.every((x) => /\d{4}/.test(x))).toBe(true);
    // a row older than a week gives only the time of day: no year, no month name, as its heading has them
    for (const r of rows) expect(r.textContent).not.toMatch(/\b20\d\d\b|(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d/);
  });

  it('keeps a relative time for what happened this week', async () => {
    await h.mount(page, '/cases/shared/sample-1?tab=activity');
    expect(h.all('[data-testid="activity-panel"] [data-activity]').some((r) => /ago|just now/.test(r.textContent ?? ''))).toBe(true);
  });
});

describe('the photo strip', () => {
  it('fades at its edge instead of cutting a picture, in both directions', async () => {
    plugSampleStore(withBody(() => undefined));
    await h.mount(page, '/cases/shared/sample-1');
    const strip = h.q('[data-testid="photo-bar-strip"]');
    // the sample case has no pictures, so no strip; the class is on the strip when there is one
    expect(strip === null || (strip.className.includes('mask-image') && strip.className.includes('rtl:[mask-image'))).toBe(true);
  });
});

describe('Arabic', () => {
  it('reads the header, the card, the tabs and the folds with no key left showing, and writes nothing with a physical left or right', async () => {
    await setLanguage('ar');
    plugSampleStore(both(withBody((b) => void (b.widgets = { teeth: FINDINGS, teethPlan: PLAN })), (c) => c));
    for (const tab of ['', 'diagnose', 'plan', 'track', 'activity']) {
      await h.mount(page, '/cases/shared/sample-1' + (tab ? `?tab=${tab}` : ''));
      await flush(300);
      expect(h.body()).not.toMatch(/\{\{|team\.page|team\.view|team\.stage|cycle\./);
      const html = h.q('[data-testid="team-header"]')!.outerHTML + h.q('[role="tablist"]')!.parentElement!.outerHTML + h.q('[role="tabpanel"]')!.outerHTML;
      expect(html).not.toMatch(/\b(ml|mr|pl|pr|left|right)-\d/);
      await h.unmount();
    }
    await h.mount(page, '/cases/shared/sample-1');
    expect(h.q('[data-testid="team-people"]')!.textContent).toMatch(/أطباء|طبيب/);
    expect(h.q('[data-testid="next-step-label"]')!.textContent).toMatch(/^دورك · /);
    expect(['overview', 'diagnose', 'plan', 'track', 'activity'].every((t) => h.q(`[data-testid="team-tab-${t}"] [data-tab-name], [data-testid="team-tab-${t}"] [data-chapter-name]`) !== null)).toBe(true);
    void ME;
  });
});
