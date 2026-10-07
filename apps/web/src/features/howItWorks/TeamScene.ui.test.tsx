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

/** Scene 22 "Work on a case together" and the owner's Team cases switch: off, the story is the 21 scenes of before; on, it has 22. */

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
const tick = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
async function headline(text: string) {
  for (let i = 0; i < 60; i++) {
    if (host!.querySelector('h2')?.textContent === text) return;
    await act(async () => new Promise<void>((r) => realSetTimeout(r, 25)));
  }
  throw new Error(`headline never became "${text}": "${host!.querySelector('h2')?.textContent}"`);
}

describe('scene 22 with the Team cases switch OFF', () => {
  it('the story is exactly as before: 21 segments, "Scene 1 of 21", and a link to scene 22 starts at the first scene', () => {
    mount('/how-it-works?scene=22');
    expect(segments()).toBe(21);
    expect(host!.querySelector('[data-segment="22"]')).toBeNull();
    expect(current()).toBe('1');
    expect(live()).toContain('Scene 1 of 21:');
  });

  it('scene 21 is the last one: the story goes on to the call to action', async () => {
    mount('/how-it-works?scene=21');
    expect(current()).toBe('21');
    await tick(3300);
    await headline('Ready when you are');
    expect(current()).toBeNull();
  });

  it('the switch counts only when the licence card and the public config both say on (one of them is not enough)', () => {
    for (const [licence, config] of [[true, false], [false, true]] as const) {
      setTeams(licence, config);
      mount('/how-it-works');
      expect(segments(), `licence ${licence} config ${config}`).toBe(21);
      act(() => root!.unmount());
      host!.remove();
    }
  });
});

describe('scene 22 with the Team cases switch ON', () => {
  beforeEach(() => setTeams(true, true));

  it('the story has 22 segments, and ?scene=22 opens "Work on a case together"', () => {
    mount('/how-it-works?scene=22');
    expect(segments()).toBe(22);
    expect(current()).toBe('22');
    expect(host!.querySelector('h2')!.textContent).toBe('Work on a case together');
    expect(host!.querySelector('[data-testid="story-step-label"]')!.textContent).toBe('Team cases');
    expect(host!.textContent).toContain('The case stays locked: only the people you invite can open it.');
    expect(live()).toBe(
      'Scene 22 of 22: Work on a case together. Invite a colleague by name, or send a link. The case stays locked: only the people you invite can open it. They comment on a stage, tick their own steps and add photos. When they suggest a change, you accept it.',
    );
    expect(stage().getAttribute('aria-hidden')).toBe('true');
  });

  it('plays on from scene 21 to 22 and then to the call to action', async () => {
    mount('/how-it-works?scene=21');
    expect(current()).toBe('21');
    await tick(3300);
    await headline('Work on a case together');
    expect(current()).toBe('22');
    await tick(3300);
    await headline('Ready when you are');
  });

  it('the drawing holds every state of the four beats and says the case is locked (motion shows them in turn)', () => {
    mount('/how-it-works?scene=22');
    const text = stage().textContent ?? '';
    for (const w of ['Implant case', 'Locked: only the invited', 'Invite', 'Joined', 'Dr. Sara', 'I can do this on Monday', 'Sutures', 'Suggested change', 'Add a step: Graft', 'Accept', 'Accepted']) {
      expect(text, w).toContain(w);
    }
  });

  it('under reduced motion it shows the end state (joined, ticked, accepted), draws no pointer and runs no fill', () => {
    reduced = true;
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
    expect(live()).toContain('المشهد 22 من 22');
    expect(live()).toContain('تبقى الحالة مقفلة: لا يفتحها إلا من تدعوهم');
    expect(stage().textContent).toContain('مقفلة: للمدعوين فقط');
    expect(stage().textContent).toContain('تعديل مقترح');
    expect(stage().querySelector<HTMLElement>('[data-artboard] > div')!.style.direction).toBe('ltr');
    expect(stage().querySelectorAll('[dir="auto"]').length).toBeGreaterThan(0);
  });

  it('has the headline, the line, the label and every word of the drawing in both languages (no missing translation keys)', async () => {
    const keys = ['s22Title', 's22Body', 'label22', 'teamCaseName', 'teamLocked', 'teamInvite', 'teamJoined', 'teamComment', 'teamSuggested', 'teamAddStep', 'teamAccept', 'teamAccepted'];
    for (const lng of ['en', 'ar']) {
      await i18n.changeLanguage(lng);
      const missing = keys.filter((k) => !i18n.exists(`howItWorks.${k}`) || i18n.t(`howItWorks.${k}`) === `howItWorks.${k}`);
      expect(missing, lng).toEqual([]);
    }
  });
});
