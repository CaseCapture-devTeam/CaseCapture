import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
const t = (k: string) => i18n.t(k);
import { DEFAULT_SETTINGS, useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { useNewCase } from '@/features/cases/newCase';
import HowItWorksPage from './HowItWorksPage';
import { enter } from './Illustrations';
import { partScenes, scenesFor } from './logic';
import { chooseMotion } from '@/features/motion/testkit';

// Real timers for waiting on animations (the story's own clock runs on the fake ones).
const realSetTimeout = globalThis.setTimeout;
let root: Root | null = null;
let host: HTMLElement | null = null;
let reduced = false;
let phone = false;
const realMatchMedia = window.matchMedia;
const realFetch = globalThis.fetch;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  reduced = false;
  chooseMotion('auto');
  phone = false;
  window.matchMedia = ((q: string) => ({
    matches: (reduced && q.includes('prefers-reduced-motion')) || (phone && q.includes('max-width')),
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
  useSession.setState({ status: 'signedOut', user: null });
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true, patch: (p) => useSettings.setState(p) });
  useNewCase.setState({ open: false });
});
afterEach(async () => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  vi.useRealTimers();
  window.matchMedia = realMatchMedia;
  globalThis.fetch = realFetch;
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
});

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.pathname}</output>;
}

function mount(url = '/how-it-works', standalone = true) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MemoryRouter initialEntries={[url]}>
        <Where />
        <Routes>
          <Route path="/how-it-works" element={<HowItWorksPage standalone={standalone} />} />
          <Route path="*" element={<p>elsewhere</p>} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  return host;
}

/** A signed-in dentist reads the device note of the watched parts first, so the player appears a moment after the page: let that settle. */
async function settleNote() {
  for (let i = 0; i < 8; i++) await act(async () => void (await Promise.resolve()));
}

const live = () => host!.querySelector('[data-testid="story-live"]')!.textContent ?? '';
const btn = (label: string | RegExp) =>
  [...host!.querySelectorAll('button')].find((b) => (typeof label === 'string' ? b.getAttribute('aria-label') === label || b.textContent === label : label.test(b.getAttribute('aria-label') ?? b.textContent ?? '')));
const click = (el: Element | undefined | null) => act(() => (el as HTMLElement).click());
const tick = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
/** Let n scenes play out (one at a time: the clock for the next scene is only set once the screen has caught up). */
async function scenes(n: number) {
  for (let i = 0; i < n; i++) await tick(3200);
}
/** The scene on screen, in today's numbering (the segments carry the scene number), or null on an end card. */
const current = () => host!.querySelector('[aria-current="step"]')?.getAttribute('data-segment') ?? null;
const segments = () => [...host!.querySelectorAll('[data-segment]')].map((s) => s.getAttribute('data-segment'));
const counter = () => host!.querySelector('[data-testid="story-counter"]')?.textContent ?? '';
const card = (n: number) => host!.querySelector<HTMLElement>(`[data-testid="story-parts"] [data-part="${n}"]`)!;
const cards = () => [...host!.querySelectorAll<HTMLElement>('[data-testid="story-parts"] button')];
const pressed = () => cards().filter((c) => c.getAttribute('aria-pressed') === 'true').map((c) => c.getAttribute('data-part'));
const ticks = () => [...host!.querySelectorAll('[data-testid="part-watched"]')].map((el) => el.closest('button')!.getAttribute('data-part'));
const key = (k: string, target: EventTarget = document.body) => act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
/** Wait (real time) until the headline on screen is the one we expect: the old text fades out first. */
async function headline(text: string) {
  for (let i = 0; i < 60; i++) {
    if (host!.querySelector('h2')?.textContent === text) return;
    await act(async () => new Promise<void>((r) => realSetTimeout(r, 25)));
  }
  throw new Error(`headline never became "${text}": "${host!.querySelector('h2')?.textContent}"`);
}

/** The parts as a dentist without Team cases has them (scenes 22 and 26 do not exist for them): 12, 11 and 11 scenes. */
const OFF = scenesFor({ teams: false });
const PARTS: Record<1 | 2 | 3, number[]> = { 1: partScenes(1, OFF), 2: partScenes(2, OFF), 3: partScenes(3, OFF) };
/** Where a scene (today's number) is: its part, its 1-based position in it, and how many scenes the part has. */
function place(n: number) {
  for (const part of [1, 2, 3] as const) {
    const i = PARTS[part].indexOf(n);
    if (i >= 0) return { part, pos: i + 1, total: PARTS[part].length };
  }
  throw new Error(`no scene ${n}`);
}

