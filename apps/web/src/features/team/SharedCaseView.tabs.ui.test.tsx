import { act } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetSeenMemory, readSeen, writeSeen } from './seen';
import { ME, NOW, asRole, flush, harness, plugSampleStore, resetTeamTest, setLanguage, setScreenWidth, setTeams } from './testKit';
import { tourBus } from './tour/hook';
import type { SharedCase } from './store';
import SharedCaseView from './SharedCaseView';

/** The page's header card and its five tabs, which are also the chain of the case (Overview, Diagnose, Plan, Track, Activity): roles, keyboard, the address, the strip with the viewer's own part, the waiting box, the activity badge, the records. */

const h = harness();
function Where() {
  return <i data-testid="where">{useLocation().search}</i>;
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
    <Route path="/cases/shared" element={<div>list page</div>} />
  </Routes>
);
const DAY = 86_400_000;
const where = () => h.q('[data-testid="where"]')!.textContent;
const tabBtn = (name: string) => h.q(`[data-testid="team-tab-${name}"]`)!;
const selected = () => h.all('[role="tab"]').filter((b) => b.getAttribute('aria-selected') === 'true').map((b) => b.getAttribute('data-testid'));
const stage = (id: string) => h.q(`[data-stage="${id}"]`)!;
const tabTo = async (name: string) => {
  await h.click(tabBtn(name));
  await flush();
};
const key = (el: Element, k: string) => act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
const stagesOf = (ids: string[]) => (c: SharedCase): SharedCase => ({ ...c, members: c.members.map((m) => (m.userId === ME.userId ? { ...m, stageIds: ids } : m)) });
const withBody = (fn: (b: SharedCase['body']) => void) => (c: SharedCase): SharedCase => {
  const body = structuredClone(c.body);
  fn(body);
  return { ...c, body };
};
const strip = () => h.q('[data-testid="team-part"]')!.textContent!;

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
});

