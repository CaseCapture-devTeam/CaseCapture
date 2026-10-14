import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';

/** The files the film shows are made by a tool and loaded by address; in a test the data is read from disk and the pictures are plain names. */
const files = vi.hoisted(() => ({ loads: [] as string[], fail: false }));
vi.mock('./data', async () => {
  const { readFileSync: read } = await import('node:fs');
  const { resolve: join } = await import('node:path');
  const dir = join(__dirname, 'assets');
  const pictures = (sp: string, lang: string) => ({ slide: `/img/${sp}.${lang}.slide`, pdf: `/img/${sp}.${lang}.pdf`, web: [`/img/${sp}.${lang}.web1`, `/img/${sp}.${lang}.web2`, `/img/${sp}.${lang}.web3`], patient: `/img/${sp}.${lang}.patient`, photos: [1, 2, 3, 4, 5, 6].map((n) => `/img/${sp}.p${n}`) });
  return {
    loadFilmSet: async (sp: string, lang: string) => {
      files.loads.push(`${sp}.${lang}`);
      if (files.fail) throw new Error('offline');
      const data = JSON.parse(read(join(dir, `${sp}.${lang}.json`), 'utf8'));
      return { data, pictures: pictures(sp, lang) };
    },
  };
});

vi.mock('./posters', () => ({ posterPictures: (lang: string) => ({ slide: `/img/ortho.${lang}.slide`, pdf: `/img/ortho.${lang}.pdf`, web: [`/img/ortho.${lang}.web1`] }) }));

import { FilmSection } from './FilmSection';
import { BEATS, FILM_SECONDS } from './beats';
import { FILM_WORDS } from './words';
import { chooseMotion } from '@/features/motion/testkit';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;

/** Every observer made while a test runs, so a test can say "the film scrolled out of sight". */
const observers: Array<{ cb: (e: Array<{ isIntersecting: boolean }>) => void; el: Element | null }> = [];

beforeAll(async () => {
  // the scenes' chunk is fetched by the film itself; load it once up front so fake timers are not racing a real file read
  await import('./FilmScenes');
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
    entry: { cb: (e: Array<{ isIntersecting: boolean }>) => void; el: Element | null };
    constructor(cb: (e: Array<{ isIntersecting: boolean }>) => void) {
      this.entry = { cb, el: null };
      observers.push(this.entry);
    }
    observe(el: Element) {
      this.entry.el = el;
    }
    disconnect() {
      const i = observers.indexOf(this.entry);
      if (i >= 0) observers.splice(i, 1);
    }
    unobserve() {}
  };
});