describe('How it works: the story', () => {
  it('opens on scene 1 of part 1 with a step label, a headline, one supporting line, twelve progress segments and a page title', () => {
    mount();
    expect(host!.querySelector('h1')!.textContent).toBe('How it works');
    expect(host!.querySelector('[data-testid="story-step-label"]')!.textContent).toBe('Step 1 · Photos');
    expect(host!.querySelector('h2')!.textContent).toBe('Drop your photos in, they sort themselves');
    expect(host!.textContent).toContain('Three photos a row on your phone. Drag any photo to any category.');
    expect(segments()).toEqual(['1', '33', '34', '2', '3', '23', '4', '6', '7', '5', '8', '9']);
    expect(current()).toBe('1');
    expect(counter()).toBe('1 / 12');
    expect(document.title).toBe('How it works · CaseCapture');
    // The picture is decorative; each scene is announced politely instead.
    expect(host!.querySelector('[data-testid="story-stage"]')!.getAttribute('aria-hidden')).toBe('true');
    const status = host!.querySelector('[data-testid="story-live"]')!;
    expect(status.getAttribute('role')).toBe('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(live()).toBe('Scene 1 of 12: Drop your photos in, they sort themselves. Three photos a row on your phone. Drag any photo to any category.');
  });

  it('plays by itself, about 3 s per scene, and stops on the end card after the twelfth scene of the part (it never goes on by itself)', async () => {
    mount();
    await tick(3100);
    expect(current()).toBe('1');
    await tick(200);
    expect(current()).toBe('33');
    expect(counter()).toBe('2 / 12');
    expect(live()).toContain('Scene 2 of 12: Photos sort themselves by visit.');
    await scenes(10);
    expect(current()).toBe('9');
    expect(counter()).toBe('12 / 12');
    await tick(3200);
    expect(current()).toBeNull();
    await headline('Next: Treat, follow and share');
    expect(live()).toBe('Part 1 is finished. Next: Treat, follow and share. The treatment journey, your patient’s page and your team');
    // It stops there: nothing moves on its own any more, and part 2 does not start by itself.
    await tick(60_000);
    expect(host!.querySelector('h2')!.textContent).toBe('Next: Treat, follow and share');
    expect(pressed()).toEqual(['1']);
    expect(current()).toBeNull();
  });

  it('pause keeps the time left in the scene and play carries on from there', async () => {
    mount();
    await tick(2800);
    click(btn('Pause'));
    expect(btn('Play')).toBeDefined();
    await tick(30_000);
    expect(current()).toBe('1');
    click(btn('Play'));
    await tick(300);
    expect(current()).toBe('1');
    await tick(200);
    expect(current()).toBe('33');
  });

  it('pauses while the tab is hidden and resumes when it is back (only if it was playing)', async () => {
    mount();
    const setVisibility = (state: 'hidden' | 'visible') => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      act(() => void document.dispatchEvent(new Event('visibilitychange')));
    };
    await tick(1000);
    setVisibility('hidden');
    await tick(60_000);
    expect(current()).toBe('1');
    setVisibility('visible');
    await tick(2300);
    expect(current()).toBe('33');
    // Some phones report "hidden" twice in a row: it must still carry on when the page is back.
    setVisibility('hidden');
    setVisibility('hidden');
    await tick(60_000);
    expect(current()).toBe('33');
    setVisibility('visible');
    await tick(3300);
    expect(current()).toBe('34');
    // Paused by the dentist, then hidden and shown: it stays paused.
    click(btn('Pause'));
    setVisibility('hidden');
    setVisibility('visible');
    await tick(30_000);
    expect(current()).toBe('34');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  });

  it('previous, next and the segments move around inside the part; the scene text follows', async () => {
    mount();
    click(btn('Pause'));
    expect(btn('Previous scene')!.hasAttribute('disabled')).toBe(true);
    click(btn('Next scene'));
    expect(current()).toBe('33');
    click(btn('Next scene'));
    expect(current()).toBe('34');
    await headline('The app learns how you sort photos');
    click(btn('Previous scene'));
    expect(current()).toBe('33');
    click(btn(/^Go to scene 7:/)); // the buttons count positions in the part: the 7th is scene 4
    expect(current()).toBe('4');
    expect(live()).toContain('Plan: every problem gets a treatment');
    // Going by hand while paused stays paused.
    await tick(20_000);
    expect(current()).toBe('4');
  });

  it('arrow keys work, and are mirrored in Arabic', async () => {
    mount();
    click(btn('Pause'));
    key('ArrowRight');
    expect(current()).toBe('33');
    key('ArrowLeft');
    expect(current()).toBe('1');
    act(() => root!.unmount());
    host!.remove();

    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount();
    click(btn('إيقاف مؤقت'));
    key('ArrowLeft');
    expect(current()).toBe('33');
    key('ArrowRight');
    expect(current()).toBe('1');
  });

  it('keys typed into a field or a dialog are left alone', () => {
    mount();
    click(btn('Pause'));
    const input = document.createElement('input');
    host!.appendChild(input);
    key('ArrowRight', input);
    expect(current()).toBe('1');
  });

  it('a swipe steps through the scenes, towards the start of the line goes forward', () => {
    mount();
    click(btn('Pause'));
    const section = host!.querySelector('section')!;
    const swipe = (dx: number) => {
      act(() => void section.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 100 })));
      act(() => void section.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 200 + dx, clientY: 104 })));
    };
    swipe(-90);
    expect(current()).toBe('33');
    swipe(90);
    expect(current()).toBe('1');
    swipe(-10);
    expect(current()).toBe('1');
  });

  it('a swipe does not stop the story: it carries on by itself afterwards', async () => {
    mount();
    const section = host!.querySelector('section')!;
    act(() => void section.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 100 })));
    act(() => void section.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 100, clientY: 102 })));
    expect(current()).toBe('33');
    expect(btn('Pause')).toBeDefined();
    await tick(3300);
    expect(current()).toBe('34');
    // A plain tap (no drag) changes nothing either.
    act(() => void section.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 100 })));
    act(() => void section.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 201, clientY: 100 })));
    await tick(3300);
    expect(current()).toBe('2');
  });

  it('"Skip to the end" jumps to the end card of the part; "Watch again" replays the part from its first scene', async () => {
    mount();
    click(btn(/Skip to the end/));
    expect(current()).toBeNull();
    expect(counter()).toBe('12 / 12');
    expect(btn('Next scene')!.hasAttribute('disabled')).toBe(true);
    click(btn('Watch again'));
    expect(current()).toBe('1');
    expect(btn('Pause')).toBeDefined();
    await tick(3300);
    expect(current()).toBe('33');
  });

  it('?scene=N opens at that scene inside its part, and ?loop=1 plays on forever with no cards, no buttons and no call to action', async () => {
    mount('/how-it-works?scene=3&loop=1');
    expect(current()).toBe('3');
    expect(host!.querySelector('[data-testid="how-it-works"]')!.getAttribute('data-mode')).toBe('loop');
    // Clean for recording: no header, no cards, no controls, a visually hidden title; the progress stays and covers every scene part by part.
    expect(host!.querySelector('header')).toBeNull();
    expect(host!.querySelector('[data-testid="story-parts"]')).toBeNull();
    expect(btn('Next scene')).toBeUndefined();
    expect(btn('Pause')).toBeUndefined();
    expect(host!.querySelector('h1')!.className).toContain('sr-only');
    expect(segments()).toHaveLength(34);
    expect(segments().slice(11, 17)).toEqual(['9', '14', '24', '32', '18', '19']);
    await scenes(30);
    expect(current()).toBe('1');
    await scenes(5);
    expect(current()).not.toBeNull();
    expect(host!.querySelector('a[href="/register"]')).toBeNull();
  });
});

