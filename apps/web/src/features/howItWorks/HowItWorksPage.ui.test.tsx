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

// Real timers for waiting on animations (the story's own clock runs on the fake ones).
const realSetTimeout = globalThis.setTimeout;
let root: Root | null = null;
let host: HTMLElement | null = null;
let reduced = false;
const realMatchMedia = window.matchMedia;
const realFetch = globalThis.fetch;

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

const live = () => host!.querySelector('[data-testid="story-live"]')!.textContent ?? '';
const btn = (label: string | RegExp) =>
  [...host!.querySelectorAll('button')].find((b) => (typeof label === 'string' ? b.getAttribute('aria-label') === label || b.textContent === label : label.test(b.getAttribute('aria-label') ?? b.textContent ?? '')));
const click = (el: Element | undefined) => act(() => (el as HTMLElement).click());
const tick = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
/** Let n scenes play out (one at a time: the clock for the next scene is only set once the screen has caught up). */
async function scenes(n: number) {
  for (let i = 0; i < n; i++) await tick(3200);
}
const current = () => host!.querySelector('[aria-current="step"]')?.getAttribute('data-segment') ?? null;
const key = (k: string, target: EventTarget = document.body) => act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
/** Wait (real time) until the headline on screen is the one we expect: the old text fades out first. */
async function headline(text: string) {
  for (let i = 0; i < 60; i++) {
    if (host!.querySelector('h2')?.textContent === text) return;
    await act(async () => new Promise<void>((r) => realSetTimeout(r, 25)));
  }
  throw new Error(`headline never became "${text}": "${host!.querySelector('h2')?.textContent}"`);
}

describe('How it works: the story', () => {
  it('opens on scene 1 with a step label, a headline, one supporting line, twenty-one progress segments and a page title', () => {
    mount();
    expect(host!.querySelector('h1')!.textContent).toBe('How it works');
    expect(host!.querySelector('[data-testid="story-step-label"]')!.textContent).toBe('Step 1 · Photos');
    expect(host!.querySelector('h2')!.textContent).toBe('Drop your photos in, they sort themselves');
    expect(host!.textContent).toContain('Three photos a row on your phone. Drag any photo to any category.');
    expect(host!.querySelectorAll('[data-segment]')).toHaveLength(21);
    expect(current()).toBe('1');
    expect(document.title).toBe('How it works · CaseCapture');
    // The picture is decorative; each scene is announced politely instead.
    expect(host!.querySelector('[data-testid="story-stage"]')!.getAttribute('aria-hidden')).toBe('true');
    const status = host!.querySelector('[data-testid="story-live"]')!;
    expect(status.getAttribute('role')).toBe('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(live()).toBe('Scene 1 of 21: Drop your photos in, they sort themselves. Three photos a row on your phone. Drag any photo to any category.');
  });

  it('plays by itself, about 3 s per scene (under 70 s in all), and ends on the call to action after the twenty-first', async () => {
    mount();
    await tick(3100);
    expect(current()).toBe('1');
    await tick(200);
    expect(current()).toBe('2');
    expect(live()).toContain('Scene 2 of 21: Details fill themselves from the X-ray.');
    await scenes(19);
    expect(current()).toBe('21');
    await tick(3200);
    expect(current()).toBeNull();
    expect(live()).toContain('Ready when you are');
    // It stops there: nothing moves on its own any more.
    await tick(20_000);
    expect(live()).toContain('Ready when you are');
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
    expect(current()).toBe('2');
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
    expect(current()).toBe('2');
    // Some phones report "hidden" twice in a row: it must still carry on when the page is back.
    setVisibility('hidden');
    setVisibility('hidden');
    await tick(60_000);
    expect(current()).toBe('2');
    setVisibility('visible');
    await tick(3300);
    expect(current()).toBe('3');
    // Paused by the dentist, then hidden and shown: it stays paused.
    click(btn('Pause'));
    setVisibility('hidden');
    setVisibility('visible');
    await tick(30_000);
    expect(current()).toBe('3');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  });

  it('previous, next and the segments move around; the scene text follows', async () => {
    mount();
    click(btn('Pause'));
    expect(btn('Previous scene')!.hasAttribute('disabled')).toBe(true);
    click(btn('Next scene'));
    expect(current()).toBe('2');
    click(btn('Next scene'));
    expect(current()).toBe('3');
    await headline('Clinical records in seconds');
    click(btn('Previous scene'));
    expect(current()).toBe('2');
    click(btn(/^Go to scene 4:/));
    expect(current()).toBe('4');
    expect(live()).toContain('Tap a few chips');
    // Going by hand while paused stays paused.
    await tick(20_000);
    expect(current()).toBe('4');
  });

  it('arrow keys work, and are mirrored in Arabic', async () => {
    mount();
    click(btn('Pause'));
    key('ArrowRight');
    expect(current()).toBe('2');
    key('ArrowLeft');
    expect(current()).toBe('1');
    act(() => root!.unmount());
    host!.remove();

    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount();
    click(btn('إيقاف مؤقت'));
    key('ArrowLeft');
    expect(current()).toBe('2');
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
    expect(current()).toBe('2');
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
    expect(current()).toBe('2');
    expect(btn('Pause')).toBeDefined();
    await tick(3300);
    expect(current()).toBe('3');
    // A plain tap (no drag) changes nothing either.
    act(() => void section.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 100 })));
    act(() => void section.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 201, clientY: 100 })));
    await tick(3300);
    expect(current()).toBe('4');
  });

  it('"Skip to the end" jumps to the call to action; "Watch again" replays from scene 1', async () => {
    mount();
    click(btn(/Skip to the end/));
    expect(current()).toBeNull();
    expect(btn('Next scene')!.hasAttribute('disabled')).toBe(true);
    click(btn('Watch again'));
    expect(current()).toBe('1');
    expect(btn('Pause')).toBeDefined();
    await tick(3300);
    expect(current()).toBe('2');
  });

  it('?scene=N opens at that scene, and ?loop=1 plays on forever with no buttons and no call to action', async () => {
    mount('/how-it-works?scene=3&loop=1');
    expect(current()).toBe('3');
    expect(host!.querySelector('[data-testid="how-it-works"]')!.getAttribute('data-mode')).toBe('loop');
    // Clean for recording: no header, no controls, a visually hidden title; the progress stays.
    expect(host!.querySelector('header')).toBeNull();
    expect(btn('Next scene')).toBeUndefined();
    expect(btn('Pause')).toBeUndefined();
    expect(host!.querySelector('h1')!.className).toContain('sr-only');
    expect(host!.querySelectorAll('[data-segment]')).toHaveLength(21);
    await scenes(19);
    expect(current()).toBe('1');
    await scenes(5);
    expect(current()).not.toBeNull();
    expect(host!.querySelector('a[href="/register"]')).toBeNull();
  });
});