describe('the tabs', () => {
  it('are a real tab list of five, Overview open by default, with one panel on screen', async () => {
    await h.mount(page, '/cases/shared/sample-1');
    const list = h.q('[role="tablist"]')!;
    expect(list.getAttribute('data-tour')).toBe('tabs');
    // each tab's name carries its numbers
    expect(h.all('[role="tab"]').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Overview',
      expect.stringMatching(/^Diagnose, \d+ found$/),
      expect.stringMatching(/^Plan, \d+ planned/),
      expect.stringMatching(/^Track, \d+ of \d+ steps$/),
      expect.stringMatching(/^Activity/),
    ]);
    expect(selected()).toEqual(['team-tab-overview']);
    expect(h.all('[role="tabpanel"]')).toHaveLength(1);
    const panel = h.q('[role="tabpanel"]')!;
    expect(panel.getAttribute('aria-labelledby')).toBe('team-tab-overview');
    expect(tabBtn('overview').getAttribute('aria-controls')).toBe(panel.id);
    expect(h.all('[role="tab"]').map((b) => b.tabIndex)).toEqual([0, -1, -1, -1, -1]);
    for (const n of ['overview', 'diagnose', 'plan', 'track', 'activity']) expect(h.q(`[data-tour="tab-${n}"]`)).toBe(tabBtn(n));
    expect(where()).toBe('');
    expect(h.q('[data-testid="next-step"]')).not.toBeNull(); // the viewer's next step, on the Overview
    expect(h.q('[data-stage]')).toBeNull(); // the stages themselves are in the Track tab
  });

  it('open on a tap, say so, and keep the choice in the address without adding a history entry', async () => {
    await h.mount(page, '/cases/shared/sample-1');
    await tabTo('track');
    expect(selected()).toEqual(['team-tab-track']);
    expect(where()).toBe('?tab=track');
    expect(h.all('[data-stage]')).toHaveLength(4);
    expect(h.q('[data-testid="team-panel-overview"]')).toBeNull();
    await tabTo('overview');
    expect(where()).toBe('');
  });

  it('the old addresses still work: journey opens Track and records opens Diagnose, and the address is left as it came', async () => {
    await h.mount(page, '/cases/shared/sample-1?tab=journey');
    expect(selected()).toEqual(['team-tab-track']);
    expect(where()).toBe('?tab=journey');
    expect(h.all('[data-stage]')).toHaveLength(4);
    await h.unmount();
    await h.mount(page, '/cases/shared/sample-1?tab=records');
    expect(selected()).toEqual(['team-tab-diagnose']);
    expect(h.q('[data-testid="diagnose-panel"]')).not.toBeNull();
    await tabTo('plan');
    expect(where()).toBe('?tab=plan');
    await h.unmount();
    await h.mount(page, '/cases/shared/sample-1?tab=constructor');
    expect(selected()).toEqual(['team-tab-overview']);
  });

  it('an old photos address opens the Overview with the photos dialog on top of it, and takes the tab off the address', async () => {
    await h.mount(page, '/cases/shared/sample-1?tab=photos');
    await flush(60);
    expect(selected()).toEqual(['team-tab-overview']);
    expect(h.q('[role="dialog"] [data-testid="photos-section"]')).not.toBeNull();
    expect(where()).toBe('');
  });

  it('a link can open a tab, and an unknown tab opens the Overview', async () => {
    await h.mount(page, '/cases/shared/sample-1?tab=activity');
    expect(selected()).toEqual(['team-tab-activity']);
    await h.unmount();
    await h.mount(page, '/cases/shared/sample-1?tab=nonsense');
    expect(selected()).toEqual(['team-tab-overview']);
  });

  it('move with the arrow keys, Home and End, and open the tab they land on', async () => {
    await h.mount(page, '/cases/shared/sample-1');
    await key(tabBtn('overview'), 'ArrowRight');
    expect(selected()).toEqual(['team-tab-diagnose']);
    expect(document.activeElement).toBe(tabBtn('diagnose'));
    await key(tabBtn('diagnose'), 'ArrowRight');
    expect(selected()).toEqual(['team-tab-plan']);
    await key(tabBtn('plan'), 'ArrowRight');
    expect(selected()).toEqual(['team-tab-track']);
    await key(tabBtn('track'), 'End');
    expect(selected()).toEqual(['team-tab-activity']);
    await key(tabBtn('activity'), 'ArrowRight');
    expect(selected()).toEqual(['team-tab-overview']); // wraps round
    await key(tabBtn('overview'), 'ArrowLeft');
    expect(selected()).toEqual(['team-tab-activity']);
    await key(tabBtn('activity'), 'Home');
    expect(selected()).toEqual(['team-tab-overview']);
  });

  it('turn the arrows around in Arabic', async () => {
    await setLanguage('ar');
    await h.mount(page, '/cases/shared/sample-1');
    await key(tabBtn('overview'), 'ArrowLeft');
    expect(selected()).toEqual(['team-tab-diagnose']);
    await key(tabBtn('diagnose'), 'ArrowRight');
    expect(selected()).toEqual(['team-tab-overview']);
    const names = h.all('[role="tab"]').map((b) => b.getAttribute('aria-label')!);
    for (const word of ['نظرة عامة', 'التشخيص', 'الخطة', 'المتابعة', 'النشاط']) expect(names.some((n) => n.startsWith(word))).toBe(true);
  });

  it('are 56px tall cells that fit their box with no sideways scrolling, and never cut a name (Overview and Activity keep their word on a phone, under the icon)', async () => {
    await h.mount(page, '/cases/shared/sample-1');
    const list = h.q('[role="tablist"]')!;
    expect(list.className).not.toContain('overflow-x');
    for (const b of h.all('[role="tab"]')) expect(b.className).toContain('min-h-14');
    // the row measures its own box (a container), not the screen
    expect(list.parentElement!.className).toContain('@container');
    for (const n of ['overview', 'activity']) {
      expect(tabBtn(n).className).toContain('min-w-14');
      expect(tabBtn(n).className).toContain('flex-col');
      // the word is there, visibly, whatever the size: never an icon alone
      expect(tabBtn(n).querySelector('[data-tab-name]')!.className).not.toContain('hidden');
      expect(tabBtn(n).getAttribute('aria-label')).toBeTruthy();
    }
    // every name is whole: it never truncates and never hides
    for (const n of ['diagnose', 'plan', 'track']) {
      const name = tabBtn(n).querySelector('[data-chapter-name]')!;
      expect(name.className).toContain('whitespace-nowrap');
      expect(name.className).not.toContain('truncate');
    }
    // the chapters say their numbers in two forms: the short one until the box is wide, the long one in a wide box
    expect(tabBtn('plan').querySelector('.\\@5xl\\:hidden')).not.toBeNull();
    expect(tabBtn('plan').querySelector('.\\@5xl\\:inline')).not.toBeNull();
    // no number circle on a narrow box (it was what pushed "Diagnose" out of its cell)
    expect(tabBtn('diagnose').querySelector('.hidden.\\@md\\:grid')).not.toBeNull();
  });
});