describe('How it works: the three parts', () => {
  it('shows three cards above the player: number, name, message, scene count and length', () => {
    mount();
    const group = host!.querySelector('[data-testid="story-parts"]')!;
    expect(group.getAttribute('role')).toBe('group');
    expect(group.getAttribute('aria-label')).toBe('Parts of the story');
    expect(cards()).toHaveLength(3);
    const [a, b, c] = cards();
    expect(a!.textContent).toContain('Make a case');
    expect(a!.textContent).toContain('From photos to a finished presentation');
    expect(a!.textContent).toContain('12 scenes · about 40 s');
    expect(b!.textContent).toContain('Treat, follow and share');
    expect(b!.textContent).toContain('The treatment journey, your patient’s page and your team');
    expect(b!.textContent).toContain('11 scenes · about 35 s');
    expect(c!.textContent).toContain('Your account, your way');
    expect(c!.textContent).toContain('Every device, your templates, updates, rewards and credits');
    expect(c!.textContent).toContain('11 scenes · about 35 s');
    expect(card(1).querySelector('[data-testid="part-number"]')!.textContent).toContain('1');
    // The cards come before the player.
    expect(card(1).compareDocumentPosition(host!.querySelector('section')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('the cards are buttons, 44px or more, with a clear state on the part that is playing', () => {
    mount();
    for (const c of cards()) {
      expect(c.tagName).toBe('BUTTON');
      expect(c.className).toContain('min-h-11');
    }
    expect(pressed()).toEqual(['1']);
    expect(card(1).getAttribute('aria-current')).toBe('true');
    expect(card(1).getAttribute('data-state')).toBe('playing');
    expect(card(1).textContent).toContain('Now playing');
    expect(card(2).getAttribute('aria-pressed')).toBe('false');
    expect(card(2).getAttribute('aria-current')).toBeNull();
    expect(card(2).textContent).not.toContain('Now playing');
  });

  it('a card switches the player to that part: its own segments, counter and first scene', async () => {
    mount();
    await tick(3300);
    expect(current()).toBe('33');
    click(card(2));
    expect(pressed()).toEqual(['2']);
    expect(segments()).toEqual(['14', '24', '32', '18', '19', '20', '15', '31', '10', '30', '35']);
    expect(current()).toBe('14');
    expect(counter()).toBe('1 / 11');
    expect(host!.querySelector('h2')!.textContent).toBe('Plan the whole treatment, tick it off as you go');
    expect(live()).toContain('Scene 1 of 11: Plan the whole treatment');
    // It plays by itself inside the part.
    await tick(3300);
    expect(current()).toBe('24');
    expect(counter()).toBe('2 / 11');
    click(card(3));
    expect(segments()).toEqual(['11', '25', '16', '28', '17', '36', '12', '21', '13', '27', '29']);
    expect(current()).toBe('11');
    expect(host!.querySelector('[data-view]')!.getAttribute('data-view')).toBe('part-3');
    // Choosing the part that is already playing starts it over.
    await tick(3300);
    expect(current()).toBe('25');
    click(card(3));
    expect(current()).toBe('11');
  });

  it('the controls stay inside the part: previous stops at its first scene, next at its end card, the keys and segments too', async () => {
    mount('/how-it-works?part=2');
    click(btn('Pause'));
    expect(btn('Previous scene')!.hasAttribute('disabled')).toBe(true);
    key('ArrowLeft');
    expect(current()).toBe('14');
    click(btn(/^Go to scene 11:/));
    expect(current()).toBe('35');
    expect(btn('Next scene')!.hasAttribute('disabled')).toBe(false);
    key('ArrowRight');
    expect(current()).toBeNull();
    await headline('Next: Your account, your way');
    expect(btn('Next scene')!.hasAttribute('disabled')).toBe(true);
    // Back from the end card to the last scene of the part (never into another part).
    click(btn('Previous scene'));
    expect(current()).toBe('35');
    expect(segments()).toHaveLength(11);
  });

  it('the end card of part 1 offers part 2 with Play; Play starts it, with the keyboard on the pause button, and nothing started before', async () => {
    mount();
    await scenes(12);
    await headline('Next: Treat, follow and share');
    const end = host!.querySelector('[data-testid="story-end"]')!;
    expect(end.getAttribute('data-end')).toBe('next');
    expect(end.textContent).toContain('The treatment journey, your patient’s page and your team');
    const play = btn('Play')!;
    expect(play.getAttribute('aria-label')).toBe('Play part 2: Treat, follow and share');
    expect(btn('Watch this part again')).toBeDefined();
    // The end card takes focus as it appears (a keyboard user lands on the next thing to do).
    expect(document.activeElement).toBe(host!.querySelector('h2'));
    click(play);
    expect(pressed()).toEqual(['2']);
    expect(current()).toBe('14');
    expect(counter()).toBe('1 / 11');
    expect(document.activeElement).toBe(btn('Pause'));
    await tick(3300);
    expect(current()).toBe('24');
  });

  it('"Watch this part again" plays the same part from its first scene', async () => {
    mount();
    await scenes(12);
    await headline('Next: Treat, follow and share');
    click(btn('Watch this part again'));
    expect(pressed()).toEqual(['1']);
    expect(current()).toBe('1');
    expect(counter()).toBe('1 / 12');
  });

  it('part 2 ends on an offer for part 3, and part 3 ends on the story’s own call to action', async () => {
    mount('/how-it-works?part=2');
    await scenes(11);
    await headline('Next: Your account, your way');
    expect(live()).toContain('Part 2 is finished. Next: Your account, your way.');
    click(btn('Play'));
    expect(pressed()).toEqual(['3']);
    expect(current()).toBe('11');
    await scenes(11);
    await headline('Ready when you are');
    expect(host!.querySelector('[data-testid="story-end"]')!.getAttribute('data-end')).toBe('finale');
    expect(host!.querySelector('a[href="/register"]')!.textContent).toBe('Create a free account');
    expect(btn('Play')).toBeUndefined();
  });

  it('ticks a part with "Watched" once it was played to its end, and only then', async () => {
    mount();
    expect(ticks()).toEqual([]);
    await scenes(6);
    expect(ticks()).toEqual([]);
    await scenes(6);
    expect(current()).toBeNull();
    expect(ticks()).toEqual(['1']);
    expect(card(1).textContent).toContain('Watched');
    expect(card(2).textContent).not.toContain('Watched');
    await headline('Next: Treat, follow and share');
    // Watching it again, or going to another part, keeps the tick; the next part gets its own when it ends.
    click(btn('Play'));
    expect(ticks()).toEqual(['1']);
    await scenes(11);
    expect(ticks()).toEqual(['1', '2']);
  });

  it('skipping to the end of a part is not watching it: no tick', async () => {
    mount();
    click(btn(/Skip to the end/));
    expect(current()).toBeNull();
    expect(ticks()).toEqual([]);
    // Stepping to the end by hand, scene by scene, is watching it.
    act(() => root!.unmount());
    host!.remove();
    mount('/how-it-works?scene=9');
    click(btn('Pause'));
    click(btn('Next scene'));
    expect(current()).toBeNull();
    expect(ticks()).toEqual(['1']);
  });

  it('a link to a scene, to a part and to a loop all land inside the right part', () => {
    mount('/how-it-works?scene=15');
    expect(pressed()).toEqual(['2']);
    expect(current()).toBe('15');
    expect(counter()).toBe('7 / 11');
    expect(live()).toContain('Scene 7 of 11: Your patient sees the plan and the progress.');
    act(() => root!.unmount());
    host!.remove();
    mount('/how-it-works?part=3');
    expect(pressed()).toEqual(['3']);
    expect(current()).toBe('11');
    act(() => root!.unmount());
    host!.remove();
    // A scene that is not in the part asked for starts the part at its first scene.
    mount('/how-it-works?part=3&scene=15');
    expect(current()).toBe('11');
  });

  it('?loop=1&part=2 loops that one part: no cards, no buttons, eleven segments', async () => {
    mount('/how-it-works?part=2&loop=1');
    expect(host!.querySelector('[data-testid="story-parts"]')).toBeNull();
    expect(btn('Pause')).toBeUndefined();
    expect(segments()).toEqual(['14', '24', '32', '18', '19', '20', '15', '31', '10', '30', '35']);
    expect(current()).toBe('14');
    await scenes(11);
    expect(current()).toBe('14');
    expect(host!.querySelector('[data-testid="story-end"]')).toBeNull();
  });

  it('a looping link without a part plays every scene part by part, and wraps from the last scene to the first', async () => {
    mount('/how-it-works?scene=21&loop=1');
    expect(current()).toBe('21');
    await tick(3300);
    expect(current()).toBe('13');
    await tick(3300);
    expect(current()).toBe('27');
    await tick(3300);
    expect(current()).toBe('29');
    await tick(3300);
    expect(current()).toBe('1');
    expect(host!.querySelector('a[href="/register"]')).toBeNull();
  });

  it('plays every scene part by part, each with its own headline', async () => {
    mount();
    const seen: number[] = [];
    for (const part of [1, 2, 3] as const) {
      if (part > 1) click(card(part));
      click(btn('Pause'));
      const track = PARTS[part];
      for (let i = 0; i < track.length; i++) {
        await headline(t(`howItWorks.s${track[i]}Title`));
        expect(current()).toBe(String(track[i]));
        expect(host!.querySelector('[data-testid="story-stage"]')!.children.length).toBeGreaterThan(0);
        seen.push(track[i]!);
        if (i < track.length - 1) click(btn('Next scene'));
      }
    }
    expect([...seen].sort((a, b) => a - b)).toEqual(OFF);
  }, 30_000);

  it('the cards read in natural Arabic, right to left, with the end card, the tick and the Play button', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount();
    expect(host!.querySelector('[data-testid="story-parts"]')!.getAttribute('aria-label')).toBe('أجزاء القصة');
    expect(card(1).textContent).toContain('أنشئ حالة');
    expect(card(1).textContent).toContain('من الصور إلى عرض جاهز');
    expect(card(1).textContent).toContain('12 مشهدًا · حوالي 40 ث');
    expect(card(1).textContent).toContain('يُعرض الآن');
    expect(card(2).textContent).toContain('عالِج وتابِع وشارِك');
    expect(card(2).textContent).toContain('رحلة العلاج وصفحة مريضك وفريقك');
    expect(card(2).textContent).toContain('11 مشهدًا · حوالي 35 ث');
    expect(card(3).textContent).toContain('حسابك على طريقتك');
    expect(card(3).textContent).toContain('كل أجهزتك وقوالبك والتحديثات والمكافآت');
    expect(counter()).toBe('1 / 12');
    expect(live()).toContain('المشهد 1 من 12');
    await scenes(12);
    await headline('التالي: عالِج وتابِع وشارِك');
    expect(card(1).textContent).toContain('تمت المشاهدة');
    expect(btn('تشغيل')!.getAttribute('aria-label')).toBe('تشغيل الجزء 2: عالِج وتابِع وشارِك');
    expect(btn('شاهد هذا الجزء مرة أخرى')).toBeDefined();
    expect(live()).toContain('انتهى الجزء 1. التالي: عالِج وتابِع وشارِك.');
    // The picture on the end card names the next part.
    expect(host!.querySelector('[data-testid="story-stage"]')!.textContent).toContain('الجزء 2');
  });
});

describe('How it works: "What’s new" (the playlist behind the chip on Home)', () => {
  it('?since=3 plays only the scenes added after version 3, shows a "What’s new" tag and selects no part', async () => {
    mount('/how-it-works?since=3');
    expect(host!.querySelector('[data-testid="story-news-tag"]')!.textContent).toBe('What’s new');
    expect(pressed()).toEqual([]);
    expect(segments()).toEqual(['33', '34', '23', '24', '32', '18', '19', '20', '31', '30', '35', '25', '28', '36', '21', '27', '29']);
    expect(counter()).toBe('1 / 17');
    expect(host!.querySelector('h2')!.textContent).toBe('Photos sort themselves by visit');
    expect(live()).toContain('Scene 1 of 17: Photos sort themselves by visit.');
    await scenes(16);
    expect(current()).toBe('29');
  });

  it('?since=1 plays everything added since the first nine scenes, part by part', () => {
    mount('/how-it-works?since=1');
    expect(segments()).toEqual(['33', '34', '23', '14', '24', '32', '18', '19', '20', '15', '31', '10', '30', '35', '11', '25', '16', '28', '17', '36', '12', '21', '13', '27', '29']);
    expect(counter()).toBe('1 / 25');
  });

  it('?since=6 (everything but the last ten scenes seen) plays exactly the scenes added since: the two photo scenes, step links, reminders, the case video, Pro links, the instant mirror, the app frame, recharge by screenshot and the public portfolio', async () => {
    mount('/how-it-works?since=6');
    expect(host!.querySelector('[data-testid="story-news-tag"]')!.textContent).toBe('What’s new');
    expect(segments()).toEqual(['33', '34', '32', '31', '30', '35', '28', '36', '27', '29']);
    expect(counter()).toBe('1 / 10');
    expect(host!.querySelector('h2')!.textContent).toBe('Photos sort themselves by visit');
    await scenes(9);
    expect(current()).toBe('29');
  });

  it('ends on "That’s what’s new" with "See the whole story", which goes to the parts', async () => {
    mount('/how-it-works?since=3');
    await scenes(17);
    expect(current()).toBeNull();
    await headline('That’s what’s new');
    expect(host!.querySelector('[data-testid="story-end"]')!.getAttribute('data-end')).toBe('news');
    expect(live()).toContain('That’s what’s new.');
    click(btn('See the whole story'));
    expect(host!.querySelector('[data-testid="story-news-tag"]')).toBeNull();
    expect(pressed()).toEqual(['1']);
    expect(segments()).toHaveLength(12);
    expect(current()).toBe('1');
  });

  it('a cards click leaves the playlist for that part', () => {
    mount('/how-it-works?since=3');
    click(card(3));
    expect(host!.querySelector('[data-testid="story-news-tag"]')).toBeNull();
    expect(pressed()).toEqual(['3']);
  });

  it('a version that is up to date has nothing to show, so the address is ignored and the story opens normally', () => {
    mount('/how-it-works?since=11');
    expect(host!.querySelector('[data-testid="story-news-tag"]')).toBeNull();
    expect(pressed()).toEqual(['1']);
  });

  it('reads in Arabic', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount('/how-it-works?since=3');
    expect(host!.querySelector('[data-testid="story-news-tag"]')!.textContent).toBe('الجديد');
    await scenes(17);
    await headline('هذا هو الجديد');
    expect(btn('شاهد القصة كاملة')).toBeDefined();
  });
});

describe('How it works: the parts on a phone (one compact row) and on a wide screen (three cards)', () => {
  const variant = () => host!.querySelector('[data-testid="story-parts"]')!.getAttribute('data-variant');

  it('a wide screen shows the three cards, with the message of each; "Now playing" becomes "Finished" on the end card', async () => {
    mount();
    expect(variant()).toBe('cards');
    expect(card(2).textContent).toContain('The treatment journey, your patient’s page and your team');
    expect(card(1).textContent).toContain('Now playing');
    click(btn(/Skip to the end/));
    await headline('Next: Treat, follow and share');
    expect(card(1).textContent).toContain('Finished');
    expect(card(1).textContent).not.toContain('Now playing');
    expect(card(1).getAttribute('data-state')).toBe('finished');
  });

  it('a phone shows ONE compact row of three 44 px segments and one line for the selected part, not three cards', () => {
    phone = true;
    mount();
    expect(variant()).toBe('segments');
    expect(cards()).toHaveLength(3);
    for (const c of cards()) {
      expect(c.className).toContain('h-11');
      expect(c.className).not.toContain('flex-col');
      expect(c.querySelector('[data-testid="part-number"]')).not.toBeNull();
    }
    expect(cards().map((c) => c.getAttribute('aria-label'))).toEqual(['Part 1: Make a case', 'Part 2: Treat, follow and share', 'Part 3: Your account, your way']);
    expect(pressed()).toEqual(['1']);
    expect(card(1).getAttribute('aria-current')).toBe('true');
    // One line, bold title and muted meta; the messages of the parts are not on the phone.
    const line = host!.querySelector('[data-testid="part-line"]')!;
    expect(line.textContent).toContain('Part 1 · Make a case');
    expect(line.querySelector('[data-testid="part-meta"]')!.textContent).toBe('12 scenes · about 40 s');
    expect(line.firstElementChild!.className).toContain('truncate');
    expect(host!.querySelector('[data-testid="story-parts"]')!.textContent).not.toContain('From photos to a finished presentation');
    // The picture and the controls are still there.
    expect(host!.querySelector('[data-testid="story-stage"]')).not.toBeNull();
    expect(btn('Pause')).toBeDefined();
  });

  it('a phone: a segment switches the part; a watched part has a tick and says so in its name; the end card says "Finished"', async () => {
    phone = true;
    mount();
    click(card(3));
    expect(pressed()).toEqual(['3']);
    expect(host!.querySelector('[data-testid="part-line"]')!.textContent).toContain('Part 3 · Your account, your way');
    expect(current()).toBe('11');
    click(card(1));
    await scenes(12);
    await headline('Next: Treat, follow and share');
    expect(ticks()).toEqual(['1']);
    expect(card(1).getAttribute('aria-label')).toBe('Part 1: Make a case, watched');
    expect(card(2).getAttribute('aria-label')).toBe('Part 2: Treat, follow and share');
    expect(card(1).querySelector('[data-testid="part-watched"] svg')).not.toBeNull();
    expect(host!.querySelector('[data-testid="part-line"] [data-testid="part-meta"]')!.textContent).toBe('Finished');
    click(btn('Play'));
    expect(pressed()).toEqual(['2']);
    expect(host!.querySelector('[data-testid="part-line"] [data-testid="part-meta"]')!.textContent).toBe('11 scenes · about 35 s');
  });

  it('a phone in Arabic: names, the line and "Finished" read right to left', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    phone = true;
    mount();
    expect(cards().map((c) => c.getAttribute('aria-label'))).toEqual(['الجزء 1: أنشئ حالة', 'الجزء 2: عالِج وتابِع وشارِك', 'الجزء 3: حسابك على طريقتك']);
    expect(host!.querySelector('[data-testid="part-line"]')!.textContent).toContain('الجزء 1 · أنشئ حالة');
    expect(host!.querySelector('[data-testid="part-line"] [data-testid="part-meta"]')!.textContent).toBe('12 مشهدًا · حوالي 40 ث');
    click(btn(/انتقل إلى النهاية/));
    await headline('التالي: عالِج وتابِع وشارِك');
    expect(host!.querySelector('[data-testid="part-line"] [data-testid="part-meta"]')!.textContent).toBe('انتهى');
  });
});

describe('How it works: the later scenes (the app around the editor)', () => {
  const NEW = [
    { n: 10, title: 'Share a link, not a file', body: 'Send a link instead of a file. It is encrypted, it stays open while people keep opening it, and you can stop it any time.', label: 'Sharing', art: 'Create your free account' },
    { n: 11, title: 'Your cases, everywhere', body: 'Sign in on any device and your cases are there, in your own Google Drive, in tidy folders per patient.', label: 'On every device', art: 'Google Drive' },
    { n: 12, title: 'Make it yours', body: 'Your own columns, plans and wording for each specialty. The app suggests, you decide.', label: 'Your templates', art: 'My templates' },
    { n: 13, title: 'Rewards as you go', body: 'Levels, streaks and weekly goals turn your work into free cases.', label: 'Rewards', art: '13 more cases to Silver' },
    { n: 14, title: 'Plan the whole treatment, tick it off as you go', body: 'Turn the treatment steps into stages, add a stage from another specialty, say who does it, and mark each step done. Your library and your exports show the progress.', label: 'Treatment journey', art: 'Re-evaluation' },
    { n: 15, title: 'Your patient sees the plan and the progress', body: 'One private link, written in plain words in Arabic or English. Update it after each visit; the link stays the same. Patients ask questions on WhatsApp. A patient page uses one case, once per patient (your first pages are free), and updates never cost anything.', label: 'Patient page', art: 'I have a question' },
    { n: 16, title: 'Change it once. It is everywhere.', body: 'Your name, theme, language and your own templates follow you to every device within seconds. On a new device, your cases come back from your own Google Drive with a clear progress bar.', label: 'Your account', art: 'My templates' },
    { n: 17, title: 'Updates arrive by themselves', body: 'New versions download quietly in the background and switch in while you are away, or when you open your cases. You never wait, and nothing you wrote is ever lost.', label: 'Updates', art: 'Updating quietly…' },
    { n: 18, title: 'Every step, with its photos', body: 'Attach photos to a treatment step and mark them Before, During or After. They appear under that step in PowerPoint, PDF, the web page and your patient’s page.', label: 'Step photos', art: 'Treatment photos by step' },
    { n: 19, title: 'More detail on every tooth', body: 'Tooth chart options now branch: Extraction, then Surgical, then With cyst removal. Tick several on one tooth, and add your own options and marks in My templates.', label: 'Tooth chart', art: 'Extraction · surgical · with cyst removal: 38' },
    { n: 20, title: 'Name the specialist for each stage', body: 'Type a name or pick a colleague who is on CaseCapture, then invite them on WhatsApp or notify them in the app. It prints as “with Dr …” in your files, and you can write your own stage names too.', label: 'Specialists', art: 'On CaseCapture' },
    { n: 21, title: 'Make it yours: your own templates', body: 'Tap New template in My templates: a name, an icon and a specialty to start from. There is also a new specialty, Full-mouth rehabilitation, with six phases.', label: 'Your own templates', art: 'Full-mouth Rehabilitation' },
    { n: 23, title: 'Tap a tooth. It suggests the treatment.', body: 'The mouth is seen from above. Tap a tooth and CaseCapture suggests what fits it from what you recorded, remembers what you use most, and lets you search or browse by specialty.', label: 'Smart tooth chart', art: 'Root canal' },
    { n: 24, title: 'See the treatment move forward, tooth by tooth', body: 'Every finished tooth gets a tick as the steps of the journey are done. Your patient’s page shows the same mouth map in plain words.', label: 'Progress', art: '5 of 8 teeth finished' },
    { n: 25, title: 'Open a photo: draw on it, zoom into it', body: 'In the web page and in shared links the pen is ready as soon as a photo opens, and two fingers zoom on a phone or tablet. If a device cannot open your pictures, CaseCapture notices, protects your work and brings them back.', label: 'Photos', art: 'Protected' },
    { n: 27, title: 'Pay, attach the screenshot, done', body: 'Pay with InstaPay or Vodafone Cash, attach the screenshot and tap Send. It is checked in a few seconds and you type nothing. Only the payment screenshot is read, never patient photos.', label: 'Credits', art: 'Approved · credits added' },
    { n: 32, title: 'See which problem each step is for', body: 'Each problem has its own colour, and every step wears the colour of the problem it treats, with its name under it. Switch Track to “By problem” and each problem becomes a card with its own progress bar.', label: 'Step links', art: 'Upper crowding' },
    { n: 33, title: 'Photos sort themselves by visit', body: 'Every photo lands in Start, a visit or Final by the day it was taken. A photo with no date? One tap on “When were these taken?” places it. The app also matches before and after pairs for you to confirm.', label: 'Visits', art: 'When were these taken?' },
    { n: 34, title: 'The app learns how you sort photos', body: 'When the app is not sure, the photo waits in “Not sorted yet” instead of a wrong guess. Move it once and the next similar photo is sorted right. Only a short number goes to the shared sorter, never the photo, and you can switch it off.', label: 'Sorting', art: 'Not sorted yet' },
    { n: 35, title: 'Your shared links can earn', body: 'With Pro, a shared link wears your clinic’s logo and a readable address. You see how often it was opened and from which cities, and anyone can tap “Ask Dr…” to send a question that reaches your bell.', label: 'Pro links', art: 'Link insights' },
    { n: 36, title: 'Your case inside your clinic’s system', body: 'Give your clinic’s software a link and your case opens right inside it, looking like the shared page. Tick a step or add a photo there and it goes straight into your own case, on all your devices.', label: 'Other apps', art: 'Clinic system' },
    { n: 31, title: 'Patients come back on time', body: 'Your patient’s page reminds them the day before a visit, checks in after surgery and asks for a rating. They tap an answer and it reaches you, locked so we cannot read it. You choose the rhythm for each specialty, and each patient gets one note a week at most.', label: 'Reminders', art: 'Patients’ answers' },
    { n: 28, title: 'Tick it here, see it there at once', body: 'A tick or a word you type shows on your other open device at once. It travels locked, so we cannot read it. Pictures follow through Google Drive a few seconds later.', label: 'Devices', art: 'Pictures follow in a few seconds' },
  ];
  const stage = () => host!.querySelector('[data-testid="story-stage"]')!;

  it.each(NEW)('?scene=$n opens the scene in its part with its label, headline, line and drawing; the drawing is decorative', ({ n, title, body, label, art }) => {
    mount(`/how-it-works?scene=${n}`);
    const { part, pos, total } = place(n);
    expect(pressed()).toEqual([String(part)]);
    expect(current()).toBe(String(n));
    expect(counter()).toBe(`${pos} / ${total}`);
    expect(host!.querySelector('h2')!.textContent).toBe(title);
    expect(host!.querySelector('[data-testid="story-step-label"]')!.textContent).toBe(label);
    expect(host!.textContent).toContain(body);
    expect(live()).toBe(`Scene ${pos} of ${total}: ${title}. ${body}`);
    expect(stage().getAttribute('aria-hidden')).toBe('true');
    expect(stage().textContent).toContain(art);
  });

  it('the ?scene=14 deep link plays on through the rest of part 2 and then stops on the offer for part 3', async () => {
    mount('/how-it-works?scene=14');
    for (const n of [24, 32, 18, 19, 20, 15, 31, 10, 30, 35]) {
      await tick(3300);
      expect(current()).toBe(String(n));
    }
    await tick(3200);
    expect(current()).toBeNull();
    await headline('Next: Your account, your way');
  });

  it('keyboard and swipe reach the later scenes like any other', () => {
    mount('/how-it-works?scene=14');
    click(btn('Pause'));
    key('ArrowRight');
    expect(current()).toBe('24');
    const section = host!.querySelector('section')!;
    act(() => void section.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 100 })));
    act(() => void section.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 100, clientY: 100 })));
    expect(current()).toBe('32');
    click(btn(/^Go to scene 9:/));
    expect(current()).toBe('10');
    expect(btn('Next scene')!.hasAttribute('disabled')).toBe(false);
    key('ArrowRight');
    expect(current()).toBe('30');
    key('ArrowRight');
    expect(current()).toBe('35');
    key('ArrowRight');
    expect(current()).toBeNull();
  });

  describe('with Motion set to Off', () => {
    beforeEach(() => {
      chooseMotion('off');
    });

    it('each later scene shows its final frame (fades only) and the story still advances by itself', async () => {
      mount('/how-it-works?scene=10');
      // Scene 10: only the last countdown number is drawn, never the first ones; the sign-up bar is there.
      expect(stage().textContent).toContain('1 day');
      expect(stage().textContent).not.toContain('7 days');
      expect(stage().textContent).toContain('Create your free account');
      expect(host!.querySelector('.story-fill')).toBeNull();
      expect(btn('Pause')).toBeDefined();
      act(() => root!.unmount());
      host!.remove();
      mount('/how-it-works?part=2');
      for (const n of [24, 32, 18, 19, 20, 15, 31, 10, 30, 35]) {
        await tick(3300);
        expect(current()).toBe(String(n));
      }
      act(() => root!.unmount());
      host!.remove();
      mount('/how-it-works?part=3');
      for (const n of [25, 16, 28, 17, 36, 12, 21, 13, 27]) {
        await tick(3300);
        expect(current()).toBe(String(n));
      }
      // Scene 12 shows the renamed words straight away; scene 13 shows the finished counter.
      act(() => root!.unmount());
      host!.remove();
      mount('/how-it-works?scene=12');
      expect(stage().textContent).toContain('Teeth');
      expect(stage().textContent).toContain('Clear aligners');
      expect(stage().textContent).toContain('Lip strain');
      act(() => root!.unmount());
      host!.remove();
      mount('/how-it-works?scene=13');
      expect(stage().textContent).toContain('12');
      expect(stage().textContent).toContain('/25');
      expect(stage().textContent).toContain('2 weeks in a row');
      expect(stage().textContent).toContain('+2 free cases');
    });

    // The still frame is the END state of each new scene, with the things that only exist while moving left out.
    it.each([
      { n: 14, has: ['Phase I', 'Re-evaluation', 'Surgery', 'Endodontics', 'Dr. Sara', '3/5', 'Next: Implant', 'X-ray', 'Graft', 'Sutures'], not: ['0/5', '1/5', '2/5', 'Next: X-ray', 'Next: Graft'] },
      { n: 15, has: ['Smile Clinic', 'Your treatment journey', 'Phase I', 'Re-evaluation', 'Surgery', 'Now', 'Next visit', 'I have a question', 'Only people with the link', 'Same link'], not: [] },
      { n: 16, has: ['Dark', 'My templates'], not: [] },
      { n: 17, has: ['Up to date'], not: ['Updating to the latest version…', 'Later'] },
      { n: 18, has: ['Surgery', 'Extraction', 'Graft', 'Implant', 'Add photo', '2 photos', 'Before', 'After', 'Treatment photos by step', 'PowerPoint', 'PDF', 'Web page', 'Patient page'], not: [] },
      // Only the last level of the picker is drawn (the two before it exist while moving): the breadcrumb, the ticked chip and the summary line.
      { n: 19, has: ['Tooth chart', 'Back', 'Extraction', 'Surgical', 'Just Surgical', 'With cyst removal', 'With bone removal', 'With sectioning', 'Extraction · surgical · with cyst removal: 38', 'My templates'], not: ['Tooth 38', 'Filling', 'Crown', 'Simple', 'Root tip', 'Just Extraction'] },
      { n: 20, has: ['Surgery', 'Specialist', 'Sara Hassan', 'On CaseCapture', 'Notified', 'with Dr. Sara', 'Write my own…', 'Bone healing'], not: ['Notify', 'Invite'] },
      { n: 21, has: ['My own templates', 'New template', 'Smile design', 'Implant follow-up', 'Own template', 'Choose a specialty', 'Orthodontics', 'Prosthodontics', 'Full-mouth Rehabilitation', '6 phases'], not: [] },
      // The chosen chip, the search and the specialty door; scene 24 the finished counter only; scene 25 the three small pills.
      { n: 23, has: ['Tooth 36', 'Suggested', 'Root canal', 'Restoration', 'Search', 'By specialty'], not: [] },
      { n: 24, has: ['Progress', '5 of 8 teeth finished', 'The same map on your patient’s page'], not: ['0 of 8', '1 of 8', '2 of 8', '3 of 8', '4 of 8'] },
      { n: 25, has: ['Pen', 'Zoom', 'Protected'], not: [] },
      // Scene 27 is already attached and approved (no empty slot, no "checking" line); scene 28 has both ticks and the caption, and the lock rests on the way.
      { n: 27, has: ['InstaPay', 'Vodafone Cash', 'Recharge credits', 'Transfer successful', '200 EGP', 'Send', 'Approved · credits added'], not: ['Attach the payment screenshot', 'Checking your payment…'] },
      { n: 28, has: ['X-ray', 'Extraction', 'Graft', 'Locked', 'Pictures follow in a few seconds'], not: [] },
      // Scene 31: the buzz on the patient’s phone, the visit card with the answer ticked, and the dentist’s list with the locked answers.
      { n: 31, has: ['News about your treatment', 'Visit tomorrow, 4:30 pm', 'Yes, I will come', 'Patients’ answers', 'Please call me', 'Locked, only you can read it'], not: [] },
      // Scene 32 stands on the "By problem" view (the stage view only exists while moving): the switch, the problem cards with their progress and the open card's steps.
      { n: 32, has: ['By stage', 'By problem', 'Upper crowding', '2 of 3 done', 'Gum health', '1 of 2 done', 'Fit braces', 'Retainers'], not: ['Scale and polish', 'for Upper crowding'] },
      // Scene 33: the three boxes, the question with its one-tap answers and the suggested pair, confirmed.
      { n: 33, has: ['Start', 'Visit 2', 'Final', 'When were these taken?', 'Suggested pair', 'Confirmed'], not: [] },
      // Scene 34: the three boxes, what was learned and the privacy line.
      { n: 34, has: ['Face', 'Smile', 'Not sorted yet', 'Learned from you', 'Only a short number is shared, never the photo.'], not: [] },
      // Scene 35: the clinic bar and the Ask button on the page, the insights with the final count, the question on the bell and the readable address.
      { n: 35, has: ['Sara Dental', 'Ask Dr. Sara', 'Link insights', 'Pro', 'Opened', '24', 'Cairo · Dubai', 'New question about your case', 'casecapture.pro', '/dr/sara/smile'], not: [] },
      // Scene 36: another system with the shared case page inside it, and the same change in the dentist’s own case.
      { n: 36, has: ['Clinic system', 'Your case', 'Check healing', 'Add photo'], not: [] },
    ])('scene $n shows its end state with Motion Off', ({ n, has, not }) => {
      mount(`/how-it-works?scene=${n}`);
      const text = stage().textContent ?? '';
      for (const w of has) expect(text, w).toContain(w);
      for (const w of not) expect(text, w).not.toContain(w);
      expect(host!.querySelector('.story-fill')).toBeNull();
    });

    it('the ticks of the end state are drawn: scene 14 has two stages and three steps done, scene 17 the finished tick (no spinning arrows)', () => {
      mount('/how-it-works?scene=14');
      expect(stage().querySelectorAll('svg.lucide-check').length).toBe(5);
      act(() => root!.unmount());
      host!.remove();
      mount('/how-it-works?scene=17');
      expect(stage().querySelectorAll('svg.lucide-check').length).toBe(1);
      expect(stage().querySelector('svg.lucide-refresh-cw')).toBeNull();
      // Scene 19 ticks one option, scene 20 shows the one "Notified" tick.
      for (const n of [19, 20]) {
        act(() => root!.unmount());
        host!.remove();
        mount(`/how-it-works?scene=${n}`);
        expect(stage().querySelectorAll('svg.lucide-check').length, `scene ${n}`).toBe(1);
      }
      // Scene 27: the transfer's tick, the screenshot's tick and the attached tick; scene 28: the first step and the ticked step on each of the two devices.
      act(() => root!.unmount());
      host!.remove();
      mount('/how-it-works?scene=27');
      expect(stage().querySelectorAll('svg.lucide-check').length).toBe(3);
      expect(stage().querySelector('svg.lucide-loader-circle')).toBeNull();
      act(() => root!.unmount());
      host!.remove();
      mount('/how-it-works?scene=28');
      expect(stage().querySelectorAll('svg.lucide-check').length).toBe(4);
    });
  });

  it('is in natural Arabic, right to left, for each later scene', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    const AR = [
      { n: 10, title: 'شارك رابطًا بدل الملف', label: 'المشاركة', art: 'أنشئ حسابك المجاني' },
      { n: 11, title: 'حالاتك في كل مكان', label: 'على كل جهاز', art: 'جوجل درايف' },
      { n: 12, title: 'اجعلها على مقاسك', label: 'قوالبك', art: 'قوالبي' },
      { n: 13, title: 'مكافآت أثناء عملك', label: 'المكافآت', art: '13 حالة أخرى للوصول إلى الفضي' },
      { n: 14, title: 'خطّط للعلاج كله، وعلّم ما أنجزته أولًا بأول', label: 'رحلة العلاج', art: 'إعادة التقييم' },
      { n: 15, title: 'يرى مريضك الخطة وما أُنجز منها', label: 'صفحة المريض', art: 'عندي سؤال' },
      { n: 16, title: 'غيّرها مرة واحدة، وتظهر في كل مكان', label: 'حسابك', art: 'قوالبي' },
      { n: 17, title: 'التحديثات تصلك من تلقاء نفسها', label: 'التحديثات', art: 'جارٍ التحديث بهدوء…' },
      { n: 18, title: 'كل خطوة بصورها', label: 'صور الخطوات', art: 'صور العلاج حسب الخطوة' },
      { n: 19, title: 'تفاصيل أكثر لكل سن', label: 'مخطط الأسنان', art: 'خلع · جراحي · مع إزالة كيسة: 38' },
      { n: 20, title: 'سمِّ الأخصائي لكل مرحلة', label: 'الأخصائيون', art: 'سارة حسن' },
      { n: 21, title: 'اجعلها لك: قوالبك الخاصة', label: 'قوالبك الخاصة', art: 'إعادة تأهيل الفم الكامل' },
      { n: 23, title: 'اضغط على سن، فيقترح لك العلاج', label: 'مخطط الأسنان الذكي', art: 'علاج عصب' },
      { n: 24, title: 'شاهد العلاج يتقدّم سنًا بعد سن', label: 'التقدّم', art: 'التقدّم' },
      { n: 25, title: 'افتح الصورة: ارسم عليها وكبّرها', label: 'الصور', art: 'محمية' },
      { n: 27, title: 'ادفع وأرفق لقطة الشاشة وانتهى الأمر', label: 'الرصيد', art: 'تمت الموافقة · أُضيف الرصيد' },
      { n: 28, title: 'علّم هنا، وشاهده هناك فورًا', label: 'الأجهزة', art: 'الصور تلحق بها خلال ثوانٍ' },
      { n: 31, title: 'مرضاك يعودون في موعدهم', label: 'التذكيرات', art: 'إجابات المرضى' },
      { n: 32, title: 'اعرف لأي مشكلة كل خطوة', label: 'ربط الخطوات', art: 'ازدحام الأسنان العلوية' },
      { n: 33, title: 'صورك ترتّب نفسها حسب الزيارة', label: 'الزيارات', art: 'متى التُقطت هذه الصور؟' },
      { n: 34, title: 'التطبيق يتعلّم طريقتك في ترتيب الصور', label: 'الترتيب', art: 'لم تُرتّب بعد' },
      { n: 35, title: 'روابطك المشتركة قد تجلب لك مرضى', label: 'روابط احترافية', art: 'إحصاءات الرابط' },
      { n: 36, title: 'حالتك داخل نظام عيادتك', label: 'تطبيقات أخرى', art: 'نظام العيادة' },
    ];
    for (const a of AR) {
      mount(`/how-it-works?scene=${a.n}`);
      const { pos, total } = place(a.n);
      expect(host!.querySelector('h2')!.textContent).toBe(a.title);
      expect(host!.querySelector('[data-testid="story-step-label"]')!.textContent).toBe(a.label);
      expect(host!.querySelector('[data-testid="story-stage"]')!.textContent).toContain(a.art);
      expect(live()).toContain(`المشهد ${pos} من ${total}`);
      // The drawing itself does not mirror (its boxes keep their places) but every word in it follows the language on its own.
      if (a.n >= 14) {
        expect(host!.querySelector('[data-testid="story-stage"]')!.querySelector<HTMLElement>('[data-artboard] > div')!.style.direction).toBe('ltr');
        expect(host!.querySelector('[data-testid="story-stage"]')!.querySelectorAll('[dir="auto"]').length).toBeGreaterThan(0);
      }
      act(() => root!.unmount());
      host!.remove();
    }
  });

  it('has a headline, a line and a label in both languages for every scene (no missing translation keys)', async () => {
    for (const lng of ['en', 'ar']) {
      await i18n.changeLanguage(lng);
      const missing: string[] = [];
      for (let n = 1; n <= 36; n++) for (const k of [`howItWorks.s${n}Title`, `howItWorks.s${n}Body`]) if (!i18n.exists(k) || i18n.t(k) === k) missing.push(k);
      for (let n = 10; n <= 36; n++) if (!i18n.exists(`howItWorks.label${n}`)) missing.push(`label${n}`);
      for (const p of [1, 2, 3]) for (const k of [`howItWorks.part${p}Title`, `howItWorks.part${p}Message`]) if (!i18n.exists(k) || i18n.t(k) === k) missing.push(k);
      expect(missing, lng).toEqual([]);
    }
  });
});