describe('How it works: scenes 10 to 21 (the app around the editor)', () => {
  const NEW = [
    { n: 10, title: 'Share a link, not a file', body: 'Send a link instead of a file. It is encrypted, and it stops working by itself.', label: 'Sharing', art: 'Create your free account' },
    { n: 11, title: 'Your cases, everywhere', body: 'Sign in on any device and your cases are there, in your own Google Drive, in tidy folders per patient.', label: 'On every device', art: 'Google Drive' },
    { n: 12, title: 'Make it yours', body: 'Your own columns, plans and wording for each specialty. The app suggests, you decide.', label: 'Your templates', art: 'My templates' },
    { n: 13, title: 'Rewards as you go', body: 'Levels, streaks and weekly goals turn your work into free cases.', label: 'Rewards', art: '13 more cases to Silver' },
    { n: 14, title: 'Plan the whole treatment, tick it off as you go', body: 'Turn the treatment steps into stages, add a stage from another specialty, say who does it, and mark each step done. Your library and your exports show the progress.', label: 'Treatment journey', art: 'Re-evaluation' },
    { n: 15, title: 'Your patient sees the plan and the progress', body: 'One private link, written in plain words in Arabic or English. Update it after each visit; the link stays the same. Patients ask questions on WhatsApp. A patient page uses one case, once per patient (your first pages are free), and updates never cost anything.', label: 'Patient page', art: 'I have a question' },
    { n: 16, title: 'Change it once. It is everywhere.', body: 'Your name, theme, language and your own templates follow you to every device within seconds. On a new device, your cases come back from your own Google Drive with a clear progress bar.', label: 'Your account', art: 'My templates' },
    { n: 17, title: 'Updates arrive by themselves', body: 'The app checks for a new version as you move around and updates when nothing is being typed. Nothing you wrote is ever lost.', label: 'Updates', art: 'Updating to the latest version…' },
    { n: 18, title: 'Every step, with its photos', body: 'Attach photos to a treatment step and mark them Before, During or After. They appear under that step in PowerPoint, PDF, the web page and your patient’s page.', label: 'Step photos', art: 'Treatment photos by step' },
    { n: 19, title: 'More detail on every tooth', body: 'Tooth chart options now branch: Extraction, then Surgical, then With cyst removal. Tick several on one tooth, and add your own options and marks in My templates.', label: 'Tooth chart', art: 'Extraction · surgical · with cyst removal: 38' },
    { n: 20, title: 'Name the specialist for each stage', body: 'Type a name or pick a colleague who is on CaseCapture, then invite them on WhatsApp or notify them in the app. It prints as “with Dr …” in your files, and you can write your own stage names too.', label: 'Specialists', art: 'On CaseCapture' },
    { n: 21, title: 'Make it yours: your own templates', body: 'Tap New template in My templates: a name, an icon and a specialty to start from. There is also a new specialty, Full-mouth rehabilitation, with six phases.', label: 'Your own templates', art: 'Full-mouth Rehabilitation' },
  ];
  const stage = () => host!.querySelector('[data-testid="story-stage"]')!;

  it('plays all twenty-one scenes in order with their own headline (steps 1 to 8, the end of a case, then 10 to 21)', async () => {
    mount();
    click(btn('Pause'));
    const titles: string[] = [];
    for (let i = 0; i < 21; i++) {
      await headline(t(`howItWorks.s${i + 1}Title`));
      titles.push(host!.querySelector('h2')!.textContent!);
      expect(current()).toBe(String(i + 1));
      expect(stage().children.length).toBeGreaterThan(0);
      if (i < 20) click(btn('Next scene'));
    }
    expect(titles.slice(8)).toEqual([
      'Present it and share it',
      'Share a link, not a file',
      'Your cases, everywhere',
      'Make it yours',
      'Rewards as you go',
      'Plan the whole treatment, tick it off as you go',
      'Your patient sees the plan and the progress',
      'Change it once. It is everywhere.',
      'Updates arrive by themselves',
      'Every step, with its photos',
      'More detail on every tooth',
      'Name the specialist for each stage',
      'Make it yours: your own templates',
    ]);
    expect(new Set(titles).size).toBe(21);
  }, 30_000);

  it.each(NEW)('?scene=$n opens the scene with its label, headline, line and drawing; the drawing is decorative', ({ n, title, body, label, art }) => {
    mount(`/how-it-works?scene=${n}`);
    expect(current()).toBe(String(n));
    expect(host!.querySelector('h2')!.textContent).toBe(title);
    expect(host!.querySelector('[data-testid="story-step-label"]')!.textContent).toBe(label);
    expect(host!.textContent).toContain(body);
    expect(live()).toBe(`Scene ${n} of 21: ${title}. ${body}`);
    expect(stage().getAttribute('aria-hidden')).toBe('true');
    expect(stage().textContent).toContain(art);
  });

  it('the ?scene=10 deep link plays on to 11 to 21 and then the call to action', async () => {
    mount('/how-it-works?scene=10');
    for (const n of [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]) {
      await tick(3300);
      expect(current()).toBe(String(n));
    }
    await tick(3200);
    expect(current()).toBeNull();
    expect(live()).toContain('Ready when you are');
  });

  it('a looping link wraps from the twenty-first scene back to the first', async () => {
    mount('/how-it-works?scene=21&loop=1');
    expect(current()).toBe('21');
    await tick(3300);
    expect(current()).toBe('1');
    expect(host!.querySelector('a[href="/register"]')).toBeNull();
  });

  it('keyboard and swipe reach the new scenes like any other', () => {
    mount('/how-it-works?scene=9');
    click(btn('Pause'));
    key('ArrowRight');
    expect(current()).toBe('10');
    const section = host!.querySelector('section')!;
    act(() => void section.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 100 })));
    act(() => void section.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 100, clientY: 100 })));
    expect(current()).toBe('11');
    click(btn(/^Go to scene 21:/));
    expect(current()).toBe('21');
    expect(btn('Next scene')!.hasAttribute('disabled')).toBe(false);
    key('ArrowRight');
    expect(current()).toBeNull();
  });

  describe('with reduced motion', () => {
    beforeEach(() => {
      reduced = true;
    });

    it('each new scene shows its final frame (fades only) and the story still advances by itself', async () => {
      mount('/how-it-works?scene=10');
      // Scene 10: only the last countdown number is drawn, never the first ones; the sign-up bar is there.
      expect(stage().textContent).toContain('1 day');
      expect(stage().textContent).not.toContain('7 days');
      expect(stage().textContent).toContain('Create your free account');
      expect(host!.querySelector('.story-fill')).toBeNull();
      expect(btn('Pause')).toBeDefined();
      for (const n of [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]) {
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
    ])('scene $n shows its end state under reduced motion', ({ n, has, not }) => {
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
    });
  });

  it('is in natural Arabic, right to left, for each new scene', async () => {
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
      { n: 17, title: 'التحديثات تصلك من تلقاء نفسها', label: 'التحديثات', art: 'جارٍ التحديث إلى أحدث إصدار…' },
      { n: 18, title: 'كل خطوة بصورها', label: 'صور الخطوات', art: 'صور العلاج حسب الخطوة' },
      { n: 19, title: 'تفاصيل أكثر لكل سن', label: 'مخطط الأسنان', art: 'خلع · جراحي · مع إزالة كيسة: 38' },
      { n: 20, title: 'سمِّ الأخصائي لكل مرحلة', label: 'الأخصائيون', art: 'سارة حسن' },
      { n: 21, title: 'اجعلها لك: قوالبك الخاصة', label: 'قوالبك الخاصة', art: 'إعادة تأهيل الفم الكامل' },
    ];
    for (const a of AR) {
      mount(`/how-it-works?scene=${a.n}`);
      expect(host!.querySelector('h2')!.textContent).toBe(a.title);
      expect(host!.querySelector('[data-testid="story-step-label"]')!.textContent).toBe(a.label);
      expect(stage().textContent).toContain(a.art);
      expect(live()).toContain(`المشهد ${a.n} من 21`);
      // The drawing itself does not mirror (its boxes keep their places) but every word in it follows the language on its own.
      if (a.n >= 14) {
        expect(stage().querySelector<HTMLElement>('[data-artboard] > div')!.style.direction).toBe('ltr');
        expect(stage().querySelectorAll('[dir="auto"]').length).toBeGreaterThan(0);
      }
      act(() => root!.unmount());
      host!.remove();
    }
  });

  it('has a headline, a line and a label in both languages for every scene (no missing translation keys)', async () => {
    for (const lng of ['en', 'ar']) {
      await i18n.changeLanguage(lng);
      const missing: string[] = [];
      for (let n = 1; n <= 21; n++) for (const k of [`howItWorks.s${n}Title`, `howItWorks.s${n}Body`]) if (!i18n.exists(k) || i18n.t(k) === k) missing.push(k);
      for (let n = 10; n <= 21; n++) if (!i18n.exists(`howItWorks.label${n}`)) missing.push(`label${n}`);
      expect(missing, lng).toEqual([]);
    }
  });
});