describe('the header card', () => {
  it('shows the ring with the steps done, the title, role, who leads, when it was updated, the team and the two quiet buttons (the next step is in the Your part card, not here)', async () => {
    await h.mount(page, '/cases/shared/sample-1');
    const ring = h.q('[data-testid="team-ring"]')!;
    expect(ring.getAttribute('role')).toBe('img');
    expect(ring.getAttribute('aria-label')).toMatch(/^\d+ of \d+ steps done$/);
    expect(Number(ring.dataset.total)).toBeGreaterThan(0);
    expect(h.q('h1')!.textContent).toBe('Sample case (demo): root canal');
    const head = h.q('[data-testid="team-header"]')!.textContent!;
    expect(head).toContain('Can edit');
    expect(head).toContain('Led by Dr. Sara Adel');
    expect(head).toContain('Updated');
    expect(h.q('[data-testid="team-next"]')).toBeNull();
    expect(h.q('[data-testid="team-people"]')!.textContent).toMatch(/\d+ dentists/);
    expect(h.q('[role="img"][aria-label^="Team:"]')).not.toBeNull();
    const help = h.q('[data-testid="team-help"]') as HTMLButtonElement;
    expect(help.dataset.tour).toBe('help');
    expect(help.textContent).toBe('How this page works');
    expect(h.q('[data-testid="leave-case"]')!.textContent).toBe('Leave this case');
  });

  it('never prints a time that is not known: a case whose only times are 0 says nothing instead of 1970', async () => {
    plugSampleStore((c) => ({ ...c, journals: c.journals.map((j) => j.map((e) => ({ ...e, at: 0 }))) }));
    await h.mount(page, '/cases/shared/sample-1');
    expect(h.q('[data-testid="updated"]')).toBeNull();
    expect(h.q('[data-testid="team-header"]')!.textContent).not.toMatch(/1970|Updated/);
  });

  it('the help button calls the tour when one is registered, and does nothing otherwise', async () => {
    await h.mount(page, '/cases/shared/sample-1');
    await h.click(h.q('[data-testid="team-help"]'));
    const open = vi.fn();
    tourBus.open = open;
    await h.click(h.q('[data-testid="team-help"]'));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('the lead has Manage sharing (when the case is on this device) and no Leave; others have Leave and no Manage', async () => {
    await h.mount(page, '/cases/shared/sample-2');
    expect(h.q('[data-testid="leave-case"]')).toBeNull();
    expect(h.q('[data-testid="team-help"]')).not.toBeNull();
    await h.unmount();
    await h.mount(page, '/cases/shared/sample-1');
    expect(h.q('[data-testid="manage-sharing"]')).toBeNull();
    expect(h.q('[data-testid="leave-case"]')).not.toBeNull();
  });

  it('keeps the "ends on" warning and the sample note in the header', async () => {
    plugSampleStore((c) => ({ ...c, endsAt: Date.now() + 5 * DAY }));
    await h.mount(page, '/cases/shared/sample-1');
    expect(h.q('[data-testid="team-header"] [data-testid="ends"]')!.textContent).toContain('unless someone works on it');
    expect(h.q('[data-testid="team-header"]')!.textContent).toContain('This is a preview of team cases with sample data.');
  });

  it('a contributor with one stage gets ONE Your part card: the stage, the next step and a button that goes to the stage', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    await h.mount(page, '/cases/shared/sample-1');
    const title = h.q('[data-testid="next-step-label"]')!.textContent!.replace('Your part · ', '');
    expect(title.length).toBeGreaterThan(0);
    // the header no longer carries a part strip or a "Next:" line: the card under the tabs is the only one
    expect(h.q('[data-testid="team-header"] [data-testid="next-step"]')).toBeNull();
    expect(h.all('[data-testid="next-step"]')).toHaveLength(1);
    expect(h.q('[data-testid="next-step-label"]')!.textContent).toBe(`Your part · ${title}`);
    expect(h.q('[data-testid="next-step"]')!.textContent).toContain('Next');
    expect(h.q('[data-testid="next-mark-done"]')!.textContent).toBe('Mark done');
    const go = h.q('[data-testid="next-open-stage"]')!;
    expect(go.textContent).toBe('Open my stage');
    await h.click(go);
    await flush();
    expect(selected()).toEqual(['team-tab-track']);
    expect(where()).toBe('?tab=track');
    expect(scroll).toHaveBeenCalled();
    expect(stage('p:2').querySelector('[data-stage-title]')!.textContent).toBe(title);
    expect(document.activeElement).toBe(stage('p:2'));
  });

  it('a contributor with several stages sees them joined, and one with none is told they can comment and suggest', async () => {
    plugSampleStore(stagesOf(['p:1', 'p:2']));
    await h.mount(page, '/cases/shared/sample-1?tab=journey');
    const a = stage('p:1').querySelector('[data-stage-title]')!.textContent!;
    const b = stage('p:2').querySelector('[data-stage-title]')!.textContent!;
    expect(h.q('[data-testid="next-step-label"]')!.textContent).toBe(`Your part · ${a} and ${b}`);
    expect(h.q('[data-testid="next-open-stage"]')!.textContent).toBe('Open my stages');
    await h.unmount();
    plugSampleStore(stagesOf([]));
    await h.mount(page, '/cases/shared/sample-1');
    expect(strip()).toContain('Your part');
    expect(strip()).toContain('You can comment and suggest changes on every stage.');
    expect(h.q('[data-testid="next-step"]')).toBeNull();
  });

  it('a viewer has no Your part card: the header already says they can only view', async () => {
    plugSampleStore(asRole('viewer'));
    await h.mount(page, '/cases/shared/sample-1');
    expect(h.q('[data-testid="team-part"]')).toBeNull();
    expect(h.q('[data-testid="next-step"]')).toBeNull();
    expect(h.q('[data-testid="team-header"]')!.textContent).toContain('Can only view');
  });

  it('the lead is told how many suggestions wait, with a Review button that brings them into view', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    await h.mount(page, '/cases/shared/sample-2?tab=journey');
    expect(strip()).toContain('You lead this case');
    expect(strip()).toContain('2 suggestions are waiting for your decision.');
    expect(h.q('[data-testid="team-part"] strong')!.textContent).toBe('2 suggestions');
    await h.click(h.btn('Review'));
    await flush();
    expect(selected()).toEqual(['team-tab-overview']);
    expect(document.activeElement).toBe(h.q('[data-tour="waiting"]'));
    expect(scroll).toHaveBeenCalled();
  });

  it('a lead with nothing waiting has no Your part card at all', async () => {
    plugSampleStore((c) => ({ ...c, journals: c.journals.map((j) => j.filter((e) => e.type !== 'proposal' && e.type !== 'proposal_decision')) }));
    await h.mount(page, '/cases/shared/sample-2');
    expect(h.q('[data-testid="team-part"]')).toBeNull();
    expect(h.btn('Review')).toBeUndefined();
  });
});