describe('How it works: the ending', () => {
  const finish = () => click(btn(/Skip to the end/));

  it('signed out: after the last part, "Create a free account" and "Log in"', async () => {
    mount('/how-it-works?part=3');
    finish();
    await headline('Ready when you are');
    const reg = host!.querySelector<HTMLAnchorElement>('a[href="/register"]')!;
    expect(reg.textContent).toBe('Create a free account');
    // The header has a Log in link too, so the one in the ending is the second.
    expect([...host!.querySelectorAll('a[href="/login"]')].some((a) => a.textContent === 'Log in')).toBe(true);
    expect(host!.textContent).toContain('Free to start.');
    expect(btn('Start your first case')).toBeUndefined();
  });

  it('signed in: after the last part, "Start your first case" opens the New case dialog; no sign-up links', async () => {
    useSession.setState({ status: 'signedIn', user: { id: 'u1', name: 'Dr A', email: 'a@x.com', role: 'dentist' } as never });
    mount('/how-it-works?part=3', false);
    finish();
    await headline('Ready when you are');
    expect(host!.querySelector('a[href="/register"]')).toBeNull();
    expect(host!.querySelector('header')).toBeNull();
    expect(host!.querySelector('[data-testid="how-it-works"]')!.getAttribute('data-mode')).toBe('app');
    expect(useNewCase.getState().open).toBe(false);
    click(btn('Start your first case'));
    expect(useNewCase.getState().open).toBe(true);
    expect(host!.querySelector('a[href="/"]')!.textContent).toBe('Back to Home');
  });

  it('the ending takes focus (so a keyboard user lands on the next thing to do)', async () => {
    mount('/how-it-works?part=3');
    finish();
    await headline('Ready when you are');
    expect(document.activeElement).toBe(host!.querySelector('h2'));
  });
});