describe('How it works: the ending', () => {
  const finish = () => click(btn(/Skip to the end/));

  it('signed out: "Create a free account" and "Log in"', async () => {
    mount();
    finish();
    await headline('Ready when you are');
    const reg = host!.querySelector<HTMLAnchorElement>('a[href="/register"]')!;
    expect(reg.textContent).toBe('Create a free account');
    // The header has a Log in link too, so the one in the ending is the second.
    expect([...host!.querySelectorAll('a[href="/login"]')].some((a) => a.textContent === 'Log in')).toBe(true);
    expect(host!.textContent).toContain('Free to start.');
    expect(btn('Start your first case')).toBeUndefined();
  });

  it('signed in: "Start your first case" opens the New case dialog; no sign-up links', async () => {
    useSession.setState({ status: 'signedIn', user: { id: 'u1', name: 'Dr A', email: 'a@x.com', role: 'dentist' } as never });
    mount('/how-it-works', false);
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
    mount();
    finish();
    await headline('Ready when you are');
    expect(document.activeElement).toBe(host!.querySelector('h2'));
  });
});

describe('How it works: remembering that it was seen', () => {
  beforeEach(() => useSession.setState({ status: 'signedIn', user: { id: 'u1', name: 'Dr A', email: 'a@x.com', role: 'dentist' } as never }));

  it('finishing the story sets the onboarded flag', async () => {
    mount('/how-it-works', false);
    expect(useSettings.getState().onboarded).toBe(false);
    await scenes(21);
    expect(useSettings.getState().onboarded).toBe(true);
  });

  it('skipping sets it too; in the welcome visit "Skip" goes straight to Home', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() =>
      root!.render(
        <MemoryRouter initialEntries={[{ pathname: '/how-it-works', state: { welcome: true } }]}>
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
    await scenes(2);
    expect(useSettings.getState().onboarded).toBe(false);
  });

  it('nothing is saved for a visitor who is not signed in', async () => {
    useSession.setState({ status: 'signedOut', user: null });
    mount();
    await scenes(21);
    expect(useSettings.getState().onboarded).toBe(false);
  });
});

