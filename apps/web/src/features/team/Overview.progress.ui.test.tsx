import { act } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeUserDb, db, deleteUserDb, kvGet, openUserDb } from '@/storage/db';
import { blankCase } from '@/features/cases/repo';
import { getSpecialty } from '@/app/stores';
import { useNewCase } from '@/features/cases/newCase';
import { GUEST_CARD_DISMISSED_KEY } from './page/GuestCard';
import { forgetSeenMemory } from './seen';
import { ME, NOW, asRole, flush, harness, plugSampleStore, resetTeamTest, setLanguage, setScreenWidth, setTeams } from './testKit';
import { tourBus } from './tour/hook';
import type { JournalEntry } from './journal';
import type { SharedCase } from './store';
import SharedCaseView from './SharedCaseView';

/**
 * The Overview of a shared case: "Progress in the mouth" (a tick on finished teeth, a dot on teeth in progress, a story for every tooth that has one),
 * the colleague's "Your next step" strip, the "Start your own case" card, and the journey strip when the case has no teeth to draw.
 */

const h = harness();
function Where() {
  return <i data-testid="where">{useLocation().pathname + useLocation().search}</i>;
}
const page = (
  <Routes>
    <Route
      path="/cases/shared/:id"
      element={
        <>
          <SharedCaseView />
          <Where />
        </>
      }
    />
    <Route path="/how-it-works" element={<Where />} />
    <Route path="/cases/shared" element={<div>list page</div>} />
  </Routes>
);
const where = () => h.q('[data-testid="where"]')!.textContent;

type Body = SharedCase['body'];
type Plan = Record<string, string[]>;

/**
 * Teeth of the sample-1 root canal (a colleague owns stage p:2; steps by chipKey):
 *  16: two steps of p:2 (both to do), plan crown     -> planned
 *  26: step 'local anesthesia' (ticked by the lead)  -> finished by its steps
 *  36: 'access cavity' ticked, 'rotary niti shaping' to do -> in progress
 *  46: plan restoration, marked finished by hand     -> finished by the dentist's word
 *  11: 'locate canals' ticked, marked NOT finished   -> in progress
 *  21: plan crown, no step                           -> planned
 *  31: a finding only                                -> has a story, no state
 */
const FULL = (b: Body): void => {
  const plan: Plan = { '16': ['crown'], '26': ['rct'], '36': ['rct'], '46': ['restoration'], '21': ['crown'] };
  b.widgets = {
    teethPlan: { formatVersion: 1, teeth: Object.fromEntries(Object.entries(plan).map(([k, v]) => [k, { plan: v }])), _state: { '46': 'done', '11': 'open' } },
    teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '31': { status: ['caries'] } } },
  };
  b.journey = {
    ...(b.journey ?? { v: 1 }),
    v: 1,
    teeth: {
      'p:2|master cone fit': ['16'],
      'p:2|core build-up': ['16'],
      'p:0|local anesthesia': ['26'],
      'p:0|access cavity': ['36'],
      'p:1|rotary niti shaping': ['36'],
      'p:0|locate canals': ['11'],
    },
  };
};
const withBody =
  (...fns: Array<(b: Body) => void>) =>
  (c: SharedCase): SharedCase => {
    const body = structuredClone(c.body);
    for (const f of fns) f(body);
    return { ...c, body };
  };
const tickBy =
  (...keys: string[]) =>
  (c: SharedCase): SharedCase => ({
    ...c,
    journals: [...c.journals, keys.map((k, i): JournalEntry => ({ id: `tst00000000${i}`, at: NOW + i, by: ME, type: 'step_status', stageId: 'p:2', stepKey: k, status: 'done', doneAt: NOW + i }))],
  });
const compose = (...fns: Array<(c: SharedCase) => SharedCase>) => (c: SharedCase): SharedCase => fns.reduce((x, f) => f(x), c);