describe('How it works: remembering that it was seen', () => {
  beforeEach(() => useSession.setState({ status: 'signedIn', user: { id: 'u1', name: 'Dr A', email: 'a@x.com', role: 'dentist' } as never }));

  it('playing the first part to its end sets the onboarded flag', async () => {
    mount('/how-it-works', false);
    await settleNote();
    expect(useSettings.getState().onboarded).toBe(false);
    await scenes(12);
    expect(useSettings.getState().onboarded).toBe(true);
  });

  it('skipping sets it too; in the welcome visit "Skip" goes straight to Home', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() =>
      root!.render(
        <MemoryRouter initialEntries={[{ pathname: '/how-it-works', search: '?part=1', state: { welcome: true } }]}>
          <Where />
          <Routes>
            <Route path="/how-it-works" element={<HowItWorksPage />} />
            <Route path="*" element={<p>elsewhere</p>} />
          </Routes>
        </MemoryRouter>,
      ),
    );
    click(btn('Skip'));
    expect(useSettings.getState().onboarded).toBe(true);
    expect(host.querySelector('[data-testid="where"]')!.textContent).toBe('/');
  });

  it('reading part of it (leaving early) does not set the flag', async () => {
    mount('/how-it-works', false);
    await settleNote();
    await scenes(2);
    expect(useSettings.getState().onboarded).toBe(false);
  });

  it('nothing is saved for a visitor who is not signed in', async () => {
    useSession.setState({ status: 'signedOut', user: null });
    mount();
    await scenes(12);
    expect(useSettings.getState().onboarded).toBe(false);
    // The tick still shows for this visit.
    expect(ticks()).toEqual(['1']);
  });
});