beforeEach(async () => {
  vi.useFakeTimers();
  files.loads.length = 0;
  files.fail = false;
  observers.length = 0;
  await i18n.changeLanguage('en');
  mockMotion(false);
  chooseMotion('auto');
  setHidden(false);
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

function mockMotion(reduce: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: reduce && q.includes('prefers-reduced-motion'),
    media: q,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
}

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const qa = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
const film = () => q('[data-testid="home-film"]')!;
const beatNow = () => film().getAttribute('data-beat');
const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

function mount(props: Partial<React.ComponentProps<typeof FilmSection>> = {}) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const onSpecialty = vi.fn();
  act(() =>
    root!.render(
      <MemoryRouter>
        <FilmSection specialty={null} onSpecialty={onSpecialty} registerHref="/register?src=home" {...props} />
      </MemoryRouter>,
    ),
  );
  return { onSpecialty };
}

/** The page has painted, the browser is idle: the pictures and the scenes' chunk arrive. */
const settle = () => tick(1200);

describe('the first frame', () => {
  it('is already the finished result: a poster of the three outputs with its own caption, before anything is loaded', () => {
    mount();
    expect(beatNow()).toBe('result');
    expect(qa('[data-actor]').map((a) => a.getAttribute('data-actor'))).toEqual(['pdf', 'laptop', 'phone']);
    expect(qa('[data-testid="film-devices"] img').length).toBeGreaterThanOrEqual(3);
    expect(q('[data-testid="film-caption"]')!.textContent).toBe(FILM_WORDS.en.captions.result);
    expect(files.loads).toEqual([]); // nothing fetched yet: it waits for the first paint
  });

  it('keeps its size from the first frame to the last: a fixed ratio on the box, a fixed height for the caption, no end card until the end', async () => {
    mount();
    const ratio = (q('[data-testid="film-stage"]') as HTMLElement).style.aspectRatio;
    expect(ratio).toBe('400 / 380');
    const captionBox = q('[data-testid="film-caption"]')!.parentElement!;
    expect(captionBox.className).toContain('min-h-[4rem]');
    await settle();
    await tick(8000);
    expect((q('[data-testid="film-stage"]') as HTMLElement).style.aspectRatio).toBe(ratio);
    expect(q('[data-testid="film-caption"]')!.parentElement!.className).toBe(captionBox.className);
    expect(q('[data-testid="film-end"]')).toBeNull();
  });

  it('loads its pictures after the first paint, in the language in use', async () => {
    mount();
    expect(files.loads).toEqual([]);
    await settle();
    expect(files.loads).toEqual(['ortho.en']);
  });
});

describe('the beats and their captions', () => {
  it.each(['en', 'ar'] as const)('plays the seven beats in order with one caption each, in %s', async (lang) => {
    await i18n.changeLanguage(lang);
    mount();
    await settle();
    const seen: Array<[string, string]> = [];
    for (let i = 0; i < 90 && beatNow() !== 'end'; i++) {
      seen.push([beatNow()!, q('[data-testid="film-caption"]')!.textContent!]);
      await tick(500);
    }
    seen.push([beatNow()!, q('[data-testid="film-caption"]')!.textContent!]);
    const ids = [...new Set(seen.map(([id]) => id))];
    expect(ids).toEqual(BEATS.map((b) => b.id));
    for (const [id, text] of seen) expect(text, id).toBe(FILM_WORDS[lang].captions[id as keyof typeof FILM_WORDS.en.captions]);
    expect(film().getAttribute('data-beat')).toBe('end');
  });

  it('says each caption again as a live region for a screen reader, and hides the moving picture from it', async () => {
    mount();
    await settle();
    expect(q('[data-testid="film-live"]')!.getAttribute('aria-live')).toBe('polite');
    expect(q('[data-testid="film-live"]')!.getAttribute('role')).toBe('status');
    for (const b of BEATS.slice(0, 4)) {
      expect(q('[data-testid="film-live"]')!.textContent, b.id).toBe(FILM_WORDS.en.captions[b.id]);
      await tick(b.ms + 100);
    }
    expect(q('[data-testid="film-stage"] [aria-hidden="true"]')).not.toBeNull();
    expect(q('[data-testid="film-caption"]')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('draws the sample case of the chosen language: right to left in Arabic, with the mirrored arrangement of the devices', async () => {
    await i18n.changeLanguage('ar');
    mount();
    await settle();
    const laptop = q<HTMLElement>('[data-actor="laptop"]')!;
    // English: the laptop starts at the left; Arabic: mirrored (laptop on the right)
    expect(Number.parseFloat(laptop.style.left)).toBeGreaterThan(50);
    await tick(BEATS[0]!.ms + 100);
    expect(q('[data-scene="photos"]')!.getAttribute('dir')).toBe('rtl');
    expect(q('[data-testid="film-live"]')!.textContent).toBe(FILM_WORDS.ar.captions.photos);
  });
});

describe('the controls', () => {
  it('jumps to a beat from its segment, and the segment says it is the current one', async () => {
    mount();
    await settle();
    act(() => q('[data-testid="film-segment-plan"]')!.click());
    expect(beatNow()).toBe('plan');
    expect(q('[data-testid="film-segment-plan"]')!.getAttribute('aria-current')).toBe('step');
    expect(q('[data-testid="film-segment-photos"]')!.getAttribute('aria-current')).toBeNull();
    expect(q('[data-testid="film-segment-plan"]')!.getAttribute('aria-label')).toBe('4. Plan');
    expect(qa('[data-testid^="film-segment-"]')).toHaveLength(BEATS.length);
    // a segment is a real button with a hit area of at least 44 px
    expect(q('[data-testid="film-segment-plan"]')!.className).toContain('h-11');
    // it keeps playing from there
    await tick(BEATS[3]!.ms + 100);
    expect(beatNow()).toBe('files');
  });

  it('pauses and plays from the same moment, and says what the button does', async () => {
    mount();
    await settle();
    act(() => q('[data-testid="film-segment-photos"]')!.click());
    await tick(1000);
    const toggle = q('[data-testid="film-toggle"]')!;
    expect(toggle.getAttribute('aria-label')).toBe('Pause the film');
    act(() => toggle.click());
    expect(toggle.getAttribute('aria-label')).toBe('Play the film');
    await tick(20_000);
    expect(beatNow()).toBe('photos'); // nothing moved
    act(() => toggle.click());
    await tick(BEATS[1]!.ms - 1000 + 150);
    expect(beatNow()).toBe('findings'); // it carried on from 1 s into the beat, not from the start
  });

  it('pauses by itself when it is scrolled out of sight, and carries on when it is seen again', async () => {
    mount();
    await settle();
    act(() => q('[data-testid="film-segment-photos"]')!.click());
    const io = observers.find((o) => o.el === film())!;
    expect(io).toBeTruthy();
    act(() => io.cb([{ isIntersecting: false }]));
    await tick(30_000);
    expect(beatNow()).toBe('photos');
    act(() => io.cb([{ isIntersecting: true }]));
    await tick(BEATS[1]!.ms + 150);
    expect(beatNow()).toBe('findings');
  });

  it('pauses by itself while the tab is hidden', async () => {
    mount();
    await settle();
    act(() => q('[data-testid="film-segment-photos"]')!.click());
    act(() => setHidden(true));
    await tick(30_000);
    expect(beatNow()).toBe('photos');
    act(() => setHidden(false));
    await tick(BEATS[1]!.ms + 150);
    expect(beatNow()).toBe('findings');
  });

  it('ends on the call to action inside the film, with the visitor’s specialty in the link, and plays again from the first beat', async () => {
    mount({ registerHref: '/register?src=home&sp=implant', specialty: 'implant' });
    await settle();
    await tick(FILM_SECONDS * 1000 + 3000);
    expect(beatNow()).toBe('end');
    const cta = q<HTMLAnchorElement>('[data-testid="film-cta"]')!;
    expect(cta.getAttribute('href')).toBe('/register?src=home&sp=implant');
    expect(cta.textContent).toBe('Start free');
    expect(q('[data-testid="film-toggle"]')!.getAttribute('aria-label')).toBe('Play again');
    // the segments of the whole film are all filled
    act(() => q('[data-testid="film-end"] button')!.click());
    expect(beatNow()).toBe('result');
    expect(q('[data-testid="film-end"]')).toBeNull();
  });

  it('never has sound: no audio or video element anywhere in it', async () => {
    mount();
    await settle();
    expect(qa('audio, video')).toHaveLength(0);
  });
});

describe('no beat is ever an empty card', () => {
  it('the plan beat is full from its first moment: the problems with their chosen treatments, and the steps', async () => {
    mount();
    await settle();
    act(() => q('[data-testid="film-segment-plan"]')!.click());
    // not a tick has passed: the first things are already there
    const rows = qa('[data-part="plan-rows"] > div');
    expect(rows).toHaveLength(3);
    for (const r of rows) {
      expect(r.style.opacity, r.textContent!).toBe('1');
      // a problem line (the reason written for the plan line) above the treatment
      expect(r.querySelectorAll('p')).toHaveLength(2);
      expect(r.querySelectorAll('p')[0]!.textContent!.length).toBeGreaterThan(3);
    }
    expect(qa('[data-part="plan-steps"] > li')).toHaveLength(3);
    // and the steps get ticked off as the beat goes on
    await tick(3200);
    expect(q('[data-scene="plan"]')!.textContent).toContain('Done');
  });

  it('the findings beat shows its key findings from the first moment, and the problem lines beside the chart', async () => {
    mount();
    await settle();
    act(() => q('[data-testid="film-segment-findings"]')!.click());
    expect(qa('[data-scene="findings"] span.rounded-xl').length).toBeGreaterThanOrEqual(1);
    await tick(2500);
    expect(qa('[data-part="problem-lines"] p').length).toBeGreaterThanOrEqual(1);
  });

  it('the photos beat has pictures on the table from the first moment', async () => {
    mount();
    await settle();
    act(() => q('[data-testid="film-segment-photos"]')!.click());
    const shown = qa('[data-scene="photos"] img').filter((i) => (i.closest('div') as HTMLElement).style.opacity === '1');
    expect(shown.length).toBeGreaterThanOrEqual(2);
  });

  it.each(['en', 'ar'])('every specialty has what the plan and findings beats show, in %s', (lang) => {
    const dir = resolve(__dirname, 'assets');
    for (const id of ['ortho', 'implant', 'cosmetic', 'endo', 'prostho', 'perio', 'pedo', 'general', 'sleep', 'tmd', 'aligner', 'fullrehab', 'surgery', 'resto', 'oralmed']) {
      const d = JSON.parse(readFileSync(resolve(dir, `${id}.${lang}.json`), 'utf8'));
      expect(d.plan.length, `${id} plan lines`).toBeGreaterThanOrEqual(3);
      expect(d.plan.slice(0, 3).every((r: { why?: string }) => !!r.why), `${id} reasons`).toBe(true);
      expect(d.steps.length, `${id} steps`).toBeGreaterThanOrEqual(3);
      expect(d.keyFindings.length, `${id} key findings`).toBeGreaterThanOrEqual(2);
      expect(Object.keys(d.findings).length + d.problem.length, `${id} chart or problem list`).toBeGreaterThan(0);
      expect(d.photos.length, `${id} photos`).toBe(6);
    }
  });
});

describe('when the pictures cannot be loaded', () => {
  it('goes straight to the last card, with the call to action, instead of waiting for a film that cannot play', async () => {
    files.fail = true;
    mount();
    await settle();
    expect(beatNow()).toBe('end');
    expect(q('[data-testid="film-cta"]')).not.toBeNull();
    await tick(10_000);
    expect(beatNow()).toBe('end');
    files.fail = false;
  });
});

describe('Motion Off (the only setting that shows stills)', () => {
  it('shows each beat as a still picture with its caption and a Next button, and starts no clock', async () => {
    chooseMotion('off');
    mount();
    await settle();
    expect(q('[data-testid="film-toggle"]')).toBeNull(); // no play button: nothing plays
    expect(q('[data-testid="film-caption"]')!.className).not.toContain('film-caption-in');
    const next = q<HTMLButtonElement>('[data-testid="film-next"]')!;
    expect(next.textContent).toBe('Next');
    await tick(60_000);
    expect(beatNow()).toBe('result'); // it did not move by itself
    act(() => next.click());
    expect(beatNow()).toBe('photos');
    expect(q('[data-testid="film-caption"]')!.textContent).toBe(FILM_WORDS.en.captions.photos);
    // the scene is drawn finished: all six pictures are on their places, with the "sorted" tag shown
    const photos = qa('[data-scene="photos"] img');
    expect(photos).toHaveLength(6);
    expect(q('[data-scene="photos"]')!.textContent).toContain('6 photos sorted');
    await tick(5000);
    expect(beatNow()).toBe('photos');
    // Next walks to the end, where the call to action is, and Next is then off
    for (let i = 0; i < BEATS.length; i++) act(() => next.click());
    expect(beatNow()).toBe('end');
    expect(next.disabled).toBe(true);
    expect(q('[data-testid="film-cta"]')).not.toBeNull();
  });

  it('a segment still jumps to its beat, and Back goes back', async () => {
    chooseMotion('off');
    mount();
    await settle();
    act(() => q('[data-testid="film-segment-files"]')!.click());
    expect(beatNow()).toBe('files');
    const back = qa<HTMLButtonElement>('[data-testid="film-still-controls"] button')[0]!;
    expect(back.textContent).toBe('Back');
    act(() => back.click());
    expect(beatNow()).toBe('plan');
  });
});

describe('gentle motion (a phone that asks for less motion, with Motion on Auto)', () => {
  it('plays by itself: the play button is there, no Next/Back, and the film moves on from beat to beat', async () => {
    mockMotion(true);
    mount();
    await settle();
    expect(film().getAttribute('data-gentle')).toBe('true');
    expect(film().getAttribute('data-still')).toBeNull();
    expect(q('[data-testid="film-toggle"]')).not.toBeNull();
    expect(q('[data-testid="film-still-controls"]')).toBeNull();
    expect(beatNow()).toBe('result');
    await tick(BEATS[0]!.ms + 200);
    expect(beatNow()).toBe('photos');
    await tick(BEATS[1]!.ms);
    expect(beatNow()).toBe('findings');
    // it reaches the call to action by itself
    for (let i = 0; i < 90 && beatNow() !== 'end'; i++) await tick(500);
    expect(beatNow()).toBe('end');
    expect(q('[data-testid="film-cta"]')).not.toBeNull();
  });

  it('the caption still comes in with its soft fade (the stylesheet slows it down), and the progress fills while it runs', async () => {
    mockMotion(true);
    mount();
    await settle();
    expect(q('[data-testid="film-caption"]')!.className).toContain('film-caption-in');
    await tick(1000);
    const fill = q<HTMLElement>('[data-testid="film-segment-result"] span span')!;
    expect(fill.style.transform).toMatch(/scaleX\(0\.\d+/);
  });

  it('the photos do not fly or slide: each picture is drawn twice and CROSS-FADES from the pile to its place', async () => {
    mockMotion(true);
    mount();
    await settle();
    act(() => q('[data-testid="film-segment-photos"]')!.click());
    await tick(300);
    const cards = qa('[data-scene="photos"] img');
    expect(cards).toHaveLength(12); // six pictures, in the pile and in the sorted rows
    // nothing starts above the stage (a full-motion photo falls in from -120 px)
    for (const img of cards) expect(img.parentElement!.style.transform).not.toMatch(/-120px/);
    // the transitions are 1.6 times slower than the 550 ms and 650 ms of full motion
    expect(cards[0]!.parentElement!.style.transitionDuration).toBe('1040ms');
    await tick(BEATS[1]!.ms - 400);
    const opacities = cards.map((img) => img.parentElement!.style.opacity);
    expect(opacities.filter((o) => o === '1').length).toBeGreaterThanOrEqual(6);
  });

  it('the files beat keeps the three outputs where they are (no travel to the middle, no zoom) and lights one at a time', async () => {
    mockMotion(true);
    mount();
    await settle();
    act(() => q('[data-testid="film-segment-files"]')!.click());
    await tick(500);
    for (const a of qa('[data-actor]')) {
      expect(a.style.transform, a.getAttribute('data-actor')!).toMatch(/translate\(0px, 0px\) scale\(1(\.03)?\)/);
    }
    expect(q<HTMLElement>('[data-actor="laptop"]')!.style.opacity).toBe('1');
    expect(q<HTMLElement>('[data-actor="phone"]')!.style.opacity).toBe('0.22');
    await tick(2100);
    expect(q<HTMLElement>('[data-actor="pdf"]')!.style.opacity).toBe('1');
    expect(q<HTMLElement>('[data-actor="laptop"]')!.style.opacity).toBe('0.22');
  });

  it('full motion is unchanged: the photos fly in from above the stage', async () => {
    mockMotion(false);
    mount();
    await settle();
    act(() => q('[data-testid="film-segment-photos"]')!.click());
    const imgs = qa('[data-scene="photos"] img');
    expect(imgs).toHaveLength(6);
    // the last picture has not dropped in yet: it waits above the stage
    expect(imgs[5]!.parentElement!.style.transform).toMatch(/-120px/);
  });
});

describe('see it for your specialty', () => {
  it('shows the five specialties of the owner’s list and a More… button, and marks the chosen one', () => {
    mount({ specialty: 'cosmetic' });
    const chips = qa('[data-film-specialty]');
    expect(chips.map((c) => c.getAttribute('data-film-specialty'))).toEqual(['ortho', 'implant', 'cosmetic', 'endo', 'prostho']);
    expect(chips.map((c) => c.textContent)).toEqual(['Orthodontics', 'Implants', 'Cosmetic', 'Endodontics', 'Prosthodontics']);
    expect(chips.filter((c) => c.getAttribute('aria-pressed') === 'true').map((c) => c.getAttribute('data-film-specialty'))).toEqual(['cosmetic']);
    expect(q('[data-testid="film-more"]')!.textContent).toBe('More…');
    expect(chips.every((c) => c.className.includes('min-h-11'))).toBe(true);
  });

  it('More… shows the other specialties that have a sample', () => {
    mount();
    expect(q('[data-testid="film-more-list"]')).toBeNull();
    act(() => q('[data-testid="film-more"]')!.click());
    expect(q('[data-testid="film-more"]')!.getAttribute('aria-expanded')).toBe('true');
    const more = qa('[data-testid="film-more-list"] [data-film-specialty]').map((c) => c.getAttribute('data-film-specialty'));
    expect(more).toHaveLength(10);
    expect(more).toContain('perio');
    expect(more).not.toContain('ortho');
  });

  it('choosing one tells the page and plays the film again with that specialty’s own sample', async () => {
    const { onSpecialty } = mount();
    await settle();
    expect(files.loads).toEqual(['ortho.en']);
    act(() => q('[data-film-specialty="implant"]')!.click());
    expect(onSpecialty).toHaveBeenCalledWith('implant');
  });

  it('a new specialty loads its own pictures and data, then the story starts again from its first beat', async () => {
    let chosen: string | null = null;
    const Host = () => {
      const [sp, setSp] = useState<string | null>(null);
      chosen = sp;
      return <FilmSection specialty={sp} onSpecialty={setSp} registerHref="/register?src=home" />;
    };
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() =>
      root!.render(
        <MemoryRouter>
          <Host />
        </MemoryRouter>,
      ),
    );
    await settle();
    await tick(BEATS[0]!.ms + BEATS[1]!.ms + BEATS[2]!.ms + 200);
    expect(beatNow()).toBe('plan');
    const before = q('[data-testid="film-devices"] img')?.getAttribute('src');
    act(() => q('[data-film-specialty="implant"]')!.click());
    await tick(300);
    expect(chosen).toBe('implant');
    expect(files.loads).toContain('implant.en');
    expect(beatNow()).toBe('photos'); // played again from the first beat after the poster
    await tick(BEATS[1]!.ms + BEATS[2]!.ms + BEATS[3]!.ms + 200);
    expect(beatNow()).toBe('files');
    const after = q('[data-actor="laptop"] img')!.getAttribute('src');
    expect(after).toBe('/img/implant.en.slide');
    expect(after).not.toBe(before);
    // the picked specialty is the one that is marked
    expect(q('[data-film-specialty="implant"]')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps the chosen specialty out of the way of a language change: the same specialty, the other language’s files', async () => {
    mount({ specialty: 'endo' });
    await settle();
    expect(files.loads).toContain('endo.en');
    await act(async () => {
      await i18n.changeLanguage('ar');
    });
    await tick(300);
    expect(files.loads).toContain('endo.ar');
    expect(film().getAttribute('data-beat')).not.toBeNull();
  });
});

describe('the files it reads', () => {
  it('has data for every specialty in both languages (the tool made them all)', () => {
    const dir = resolve(__dirname, 'assets');
    for (const lang of ['en', 'ar']) {
      for (const id of ['ortho', 'implant', 'cosmetic', 'endo', 'prostho', 'perio', 'pedo', 'general', 'sleep', 'tmd', 'aligner', 'fullrehab', 'surgery', 'resto', 'oralmed']) {
        const d = JSON.parse(readFileSync(resolve(dir, `${id}.${lang}.json`), 'utf8'));
        expect(d.specialty).toBe(id);
        expect(d.lang).toBe(lang);
        expect(d.photos.length).toBeGreaterThanOrEqual(3);
        expect(d.steps.length).toBeGreaterThan(0);
        expect(d.plan.length).toBeGreaterThan(0);
        expect(d.webFrames).toBeGreaterThanOrEqual(1);
      }
    }
  });
});