describe('How it works: reduced motion', () => {
  beforeEach(() => {
    reduced = true;
  });

  it('still plays by itself, with the pause button there; only the movement is gone', async () => {
    mount();
    expect(btn('Pause')).toBeDefined();
    await tick(3300);
    expect(current()).toBe('2');
    await tick(3300);
    expect(current()).toBe('3');
    // The progress is a still bar (no running CSS animation), and the buttons still work.
    expect(host!.querySelector('.story-fill')).toBeNull();
    click(btn('Pause'));
    await tick(30_000);
    expect(current()).toBe('3');
    click(btn('Play'));
    await tick(3300);
    expect(current()).toBe('4');
    key('ArrowRight');
    expect(current()).toBe('5');
  });

  it('keeps playing after a swipe, and a looping link keeps looping', async () => {
    mount();
    const section = host!.querySelector('section')!;
    act(() => void section.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 100 })));
    act(() => void section.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 100, clientY: 100 })));
    expect(current()).toBe('2');
    await tick(3300);
    expect(current()).toBe('3');
    act(() => root!.unmount());
    host!.remove();
    mount('/how-it-works?loop=1');
    await scenes(21);
    expect(current()).toBe('1');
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
    click(btn('Pause'));
    const labels: string[] = [];
    for (let i = 0; i < 21; i++) {
      // The old text fades out first (real time), then the next scene's label is on screen.
      await headline(t(`howItWorks.s${i + 1}Title`));
      labels.push(host!.querySelector('[data-testid="story-step-label"]')!.textContent!);
      if (i < 20) click(btn('Next scene'));
    }
    expect(labels).toEqual([
      'Step 1 · Photos',
      'Step 2 · Patient',
      'Step 3 · Clinical records',
      'Step 4 · Key findings',
      'Step 5 · Problem list',
      'Steps 6–7 · Treatment plan & Justification',
      'Step 8 · Treatment steps',
      'Step 10 · Review & export',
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
    ]);
  }, 30_000);
});