describe('How it works: Motion set to Off', () => {
  beforeEach(() => {
    chooseMotion('off');
  });

  it('still plays by itself, with the pause button there; only the movement is gone', async () => {
    mount();
    expect(btn('Pause')).toBeDefined();
    await tick(3300);
    expect(current()).toBe('33');
    await tick(3300);
    expect(current()).toBe('34');
    // The progress is a still bar (no running CSS animation), and the buttons still work.
    expect(host!.querySelector('.story-fill')).toBeNull();
    click(btn('Pause'));
    await tick(30_000);
    expect(current()).toBe('34');
    click(btn('Play'));
    await tick(3300);
    expect(current()).toBe('2');
    key('ArrowRight');
    expect(current()).toBe('3');
  });

  it('keeps playing after a swipe, and a looping link keeps looping', async () => {
    mount();
    const section = host!.querySelector('section')!;
    act(() => void section.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 100 })));
    act(() => void section.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 100, clientY: 100 })));
    expect(current()).toBe('33');
    await tick(3300);
    expect(current()).toBe('34');
    act(() => root!.unmount());
    host!.remove();
    mount('/how-it-works?loop=1');
    await scenes(34);
    expect(current()).toBe('1');
  });

  it('the end card of a part fades in with the next part’s number and name, and has no running fill', async () => {
    mount();
    click(btn(/Skip to the end/));
    await headline('Next: Treat, follow and share');
    expect(host!.querySelector('.story-fill')).toBeNull();
    const text = host!.querySelector('[data-testid="story-stage"]')!.textContent ?? '';
    expect(text).toContain('Part 2');
    expect(text).toContain('Treat, follow and share');
    expect(btn('Play')).toBeDefined();
    click(btn('Play'));
    expect(current()).toBe('14');
    expect(btn('Pause')).toBeDefined();
  });

  it('the scenes only fade in: no movement is asked of the drawings', () => {
    expect(enter(true, { x: 80, y: -40, scale: 0.3, rotate: 12 }, 1.2)).toEqual({
      initial: { opacity: 0 },
      animate: { opacity: 1 },
      transition: { delay: expect.any(Number), duration: expect.any(Number), ease: 'easeOut' },
    });
    expect(enter(false, { x: 80 }, 1.2).initial).toMatchObject({ x: 80 });
  });
});