/** Wait for the lazily loaded chart to show up (the fold is open from a PC-wide screen; the chart is only built when it is open). */
async function mouth(): Promise<HTMLElement> {
  for (let i = 0; i < 40 && !h.q('[data-testid="progress-mouth"] [data-read-only]'); i++) await flush(25);
  return h.q('[data-testid="progress-mouth"]')!;
}
const badge = (fdi: string) => h.q(`[data-fdi="${fdi}"] [data-tooth-badge]`)?.getAttribute('data-tooth-badge') ?? null;
const tooth = (fdi: string) => h.q(`[data-fdi="${fdi}"]`)!;
const count = () => h.q('[data-testid="progress-count"]')!.textContent;
/** A tooth of the chart is an SVG group: it has no `click()`, so the tap is an event. */
const tap = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
const sheet = () => h.q('[role="dialog"]');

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
  await setLanguage('en');
  vi.restoreAllMocks();
  setScreenWidth(null);
});

describe('Progress in the mouth', () => {
  // the fold starts open on a PC-wide screen
  beforeEach(() => setScreenWidth(1280));

  it('is a fold: closed on a phone with its one line under the title, and its chart is not even built until it is opened', async () => {
    setScreenWidth(null);
    plugSampleStore(withBody(FULL));
    await h.mount(page, '/cases/shared/sample-1');
    const fold = h.q('[data-testid="progress-mouth"]')!;
    expect(fold.hasAttribute('data-section-fold')).toBe(true);
    expect(fold.getAttribute('data-open')).toBe('false');
    expect(count()).toBe('2 of 6 teeth finished · 2 in progress');
    expect(fold.querySelector('[data-read-only]')).toBeNull();
    await h.click(fold.querySelector('button[aria-expanded]'));
    await mouth();
    expect(h.q('[data-testid="progress-mouth"] [data-read-only]')).not.toBeNull();
  });

  it('draws the plan chart with a tick on finished teeth and a dot on teeth in progress, from the steps and the dentist’s word', async () => {
    plugSampleStore(withBody(FULL));
    await h.mount(page, '/cases/shared/sample-1');
    const card = await mouth();
    expect(card.querySelector('h2')!.textContent).toContain('Progress in the mouth');
    expect(card.getAttribute('data-open')).toBe('true');
    expect(h.all('[data-stage]')).toHaveLength(0);
    expect(card.querySelector('[data-testid="progress-mouth"] [data-read-only]') ?? card.querySelector('[data-read-only]')).not.toBeNull();
    expect(card.querySelectorAll('[data-layer="plan"]').length).toBeGreaterThan(0);
    expect(badge('26')).toBe('done'); // every step about it is ticked
    expect(badge('46')).toBe('done'); // marked finished by hand
    expect(badge('36')).toBe('now'); // some steps ticked
    expect(badge('11')).toBe('now'); // all ticked but marked "not finished"
    expect(badge('16')).toBeNull(); // planned
    expect(badge('21')).toBeNull();
    expect(badge('31')).toBeNull(); // a finding only
    expect(count()).toBe('2 of 6 teeth finished · 2 in progress');
    expect(h.q('[data-testid="progress-legend"]')!.textContent).toContain('Tick: finished');
    expect(h.q('[data-testid="progress-legend"]')!.textContent).toContain('Dot: in progress');
  });

  it('lists the teeth by state beside the mouth', async () => {
    plugSampleStore(withBody(FULL));
    await h.mount(page, '/cases/shared/sample-1');
    await mouth();
    const list = (g: string) => [...h.q(`[data-progress-group="${g}"]`)!.querySelectorAll('li')].map((x) => x.textContent);
    expect(list('done')).toEqual(['26', '46']);
    expect(list('now')).toEqual(['11', '36']);
    expect(list('planned')).toEqual(['16', '21']);
    expect(h.q('[data-progress-group="done"] h3')!.textContent).toBe('Finished');
    expect(h.q('[data-progress-group="planned"] h3')!.textContent).toBe('Still planned');
  });

  it('lists a whole group of teeth as ONE chip with the dentist’s words, not as thirty-two numbers', async () => {
    const all = ['11', '12', '13', '14', '15', '16', '17', '18', '21', '22', '23', '24', '25', '26', '27', '28', '31', '32', '33', '34', '35', '36', '37', '38', '41', '42', '43', '44', '45', '46', '47', '48'];
    plugSampleStore(
      withBody((b) => {
        b.widgets = { teethPlan: { formatVersion: 1, teeth: Object.fromEntries(all.map((f) => [f, { plan: ['crown'] }])) } };
      }),
    );
    await h.mount(page, '/cases/shared/sample-1');
    await mouth();
    const list = (g: string) => [...h.q(`[data-progress-group="${g}"]`)!.querySelectorAll('li')].map((x) => x.textContent);
    expect(list('planned')).toEqual(['Full mouth']);
    expect(h.q('[data-progress-group="planned"] li')!.getAttribute('data-progress-chip')).toBe('group');
    // the count still says how many teeth, and that is true
    expect(count()).toBe('0 of 32 teeth finished');
  });

  it('lists an arch as one chip and the other teeth by number, and speaks Arabic', async () => {
    const upper = ['11', '12', '13', '14', '15', '16', '17', '18', '21', '22', '23', '24', '25', '26', '27', '28'];
    const plugged = withBody((b) => {
      b.widgets = { teethPlan: { formatVersion: 1, teeth: Object.fromEntries([...upper, '36'].map((f) => [f, { plan: ['crown'] }])) } };
    });
    plugSampleStore(plugged);
    await h.mount(page, '/cases/shared/sample-1');
    await mouth();
    const list = (g: string) => [...h.q(`[data-progress-group="${g}"]`)!.querySelectorAll('li')].map((x) => x.textContent);
    expect(list('planned')).toEqual(['Upper arch', '36']);
    await h.unmount();
    await setLanguage('ar');
    plugSampleStore(plugged);
    await h.mount(page, '/cases/shared/sample-1');
    await mouth();
    expect(list('planned')).toEqual(['الفك العلوي', '36']);
  });

  it('counts a tick a colleague just made (not yet folded into the lead’s copy) at once', async () => {
    plugSampleStore(compose(withBody(FULL), tickBy('master cone fit', 'core build-up')));
    await h.mount(page, '/cases/shared/sample-1');
    await mouth();
    expect(badge('16')).toBe('done');
    expect(count()).toBe('3 of 6 teeth finished · 2 in progress');
  });

  it('says "1 tooth" in the singular and leaves out "in progress" when nothing is', async () => {
    plugSampleStore(
      withBody((b) => {
        b.widgets = { teethPlan: { formatVersion: 1, teeth: { '16': { plan: ['crown'] } } } };
      }),
    );
    await h.mount(page, '/cases/shared/sample-1');
    await mouth();
    expect(count()).toBe('0 of 1 tooth finished');
  });

  it('opens a small story sheet for a tooth that has one: found, planned, the steps with their stage, and where it stands', async () => {
    plugSampleStore(withBody(FULL, (b) => ((b.widgets as Record<string, { teeth: Record<string, unknown> }>).teeth!.teeth['36'] = { status: ['caries'] })));
    await h.mount(page, '/cases/shared/sample-1');
    await mouth();
    expect(sheet()).toBeNull();
    await tap(tooth('36'));
    await flush();
    const d = sheet()!;
    expect(d.querySelector('h2')!.textContent).toBe('Tooth 36 · lower left first molar');
    const story = d.querySelector('[data-tooth-story="36"]')!;
    expect(story.textContent).toContain('Found');
    expect(story.textContent).toContain('Planned');
    expect(story.textContent).toContain('Steps: 1 of 2 done');
    expect(story.querySelectorAll('[data-story-step]')).toHaveLength(2);
    const stages = [...story.querySelectorAll('[data-story-stage]')].map((x) => x.textContent);
    expect(stages).toHaveLength(2);
    expect(new Set(stages).size).toBe(2); // two different stages
    expect(story.querySelector('[data-story-step="access cavity"]')!.getAttribute('data-story-status')).toBe('done');
    expect(story.querySelector('[data-story-state]')!.textContent).toBe('In progress');
    // read only: the only button is the one that closes the sheet
    expect([...d.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Close']);
    await h.click(d.querySelector('button'));
    await flush(400);
    expect(sheet()).toBeNull();
  });

  it('a tooth with a finding only has a story but no state chip', async () => {
    plugSampleStore(withBody(FULL));
    await h.mount(page, '/cases/shared/sample-1');
    await mouth();
    await tap(tooth('31'));
    await flush();
    const story = sheet()!.querySelector('[data-tooth-story="31"]')!;
    expect(story.textContent).toContain('Found');
    expect(story.querySelector('[data-story-state]')).toBeNull();
  });

  it('makes buttons of the teeth that have a story and leaves every other tooth a picture', async () => {
    plugSampleStore(withBody(FULL));
    await h.mount(page, '/cases/shared/sample-1');
    const card = await mouth();
    const buttons = [...card.querySelectorAll<HTMLElement>('[data-fdi][role="button"]')].map((x) => x.getAttribute('data-fdi'));
    expect(buttons.sort()).toEqual(['11', '16', '21', '26', '31', '36', '46']);
    expect(tooth('18').getAttribute('role')).toBeNull();
    expect(tooth('18').getAttribute('tabindex')).toBeNull();
    expect(tooth('18').querySelector('[data-hit]')).toBeNull();
    expect(tooth('16').querySelector('[data-hit]')).not.toBeNull(); // the same invisible touch area the editor uses
    expect(tooth('16').getAttribute('aria-pressed')).toBeNull(); // nothing is selected here
    expect(tooth('36').getAttribute('aria-label')).toBe('Tooth 36 · lower left first molar, in progress');
    expect(tooth('26').getAttribute('aria-label')).toBe('Tooth 26 · upper left first molar, finished');
    expect(card.querySelectorAll('[tabindex="0"]')).toHaveLength(1); // one stop in the tab order
    expect(card.querySelector('svg[data-read-only]')!.getAttribute('role')).toBe('group');
  });

  it('works from the keyboard: Enter opens the story, the arrows walk only between teeth that have one', async () => {
    plugSampleStore(withBody(FULL));
    await h.mount(page, '/cases/shared/sample-1');
    await mouth();
    const key = (el: Element, k: string) => act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
    const first = h.q('[data-fdi][tabindex="0"]')!;
    first.focus();
    await key(first, 'ArrowRight');
    const next = document.activeElement as HTMLElement;
    expect(next.getAttribute('role')).toBe('button');
    expect(next).not.toBe(first);
    await key(next, 'Enter');
    await flush();
    expect(sheet()).not.toBeNull();
    expect(sheet()!.querySelector('[data-tooth-story]')!.getAttribute('data-tooth-story')).toBe(next.getAttribute('data-fdi'));
  });

  it('with no plan chart and no teeth on a step it shows the journey strip with the next step instead', async () => {
    await h.mount(page, '/cases/shared/sample-1');
    await flush(100);
    expect(h.q('[data-testid="progress-mouth"]')).toBeNull();
    expect(h.q('[data-testid="overview-journey"]')).not.toBeNull();
    expect(h.q('[data-testid="overview-next"]')!.textContent).toMatch(/^Next: /);
  });

  it('survives data from another device that makes no sense', async () => {
    const bad: Array<(b: Body) => void> = [
      (b) => void (b.widgets = { teethPlan: 'garbage', teeth: [1, 2, 3] } as never),
      (b) => void (b.widgets = { teethPlan: { teeth: { '16': 5, '99': { plan: 'x' }, '26': { plan: ['crown'] } }, _state: 7, labels: 'x' } } as never),
      (b) => void (b.journey = { v: 1, teeth: 'nope' } as never),
      (b) => void (b.widgets = { teethPlan: { formatVersion: 1, teeth: { '16': { plan: ['crown'] } } } }, (b.journey = { v: 1, teeth: { 'p:9|nothing': ['16', '99'], 'p:2|master cone fit': 'x' } } as never)),
    ];
    for (const f of bad) {
      plugSampleStore(withBody(f));
      await h.mount(page, '/cases/shared/sample-1');
      await flush(150);
      expect(h.q('[data-testid="team-panel-overview"]')).not.toBeNull();
      expect(h.q('[data-testid="progress-mouth"], [data-testid="overview-journey"]')).not.toBeNull(); // never an empty Overview
      await h.unmount();
    }
  });

  it('speaks Arabic: the title, the count in the right plural form and the sheet', async () => {
    await setLanguage('ar');
    plugSampleStore(withBody(FULL));
    await h.mount(page, '/cases/shared/sample-1');
    const card = await mouth();
    expect(card.querySelector('h2')!.textContent).toContain('التقدّم داخل الفم');
    expect(count()).toBe('انتهى علاج 2 من 6 أسنان · قيد التنفيذ: 2');
    expect(card.textContent).toContain('نقطة: قيد التنفيذ');
    await tap(tooth('36'));
    await flush();
    expect(sheet()!.querySelector('h2')!.textContent).toContain('36');
    expect(sheet()!.querySelector('[data-story-state]')!.textContent).toBe('قيد التنفيذ');
  });
});

describe('Your part', () => {
  const strip = () => h.q('[data-testid="next-step"]');

  it('shows a colleague the first step still to do with its stage, above the mouth, as the tour’s "your stage" anchor', async () => {
    plugSampleStore(withBody(FULL));
    await h.mount(page, '/cases/shared/sample-1');
    await mouth();
    const s = strip()!;
    expect(s.getAttribute('data-tour')).toBe('my-stage');
    expect(h.all('[data-tour="my-stage"]')).toHaveLength(1);
    // ONE card: "Your part · <stage>", "Next", the step, and the two buttons
    expect(s.textContent).toContain('Your part');
    expect(s.textContent).toContain('Next');
    expect(h.q('[data-testid="next-step-text"] strong')!.textContent).toBe('Master cone fit');
    expect(h.q('[data-testid="next-step-text"]')!.textContent).toBe('Master cone fit');
    expect(h.btn('Mark done')).toBeDefined();
    expect(h.btn('Open my stage')).toBeDefined();
    expect(s.compareDocumentPosition(h.q('[data-testid="progress-mouth"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('Mark done writes exactly one step entry and moves on to the next step; the last one says the part is finished', async () => {
    const { store } = plugSampleStore();
    const append = vi.spyOn(store, 'append');
    await h.mount(page, '/cases/shared/sample-1');
    await flush(50);
    const text = () => h.q('[data-testid="next-step-text"] strong')?.textContent ?? null;
    expect(text()).toBe('Master cone fit');
    await h.click(h.q('[data-testid="next-mark-done"]'));
    await flush();
    expect(append).toHaveBeenCalledTimes(1);
    const entry = append.mock.calls[0]![1];
    expect(entry).toMatchObject({ type: 'step_status', stageId: 'p:2', stepKey: 'master cone fit', status: 'done', by: { userId: ME.userId } });
    expect(text()).toBe('Warm vertical / lateral obturation');
    expect(h.q('[data-testid="team-ring"]')!.getAttribute('aria-label')).toMatch(/steps done$/);
    for (let i = 0; i < 6 && h.q('[data-testid="next-mark-done"]'); i++) {
      await h.click(h.q('[data-testid="next-mark-done"]'));
      await flush();
    }
    expect(h.q('[data-testid="next-mark-done"]')).toBeNull();
    expect(h.q('[data-testid="next-step-finished"]')!.textContent).toBe('Your part is finished. Thank you.');
    expect(append.mock.calls.every((c) => (c[1] as { status?: string }).status === 'done')).toBe(true);
    expect(new Set(append.mock.calls.map((c) => (c[1] as { stepKey: string }).stepKey)).size).toBe(append.mock.calls.length); // each step once
    expect(h.btn('Open my stage')).toBeDefined();
  });

  it('puts a failed write back and tells the colleague, and the same step stays next', async () => {
    const { store } = plugSampleStore();
    vi.spyOn(store, 'append').mockRejectedValue(new Error('offline'));
    await h.mount(page, '/cases/shared/sample-1');
    await flush(50);
    await h.click(h.q('[data-testid="next-mark-done"]'));
    await flush(50);
    expect(h.q('[data-testid="next-step-text"] strong')!.textContent).toBe('Master cone fit');
    expect(h.btn('Mark done')!.disabled).toBe(false);
  });

  it('Open my stage goes to the Track tab, at the stage', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    await h.mount(page, '/cases/shared/sample-1');
    await flush(50);
    await h.click(h.q('[data-testid="next-open-stage"]'));
    await flush();
    expect(where()).toBe('/cases/shared/sample-1?tab=track');
    expect(document.activeElement).toBe(h.q('[data-stage="p:2"]'));
  });

  it('is not shown to the lead, to a viewer, or to a colleague with no stage', async () => {
    await h.mount(page, '/cases/shared/sample-2');
    await flush(50);
    expect(strip()).toBeNull();
    await h.unmount();
    plugSampleStore(asRole('viewer'));
    await h.mount(page, '/cases/shared/sample-1');
    await flush(50);
    expect(strip()).toBeNull();
    await h.unmount();
    plugSampleStore((c) => ({ ...c, members: c.members.map((m) => (m.userId === ME.userId ? { ...m, stageIds: [] } : m)) }));
    await h.mount(page, '/cases/shared/sample-1');
    await flush(50);
    expect(strip()).toBeNull();
    expect(h.q('[data-tour="my-stage"]')).toBeNull();
  });

  it('speaks Arabic', async () => {
    await setLanguage('ar');
    await h.mount(page, '/cases/shared/sample-1');
    await flush(50);
    expect(strip()!.textContent).toContain('دورك');
    expect(h.btn('تم الإنجاز')).toBeDefined();
    expect(h.btn('افتح مرحلتي')).toBeDefined();
  });
});

describe('Make your own case', () => {
  const guest = () => h.q('[data-testid="team-guest-card"]');
  const real = (c: SharedCase): SharedCase => ({ ...c, sample: false });
  beforeEach(async () => {
    await openUserDb(ME.userId);
  });
  afterEach(async () => {
    closeUserDb();
    await deleteUserDb(ME.userId);
    useNewCase.getState().hide();
  });

  it('is offered to a colleague with no case of their own, with a way to start one and a way to see how it works', async () => {
    plugSampleStore(real);
    await h.mount(page, '/cases/shared/sample-1');
    await flush(80);
    const card = guest()!;
    expect(card.querySelector('h2')!.textContent).toBe('Make your own case and invite your team');
    expect(card.textContent).toContain('Turn your photos and notes into a presentation in minutes, and work on it with your colleagues.');
    expect(h.q('[data-testid="team-panel-overview"]')!.firstElementChild!.lastElementChild).toBe(card); // at the bottom
    await h.click(h.btn('New case'));
    expect(useNewCase.getState().open).toBe(true);
    await h.click(h.btn('See how it works'));
    await flush();
    expect(where()).toBe('/how-it-works?part=1');
  });

  it('stays away from the lead, from the sample case, and from a dentist who already has a case', async () => {
    plugSampleStore(real);
    await h.mount(page, '/cases/shared/sample-2');
    await flush(80);
    expect(guest()).toBeNull(); // the lead
    await h.unmount();
    plugSampleStore();
    await h.mount(page, '/cases/shared/sample-1');
    await flush(80);
    expect(guest()).toBeNull(); // the sample case
    await h.unmount();
    await db.cases.put(blankCase(getSpecialty('endo')));
    plugSampleStore(real);
    await h.mount(page, '/cases/shared/sample-1');
    await flush(80);
    expect(guest()).toBeNull();
  });

  it('a case in the trash does not count as a case of their own', async () => {
    await db.cases.put({ ...blankCase(getSpecialty('endo')), deletedAt: Date.now() });
    plugSampleStore(real);
    await h.mount(page, '/cases/shared/sample-1');
    await flush(80);
    expect(guest()).not.toBeNull();
  });

  it('is put away with Dismiss, and stays away next time', async () => {
    plugSampleStore(real);
    await h.mount(page, '/cases/shared/sample-1');
    await flush(80);
    await h.click(h.q('[data-testid="team-guest-dismiss"]'));
    await flush();
    expect(guest()).toBeNull();
    expect(await kvGet<boolean>(GUEST_CARD_DISMISSED_KEY, false)).toBe(true);
    await h.unmount();
    plugSampleStore(real);
    await h.mount(page, '/cases/shared/sample-1');
    await flush(80);
    expect(guest()).toBeNull();
  });

  it('speaks Arabic', async () => {
    await setLanguage('ar');
    plugSampleStore(real);
    await h.mount(page, '/cases/shared/sample-1');
    await flush(80);
    expect(guest()!.querySelector('h2')!.textContent).toBe('أنشئ حالتك الخاصة وادعُ فريقك');
    expect(h.btn('حالة جديدة')).toBeDefined();
    expect(h.btn('شاهد كيف يعمل')).toBeDefined();
  });
});