describe('the Overview', () => {
  it('shows the lead the suggestions that wait, with Accept and Decline, and the decided ones folded away', async () => {
    await h.mount(page, '/cases/shared/sample-2');
    const box = h.q('[data-tour="waiting"]')!;
    expect(box.querySelector('h2')!.textContent).toBe('Waiting for your decision');
    expect(box.querySelectorAll('[data-proposal][data-state="open"]')).toHaveLength(2);
    expect(box.textContent).toContain('Accept');
    // (was a native <details>; the shared SectionFold now: a real button, closed, with its content kept in the page)
    const folded = box.querySelector<HTMLElement>('[data-section-fold]')!;
    expect(folded.querySelector('button[aria-expanded]')!.getAttribute('aria-expanded')).toBe('false');
    expect(folded.textContent).toContain('Recently decided (1)');
    expect(folded.querySelector('[data-proposal][data-state="accepted"]')).not.toBeNull();
  });

  it('shows a colleague the same suggestions as "Waiting for the lead", with no buttons to decide', async () => {
    await h.mount(page, '/cases/shared/sample-1');
    const box = h.q('[data-tour="waiting"]')!;
    expect(box.querySelector('h2')!.textContent).toBe('Waiting for the lead');
    expect(box.querySelectorAll('[data-proposal][data-state="open"]')).toHaveLength(1);
    expect(h.btn('Accept')).toBeUndefined();
    expect(h.btn('Decline')).toBeUndefined();
  });

  it('shows no box at all when nothing is waiting', async () => {
    plugSampleStore((c) => ({ ...c, journals: c.journals.map((j) => j.filter((e) => e.type !== 'proposal' && e.type !== 'proposal_decision')) }));
    await h.mount(page, '/cases/shared/sample-1');
    expect(h.q('[data-tour="waiting"]')).toBeNull();
    expect(h.q('[data-proposal]')).toBeNull();
  });

  it('does not repeat the stages (they are in the Track tab) and, with no teeth to draw, shows the journey strip with the next step', async () => {
    await h.mount(page, '/cases/shared/sample-2');
    expect(h.q('[data-stage]')).toBeNull();
    expect(h.q('#team-now')).toBeNull();
    const card = h.q('[data-testid="overview-journey"]')!;
    expect(card.querySelector('h2')!.textContent).toBe('Where the case stands');
    expect(card.querySelector('nav')).not.toBeNull();
    expect(h.q('[data-testid="overview-next"]')!.textContent).toMatch(/^Next: /);
    expect(h.q('[data-testid="progress-mouth"]')).toBeNull();
  });

  it('lists the newest five things that happened, with a way to the whole list', async () => {
    await h.mount(page, '/cases/shared/sample-1');
    const rows = h.all('[data-testid="latest-activity"] [data-activity]');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThanOrEqual(5);
    await h.click(h.q('[data-testid="see-all-activity"]'));
    await flush();
    expect(selected()).toEqual(['team-tab-activity']);
  });

  it('lists the team with what each person may do, and marks the viewer', async () => {
    await h.mount(page, '/cases/shared/sample-1');
    const team = h.q('[data-testid="team-members"]')!;
    expect(team.querySelectorAll('li')).toHaveLength(3);
    expect(team.querySelector(`[data-member="${ME.userId}"]`)!.textContent).toContain('(you)');
    expect(team.querySelector(`[data-member="${ME.userId}"]`)!.textContent).toContain('Can edit: ');
    expect(team.querySelector('[data-member="sample-sara"]')!.textContent).toContain('Can edit every stage');
  });

  it('keeps Export for colleagues inside a closed disclosure, and the lead has none', async () => {
    await h.mount(page, '/cases/shared/sample-1');
    expect(h.q('[data-testid="export-disclosure"]')).toBeNull(); // a sample case has nothing to export
    await h.unmount();
    plugSampleStore((c) => ({ ...c, sample: false }));
    await h.mount(page, '/cases/shared/sample-1');
    const d = h.q('[data-testid="export-disclosure"]') as HTMLElement;
    expect(d.querySelector('button[aria-expanded]')!.getAttribute('aria-expanded')).toBe('false');
    expect(d.querySelector('button[aria-expanded]')!.textContent).toContain('Export this case');
    expect(d.querySelector('[data-testid="export-section"], [data-testid="export-off"]')).not.toBeNull();
    await h.unmount();
    plugSampleStore((c) => ({ ...c, sample: false }));
    await h.mount(page, '/cases/shared/sample-2');
    expect(h.q('[data-testid="export-disclosure"]')).toBeNull();
  });

  it('shows the patient block only when the lead shares the details', async () => {
    await h.mount(page, '/cases/shared/sample-1');
    expect(h.q('[data-testid="patient-block"]')).toBeNull();
    expect(h.q('[data-testid="patient-hidden"]')).toBeNull(); // the "not shared" line is for the Records tab
  });
});