describe('How it works: the steps behind the scenes', () => {
  it('each scene carries the label of the editor step it shows', async () => {
    mount();
    const labels = new Map<number, string>();
    for (const part of [1, 2, 3] as const) {
      if (part > 1) click(card(part));
      click(btn('Pause'));
      const track = PARTS[part];
      for (let i = 0; i < track.length; i++) {
        // The old text fades out first (real time), then the next scene's label is on screen.
        await headline(t(`howItWorks.s${track[i]}Title`));
        labels.set(track[i]!, host!.querySelector('[data-testid="story-step-label"]')!.textContent!);
        if (i < track.length - 1) click(btn('Next scene'));
      }
    }
    expect([...labels.keys()].sort((a, b) => a - b).map((n) => labels.get(n))).toEqual([
      'Step 1 · Photos',
      'Step 2 · Patient',
      'Step 3 · Diagnose',
      'Step 4 · Plan',
      'Step 5 · Track',
      'Step 4 · Plan',
      'Step 4 · Plan',
      'Step 7 · Review & export',
      'After you export',
      'Sharing',
      'On every device',
      'Your templates',
      'Rewards',
      'Treatment journey',
      'Patient page',
      'Your account',
      'Updates',
      'Step photos',
      'Tooth chart',
      'Specialists',
      'Your own templates',
      'Smart tooth chart',
      'Progress',
      'Photos',
      'Credits',
      'Devices',
      'Portfolio',
      'Case video',
      'Reminders',
      'Step links',
      'Visits',
      'Sorting',
      'Pro links',
      'Other apps',
    ]);
  }, 30_000);
});

