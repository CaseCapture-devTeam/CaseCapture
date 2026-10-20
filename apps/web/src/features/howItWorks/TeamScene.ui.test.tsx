import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { useNewCase } from '@/features/cases/newCase';
import HowItWorksPage from './HowItWorksPage';
import { chooseMotion } from '@/features/motion/testkit';

/** The team-only scenes 22 "Work on a case together" and 26 "Never miss your turn" and the owner's Team cases switch: off, the story has 29 scenes (without 22 and 26); on, it has 31 (22 and 26 are the last two scenes of part 2). */

const realSetTimeout = globalThis.setTimeout;
let root: Root | null = null;
let host: HTMLElement | null = null;
let reduced = false;
const realMatchMedia = window.matchMedia;

/** The switch as the app reads it: on only when the licence card AND the public config both say on. */
function setTeams(licence: boolean, config: boolean) {
  useSession.setState({ licence: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, teams: licence } } as never });
  useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, teams: config } } as never });
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  reduced = false;
  chooseMotion('auto');
  window.matchMedia = ((q: string) => ({
    matches: reduced && q.includes('prefers-reduced-motion'),
    media: q,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  useSession.setState({ status: 'signedOut', user: null, licence: null });
  useAppConfig.setState({ config: null });
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true, patch: (p) => useSettings.setState(p) });
  useNewCase.setState({ open: false });
});
afterEach(async () => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  vi.useRealTimers();
  window.matchMedia = realMatchMedia;
  useSession.setState({ licence: null });
  useAppConfig.setState({ config: null });
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
});

function mount(url = '/how-it-works') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/how-it-works" element={<HowItWorksPage standalone />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  return host;
}
const live = () => host!.querySelector('[data-testid="story-live"]')!.textContent ?? '';
const current = () => host!.querySelector('[aria-current="step"]')?.getAttribute('data-segment') ?? null;
const stage = () => host!.querySelector('[data-testid="story-stage"]')!;
const segments = () => host!.querySelectorAll('[data-segment]').length;
const segmentNos = () => [...host!.querySelectorAll('[data-segment]')].map((s) => s.getAttribute('data-segment'));
const card = (n: number) => host!.querySelector<HTMLElement>('[data-testid="story-parts"] [data-part="' + n + '"]')!;
const tick = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
async function headline(text: string) {
  for (let i = 0; i < 60; i++) {
    if (host!.querySelector('h2')?.textContent === text) return;
    await act(async () => new Promise<void>((r) => realSetTimeout(r, 25)));
  }
  throw new Error(`headline never became "${text}": "${host!.querySelector('h2')?.textContent}"`);
}

describe('scenes 22 and 26 with the Team cases switch OFF', () => {
  it('the story has parts of 12, 11 and 11 scenes (34 in all), and a link to scene 22 or 26 starts at the first scene of part 1', () => {
    for (const n of [22, 26]) {
      mount(`/how-it-works?scene=${n}`);
      expect(segments()).toBe(12);
      expect(host!.querySelector(`[data-segment="${n}"]`)).toBeNull();
      expect(current()).toBe('1');
      expect(live()).toContain('Scene 1 of 12:');
      expect(card(2).textContent).toContain('11 scenes · about 35 s');
      expect(card(3).textContent).toContain('11 scenes · about 35 s');
      act(() => root!.unmount());
      host!.remove();
    }
    mount('/how-it-works?part=2');
    expect(segmentNos()).toEqual(['14', '24', '32', '18', '19', '20', '15', '31', '10', '30', '35']);
    act(() => root!.unmount());
    host!.remove();
    mount('/how-it-works?loop=1');
    expect(segments()).toBe(34);
    expect(host!.querySelector('[data-segment="22"]')).toBeNull();
    expect(host!.querySelector('[data-segment="26"]')).toBeNull();
    for (const n of [23, 24, 25, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36]) expect(host!.querySelector(`[data-segment="${n}"]`)).not.toBeNull();
  });

  it('scene 29 is the last one (the end of part 3): the story goes on to the call to action', async () => {
    mount('/how-it-works?scene=21');
    expect(current()).toBe('21');
    await tick(3300);
    expect(current()).toBe('13');
    await tick(3300);
    expect(current()).toBe('27');
    await tick(3300);
    expect(current()).toBe('29');
    await tick(3300);
    await headline('Ready when you are');
    expect(current()).toBeNull();
  });

  it('the switch counts only when the licence card and the public config both say on (one of them is not enough)', () => {
    for (const [licence, config] of [[true, false], [false, true]] as const) {
      setTeams(licence, config);
      mount('/how-it-works');
      expect(segments(), `licence ${licence} config ${config}`).toBe(12);
      act(() => root!.unmount());
      host!.remove();
      mount('/how-it-works?loop=1');
      expect(segments(), `licence ${licence} config ${config}`).toBe(34);
      act(() => root!.unmount());
      host!.remove();
    }
  });
});