describe('the Track tab', () => {
  it('lights the contributor\'s own stage, says whose the others are, and puts each tour anchor on exactly one card', async () => {
    await h.mount(page, '/cases/shared/sample-1?tab=track');
    expect(h.all('[data-stage][data-mine]').map((s) => s.getAttribute('data-stage'))).toEqual(['p:2']);
    expect(stage('p:2').textContent).toContain('Your stage');
    expect(stage('p:0').textContent).toContain('Owner: Dr. Sara Adel');
    expect(stage('x:sample-perio').textContent).toContain('Owner: Dr. Omar Nabil');
    for (const a of ['comments', 'suggest', 'add-photo', 'my-stage']) expect(h.all(`[data-tour="${a}"]`).length).toBeLessThanOrEqual(1);
    expect(stage('p:2').contains(h.q('[data-tour="comments"]'))).toBe(true); // a card of their own first
    expect(stage('p:2').contains(h.q('[data-tour="suggest"]'))).toBe(true);
    expect(stage('p:2').contains(h.q('[data-tour="add-photo"]'))).toBe(true);
    expect(stage('p:2').getAttribute('data-tour')).toBe('my-stage');
  });

  it('lights nothing for the lead and puts the anchors on the first card', async () => {
    await h.mount(page, '/cases/shared/sample-2?tab=track');
    expect(h.all('[data-stage][data-mine]')).toHaveLength(0);
    expect(stage('p:0').contains(h.q('[data-tour="comments"]'))).toBe(true);
    expect(h.q('[data-tour="suggest"]')).toBeNull();
    expect(h.q('[data-tour="add-photo"]')).toBeNull();
  });
});