describe('How it works: Arabic and no network', () => {
  it('shows natural Arabic copy for the scenes and the ending, right to left', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount();
    expect(host!.querySelector('h1')!.textContent).toBe('كيف يعمل');
    expect(host!.querySelector('h2')!.textContent).toBe('أسقط صورك وسترتّب نفسها');
    expect(host!.querySelector('[data-testid="story-step-label"]')!.textContent).toBe('الخطوة 1 · الصور');
    expect(document.title).toBe('كيف يعمل · كيس كابتشر');
    expect(live()).toBe('المشهد 1 من 12: أسقط صورك وسترتّب نفسها. ثلاث صور في كل صف على هاتفك. واسحب أي صورة إلى أي فئة.');
    const en = i18n.getResourceBundle('en', 'translation').howItWorks as Record<string, string>;
    const ar = i18n.getResourceBundle('ar', 'translation').howItWorks as Record<string, string>;
    // the same words in both languages (Arabic has more plural forms of a counted word: compared by the word itself)
    const base = (keys: string[]) => [...new Set(keys.map((k) => k.replace(/_(zero|one|two|few|many|other)$/, '')))].sort();
    expect(base(Object.keys(ar))).toEqual(base(Object.keys(en)));
    for (const k of Object.keys(en)) {
      if (['filePdf', 'opg', 'sampleAge'].includes(k)) continue;
      expect(ar[k], k).not.toBe(en[k]);
      expect(ar[k]!.trim(), k).not.toBe('');
    }
    // The story's progress group (the cards are a group of their own, before it).
    expect(host!.querySelector('[role="group"][aria-label="تقدّم القصة"]')).not.toBeNull();
    act(() => root!.unmount());
    host!.remove();
    mount('/how-it-works?part=3');
    click(btn(/انتقل إلى النهاية/));
    await headline('جاهز متى شئت');
  });

  it('the page and the whole story make no network calls', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as never;
    const xhr = vi.spyOn(XMLHttpRequest.prototype, 'open');
    mount();
    await scenes(12);
    click(btn('Watch again'));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhr).not.toHaveBeenCalled();
    xhr.mockRestore();
  });

  it('controls are at least 44px targets (the buttons carry the size-11 class) and named for screen readers', () => {
    mount();
    for (const b of host!.querySelectorAll('button')) {
      expect(b.getAttribute('aria-label') ?? b.textContent, b.outerHTML).toBeTruthy();
    }
    for (const label of ['Previous scene', 'Pause', 'Next scene']) expect(btn(label)!.className).toContain('!size-11');
    for (const seg of host!.querySelectorAll('[data-segment]')) expect(seg.className).toContain('h-11');
    for (const c of cards()) expect(c.className).toContain('min-h-11');
  });
});

describe('How it works: gentle motion (a phone that asks for less motion, Motion on Auto)', () => {
  beforeEach(() => {
    reduced = true;
  });

  it('plays by itself, the progress fill RUNS (it is the moving bar of full motion, not a still one), and the pause button is there', async () => {
    mount();
    expect(btn('Pause')).toBeDefined();
    expect(host!.querySelector('.story-fill')).not.toBeNull();
    expect(host!.querySelector('.story-fill')!.getAttribute('data-fill')).toBe('running');
    await tick(3300);
    expect(current()).toBe('33');
    await tick(3300);
    expect(current()).toBe('34');
    click(btn('Pause'));
    await tick(30_000);
    expect(current()).toBe('34');
  });

  it('the drawings fade their pieces in one after another (they are not frozen on their last frame): the first frame of a scene is not yet complete', () => {
    mount('/how-it-works?scene=10');
    // the pieces are on the page and start transparent, then fade in
    const pieces = [...host!.querySelectorAll<HTMLElement>('[data-testid="story-stage"] [style*="opacity"]')];
    expect(pieces.length).toBeGreaterThan(0);
  });

  it('Off still stands finished: no running fill', async () => {
    chooseMotion('off');
    mount();
    expect(host!.querySelector('.story-fill')).toBeNull();
  });
});