describe('scenes 22 and 26 with the Team cases switch ON', () => {
  beforeEach(() => setTeams(true, true));

  it('part 2 has 13 scenes and ends with scenes 22 and 26; ?scene=22 opens "Work on a case together" there', () => {
    mount('/how-it-works?scene=22');
    expect(segments()).toBe(13);
    expect(segmentNos()).toEqual(['14', '24', '32', '18', '19', '20', '15', '31', '10', '30', '35', '22', '26']);
    expect(card(2).textContent).toContain('13 scenes · about 40 s');
    expect(card(2).getAttribute('aria-pressed')).toBe('true');
    expect(current()).toBe('22');
    expect(host!.querySelector('h2')!.textContent).toBe('Work on a case together');
    expect(host!.querySelector('[data-testid="story-step-label"]')!.textContent).toBe('Team cases');
    expect(host!.textContent).toContain('The case stays locked: only the people you invite can open it.');
    expect(live()).toBe(
      'Scene 12 of 13: Work on a case together. Invite a colleague by name, or send a link. The case stays locked: only the people you invite can open it. They comment on a stage, tick their own steps and add photos. When they suggest a change, you accept it.',
    );
    expect(stage().getAttribute('aria-hidden')).toBe('true');
  });

  it('plays on from scene 10 to 30, 35, 22 and 26 and then stops on the offer for part 3', async () => {
    mount('/how-it-works?scene=10');
    expect(current()).toBe('10');
    await tick(3300);
    await headline('Turn a case into a video');
    expect(current()).toBe('30');
    await tick(3300);
    await headline('Your shared links can earn');
    expect(current()).toBe('35');
    await tick(3300);
    await headline('Work on a case together');
    expect(current()).toBe('22');
    await tick(3300);
    await headline('Never miss your turn on a shared case');
    expect(current()).toBe('26');
    await tick(3300);
    await headline('Next: Your account, your way');
  });

  it('a looping link plays all 36 scenes part by part, with scenes 30, 35, 22 and 26 after scene 10', () => {
    mount('/how-it-works?loop=1&scene=10');
    expect(segments()).toBe(36);
    expect(segmentNos().slice(20, 26)).toEqual(['10', '30', '35', '22', '26', '11']);
    expect(current()).toBe('10');
  });

  it('the drawing holds every state of the four beats and says the case is locked (motion shows them in turn)', () => {
    mount('/how-it-works?scene=22');
    const text = stage().textContent ?? '';
    for (const w of ['Implant case', 'Locked: only the invited', 'Invite', 'Joined', 'Dr. Sara', 'I can do this on Monday', 'Sutures', 'Suggested change', 'Add a step: Graft', 'Accept', 'Accepted']) {
      expect(text, w).toContain(w);
    }
  });

  it('with Motion Off it shows the end state (joined, ticked, accepted), draws no pointer and runs no fill', () => {
    chooseMotion('off');
    mount('/how-it-works?scene=22');
    const text = stage().textContent ?? '';
    for (const w of ['Locked: only the invited', 'Joined', 'I can do this on Monday', 'Sutures', 'Suggested change', 'Accepted']) expect(text, w).toContain(w);
    expect(text).not.toContain('Invite');
    expect(stage().querySelector('svg.lucide-mouse-pointer-2')).toBeNull();
    expect(host!.querySelector('.story-fill')).toBeNull();
  });

  it('is in natural Arabic, right to left, and the picture itself does not mirror', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount('/how-it-works?scene=22');
    expect(host!.querySelector('h2')!.textContent).toBe('اعملوا على الحالة معًا');
    expect(host!.querySelector('[data-testid="story-step-label"]')!.textContent).toBe('الحالات المشتركة');
    expect(live()).toContain('المشهد 12 من 13');
    expect(live()).toContain('تبقى الحالة مقفلة: لا يفتحها إلا من تدعوهم');
    expect(stage().textContent).toContain('مقفلة: للمدعوين فقط');
    expect(stage().textContent).toContain('تعديل مقترح');
    expect(stage().querySelector<HTMLElement>('[data-artboard] > div')!.style.direction).toBe('ltr');
    expect(stage().querySelectorAll('[dir="auto"]').length).toBeGreaterThan(0);
  });

  it('has the headline, the line, the label and every word of the drawing in both languages (no missing translation keys)', async () => {
    const keys = ['s22Title', 's22Body', 'label22', 's26Title', 's26Body', 'label26', 'notifyText', 'notifyComment', 'notifyMention', 'notifyTurn', 'teamCaseName', 'teamLocked', 'teamInvite', 'teamJoined', 'teamComment', 'teamSuggested', 'teamAddStep', 'teamAccept', 'teamAccepted'];
    for (const lng of ['en', 'ar']) {
      await i18n.changeLanguage(lng);
      const missing = keys.filter((k) => !i18n.exists(`howItWorks.${k}`) || i18n.t(`howItWorks.${k}`) === `howItWorks.${k}`);
      expect(missing, lng).toEqual([]);
    }
  });

  it('scene 26 "Never miss your turn" is the last scene of part 2: a phone with the notification, a bell with a dot and what it tells you about', () => {
    mount('/how-it-works?scene=26');
    expect(current()).toBe('26');
    expect(host!.querySelector('h2')!.textContent).toBe('Never miss your turn on a shared case');
    expect(host!.querySelector('[data-testid="story-step-label"]')!.textContent).toBe('Notifications');
    expect(live()).toContain('Scene 13 of 13: Never miss your turn on a shared case. Your phone tells you when a colleague comments, mentions you or finishes the stage before yours, even when CaseCapture is closed.');
    expect(stage().getAttribute('aria-hidden')).toBe('true');
    const text = stage().textContent ?? '';
    for (const w of ['CaseCapture', 'Dr. Karim finished a stage. It’s your turn.', 'Comments', 'Mentions', 'Your turn']) expect(text, w).toContain(w);
    expect(stage().querySelector('svg.lucide-bell')).not.toBeNull();
  });

  it('scene 26 with Motion Off shows the notification and the bell at once, with nothing moving', () => {
    chooseMotion('off');
    mount('/how-it-works?scene=26');
    const text = stage().textContent ?? '';
    for (const w of ['Dr. Karim finished a stage. It’s your turn.', 'Comments', 'Mentions', 'Your turn']) expect(text, w).toContain(w);
    expect(host!.querySelector('.story-fill')).toBeNull();
  });

  it('scene 26 is in natural Arabic, right to left', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount('/how-it-works?scene=26');
    expect(host!.querySelector('h2')!.textContent).toBe('لا يفوتك دورك في الحالة المشتركة');
    expect(host!.querySelector('[data-testid="story-step-label"]')!.textContent).toBe('الإشعارات');
    expect(live()).toContain('المشهد 13 من 13');
    expect(stage().textContent).toContain('د. كريم أنهى مرحلة. جاء دورك.');
    expect(stage().querySelector<HTMLElement>('[data-artboard] > div')!.style.direction).toBe('ltr');
  });
});