describe('How it works: Arabic and no network', () => {
  it('shows natural Arabic copy for the twenty-one scenes and the ending, right to left', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount();
    expect(host!.querySelector('h1')!.textContent).toBe('كيف يعمل');
    expect(host!.querySelector('h2')!.textContent).toBe('أسقط صورك وسترتّب نفسها');
    expect(host!.querySelector('[data-testid="story-step-label"]')!.textContent).toBe('الخطوة 1 · الصور');
    expect(document.title).toBe('كيف يعمل · كيس كابتشر');
    expect(live()).toBe('المشهد 1 من 21: أسقط صورك وسترتّب نفسها. ثلاث صور في كل صف على هاتفك. واسحب أي صورة إلى أي فئة.');
    const en = i18n.getResourceBundle('en', 'translation').howItWorks as Record<string, string>;
    const ar = i18n.getResourceBundle('ar', 'translation').howItWorks as Record<string, string>;
    expect(Object.keys(ar).sort()).toEqual(Object.keys(en).sort());
    for (const k of Object.keys(en)) {
      if (['filePdf', 'opg', 'sampleAge'].includes(k)) continue;
      expect(ar[k], k).not.toBe(en[k]);
      expect(ar[k]!.trim(), k).not.toBe('');
    }
    expect(host!.querySelector('[role="group"]')!.getAttribute('aria-label')).toBe('تقدّم القصة');
  });

  it('the page and the whole story make no network calls', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as never;
    const xhr = vi.spyOn(XMLHttpRequest.prototype, 'open');
    mount();
    await scenes(22);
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
  });
});