describe('the Activity tab', () => {
  it('lists everything newest first, by day, and a row about a stage goes to that stage', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    await h.mount(page, '/cases/shared/sample-1?tab=activity');
    const panel = h.q('[data-testid="activity-panel"]')!;
    const days = [...panel.querySelectorAll('[data-day]')].map((d) => d.getAttribute('data-day')!);
    expect(days.length).toBeGreaterThan(1);
    expect(days).toEqual([...days].sort().reverse());
    expect(panel.querySelector('[data-activity="joined"]')!.textContent).toContain('joined the case');
    const row = [...panel.querySelectorAll('li button')].find((b) => b.textContent!.includes('ticked'))!;
    expect(row.getAttribute('aria-label')).toContain('Show the stage');
    expect(row.getAttribute('aria-label')).not.toContain('');
    await h.click(row);
    await flush();
    expect(selected()).toEqual(['team-tab-track']);
    expect(document.activeElement!.getAttribute('data-stage')).toBeTruthy();
    expect(panel.querySelector('li div') ?? panel).toBeTruthy();
  });

  it('shows a badge with what is new since the last visit, and clears it once the tab is open, keeping the marks on the rows', async () => {
    await writeSeen('sample-1', NOW - 2.5 * DAY);
    await h.mount(page, '/cases/shared/sample-1');
    await flush(50);
    const badge = h.q('[data-testid="team-tab-activity-badge"]')!;
    const n = Number(badge.textContent);
    expect(n).toBeGreaterThan(0);
    expect(tabBtn('activity').getAttribute('aria-label')).toContain(`${n} new`);
    await tabTo('activity');
    expect(h.q('[data-testid="team-tab-activity-badge"]')).toBeNull();
    expect(h.all('[data-activity][data-new]')).toHaveLength(n);
    expect(h.q('[data-activity][data-new]')!.textContent).toContain('New');
    expect((await readSeen('sample-1'))!).toBeGreaterThan(NOW - 2.5 * DAY);
  });

  it('a second visit has nothing new', async () => {
    await writeSeen('sample-1', NOW - 2.5 * DAY);
    await h.mount(page, '/cases/shared/sample-1?tab=activity');
    await flush(50);
    expect(h.all('[data-activity][data-new]').length).toBeGreaterThan(0);
    await h.unmount();
    await flush(30);
    await h.mount(page, '/cases/shared/sample-1');
    await flush(50);
    expect(h.q('[data-testid="team-tab-activity-badge"]')).toBeNull();
    await tabTo('activity');
    expect(h.all('[data-activity][data-new]')).toHaveLength(0);
  });

  it('leaving the page counts as having seen it', async () => {
    await writeSeen('sample-1', NOW - 2.5 * DAY);
    await h.mount(page, '/cases/shared/sample-1');
    await flush(50);
    await h.unmount();
    await flush(30);
    expect((await readSeen('sample-1'))!).toBeGreaterThan(NOW - DAY);
  });

  it('a first visit counts what others did since the viewer joined', async () => {
    await h.mount(page, '/cases/shared/sample-1');
    await flush(50);
    expect(Number(h.q('[data-testid="team-tab-activity-badge"]')!.textContent)).toBeGreaterThan(0);
  });

  it('says so when nothing has happened', async () => {
    plugSampleStore((c) => ({ ...c, journals: [], members: c.members.filter((m) => m.userId === ME.userId).map((m) => ({ ...m, role: 'lead' as const, stageIds: undefined })) }));
    await h.mount(page, '/cases/shared/sample-1?tab=activity');
    expect(h.q('[data-testid="activity-empty"]')!.textContent).toBe('Nothing has happened on this case yet.');
    expect(h.q('[data-testid="team-tab-activity-badge"]')).toBeNull();
  });
});

describe('the Diagnose and Plan tabs', () => {
  // the chart folds start open on a PC-wide screen
  beforeEach(() => setScreenWidth(1280));
  afterEach(() => setScreenWidth(null));
  const FINDINGS = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '18': { status: ['missing'] }, '16': { status: ['caries.deep'] }, '36': { status: ['caries'] } } };
  const PLAN = { formatVersion: 1, teeth: { '16': { plan: ['crown'] }, '18': { plan: ['extraction'] } } };

  it('draws the lead\'s two tooth charts as the read-only top-view mouth chart with plain summary rows', async () => {
    plugSampleStore(withBody((b) => void (b.widgets = { teeth: FINDINGS, teethPlan: PLAN })));
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    await flush(400);
    // Diagnose draws the findings chart only
    let charts = h.q('[data-testid="tooth-charts"]')!;
    expect(charts).not.toBeNull();
    expect(charts.querySelectorAll('svg[data-read-only][role="img"]')).toHaveLength(1);
    expect(charts.querySelector('[data-testid="chart-findings"] svg[data-read-only]')!.getAttribute('aria-label')).toMatch(/^Tooth chart: .*Missing: 18/);
    expect(charts.querySelector('[data-testid="chart-plan"]')).toBeNull();
    expect(charts.querySelectorAll('[role="button"], button, [tabindex], input, textarea, select')).toHaveLength(0);
    expect(charts.querySelectorAll('[data-status]').length).toBeGreaterThan(1);
    expect(charts.querySelector('[data-quadrant]')).toBeNull();
    await tabTo('plan');
    await flush(400);
    // Plan draws the planned-treatment chart only
    charts = h.q('[data-testid="tooth-charts"]')!;
    expect(charts.querySelectorAll('svg[data-read-only][role="img"]')).toHaveLength(1);
    expect(charts.querySelector('[data-testid="chart-plan"] svg[data-read-only]')!.getAttribute('aria-label')).toMatch(/^Planned treatment: /);
    expect(charts.querySelector('[data-testid="chart-findings"]')).toBeNull();
    expect(charts.querySelectorAll('[role="button"], button, [tabindex], input, textarea, select')).toHaveLength(0);
    expect(charts.querySelectorAll('[data-plan-summary-item]').length).toBeGreaterThan(0);
    // no printed side-view picture of a tooth chart any more
    expect(h.q('[data-testid="clinical-tools"] [data-tool="teeth"]')).toBeNull();
    expect(h.q('[data-testid="clinical-tools"] [data-tool="teethPlan"]')).toBeNull();
    expect(charts.querySelector('img')).toBeNull();
  });

  it('shows no tooth chart for a case that holds none, and does not crash on a damaged or unexpected value', async () => {
    for (const widgets of [undefined, { teeth: 'garbage', teethPlan: [1, 2] }, { teeth: { teeth: { '99': { status: ['caries'] }, '16': 'x', '17': { status: 5 } } }, teethPlan: { teeth: null } }, { teeth: null, teethPlan: 7 }]) {
      plugSampleStore(withBody((b) => void (b.widgets = widgets as never)));
      for (const tab of ['diagnose', 'plan']) {
        await h.mount(page, '/cases/shared/sample-1?tab=' + tab);
        await flush(150);
        expect(h.q('[data-testid="tooth-charts"]')).toBeNull();
        expect(h.q('[data-testid="' + tab + '-panel"]')).not.toBeNull();
        await h.unmount();
      }
    }
  });

  it('draws one chart when only one of the two holds data, and an unknown option still shows with its own word', async () => {
    plugSampleStore(withBody((b) => void (b.widgets = { teeth: { ...FINDINGS, teeth: { '16': { status: ['u_unknown0001'] } }, labels: { u_unknown0001: { en: 'Wedge defect', ar: 'عيب إسفيني' } } } })));
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    await flush(400);
    expect(h.q('[data-testid="chart-findings"]')).not.toBeNull();
    expect(h.q('[data-testid="chart-plan"]')).toBeNull();
    expect(h.q('[data-testid="chart-findings"]')!.textContent).toContain('Wedge defect');
    await tabTo('plan');
    await flush(100);
    expect(h.q('[data-testid="chart-plan"]')).toBeNull(); // nothing planned: no planning chart to draw
  });

  it('splits a plan value like "Veneer: 15, 14, 13" into a name and one chip per tooth, and keeps other text', async () => {
    plugSampleStore(withBody((b) => void (b.plan = [{ ...b.plan[0]!, id: 'row-a', label: 'Restorative', values: ['Veneer: 15, 14, 13', 'Whitening', 'Review in: two weeks'] }])));
    await h.mount(page, '/cases/shared/sample-1?tab=plan');
    await flush(100);
    const row = h.q('[data-plan-row="row-a"]')!;
    expect(row.querySelector('dt')!.textContent).toBe('Restorative');
    const values = [...row.querySelectorAll('[data-plan-value]')];
    expect(values).toHaveLength(3);
    expect(values[0]!.textContent).toContain('Veneer');
    expect([...values[0]!.querySelectorAll('[data-plan-teeth] span')].map((x) => x.textContent)).toEqual(['15', '14', '13']);
    expect(values[1]!.querySelector('[data-plan-teeth]')).toBeNull();
    expect(values[2]!.textContent).toBe('Review in: two weeks');
    expect(row.textContent).not.toContain(',');
    expect(row.querySelector('[data-plan-teeth]')!.getAttribute('dir')).toBe('ltr');
  });

  it('says so when the lead shared nothing clinical', async () => {
    plugSampleStore(
      withBody((b) => {
        b.widgets = {};
        b.findings = [];
        b.plan = [];
        b.problem = {};
      }),
    );
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    expect(h.q('[data-testid="diagnose-empty"]')!.textContent).toContain('Nothing has been recorded yet');
    expect(h.q('[data-testid="patient-hidden"]')).not.toBeNull();
  });
});

describe('Arabic and right to left, and the phone', () => {
  it('reads every tab in Arabic with no key left showing, and writes nothing with a physical left or right', async () => {
    await setLanguage('ar');
    plugSampleStore(withBody((b) => void (b.widgets = { teeth: { formatVersion: 1, teeth: { '16': { status: ['caries'] } } } })));
    for (const tab of ['overview', 'diagnose', 'plan', 'track', 'activity']) {
      await h.mount(page, `/cases/shared/sample-1?tab=${tab}`);
      await flush(tab === 'diagnose' || tab === 'plan' ? 400 : 50);
      const text = h.body();
      expect(text).not.toMatch(/\{\{|team\.page|team\.view|team\.card/);
      const html = h.q('[data-testid="team-header"]')!.outerHTML + h.q('[role="tablist"]')!.outerHTML + h.q('[role="tabpanel"]')!.outerHTML;
      expect(html).not.toMatch(/\b(ml|mr|pl|pr|left|right)-\d/);
      await h.unmount();
    }
    await h.mount(page, '/cases/shared/sample-1');
    expect(document.documentElement.dir).toBe('rtl');
    expect(h.q('[data-testid="team-help"]')!.textContent).toBe('كيف تعمل هذه الصفحة');
    expect(h.q('[data-testid="next-step-label"]')!.textContent).toMatch(/^دورك · /);
    expect(h.q('[data-testid="team-ring"]')!.getAttribute('aria-label')).toMatch(/^اكتملت/);
    expect(h.q('[data-testid="team-ring"] svg')!.getAttribute('class')).toContain('rtl:');
  });

  it('keeps the header and the panels inside a 360px screen by structure: things wrap, titles break, only tables scroll', async () => {
    plugSampleStore(withBody((b) => void (b.widgets = { teeth: { formatVersion: 1, teeth: { '16': { status: ['caries'] } } } })));
    await h.mount(page, '/cases/shared/sample-1');
    const head = h.q('[data-testid="team-header"]')!;
    expect(head.querySelector('h1')!.className).toContain('break-words');
    expect(head.innerHTML).toContain('flex-wrap');
    expect(h.q('[data-testid="next-step"]')!.className).toContain('flex-wrap');
    for (const tab of ['overview', 'diagnose', 'plan', 'track', 'activity']) {
      await tabTo(tab);
      await flush(tab === 'diagnose' || tab === 'plan' ? 300 : 20);
      const bad = h.all('[data-testid^="team-panel-"] *').filter((el) => /(^|\s)(min-w-\[(?!0)\d|w-\[\d{3,}px\]|w-\d{3,}(\s|$))/.test(el.getAttribute('class') ?? '') && !el.closest('.overflow-x-auto'));
      expect(bad.map((x) => x.className)).toEqual([]);
    }
  });
});
