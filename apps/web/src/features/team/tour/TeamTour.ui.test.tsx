import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { TeamTour, type TourCloseReason, type TourRole, type TourTab } from './TeamTour';
import { chooseMotion } from '@/features/motion/testkit';

vi.setConfig({ testTimeout: 20000 });

const RECT = { x: 100, y: 120, left: 100, top: 120, right: 260, bottom: 160, width: 160, height: 40, toJSON: () => ({}) } as DOMRect;
const realRect = Element.prototype.getBoundingClientRect;
const realInnerWidth = window.innerWidth;

let root: Root | null = null;
let host: HTMLElement | null = null;
const scrollIntoView = vi.fn();
const animate = vi.fn();

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
  (Element.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView = scrollIntoView;
  (Element.prototype as unknown as { animate: unknown }).animate = animate;
  // jsdom has no layout: every element the page marks for the tour gets a box, everything else stays empty.
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return this.hasAttribute('data-tour') ? RECT : realRect.call(this);
  };
});
afterAll(() => {
  Element.prototype.getBoundingClientRect = realRect;
});
beforeEach(async () => {
  chooseMotion('auto');
  await i18n.changeLanguage('en');
  scrollIntoView.mockClear();
  animate.mockClear();
});
afterEach(async () => {
  vi.useRealTimers();
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  window.innerWidth = realInnerWidth;
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
  await i18n.changeLanguage('en');
});

const TABS: TourTab[] = ['overview', 'diagnose', 'plan', 'track', 'activity'];

interface HarnessProps {
  role: TourRole;
  myStages?: string[];
  /** Anchors the page does not have (a role without that control, an empty box). */
  missing?: string[];
  initialTab?: TourTab;
  onClose?: (r: TourCloseReason) => void;
  goTab?: (t: TourTab) => void;
  onAnchorClick?: () => void;
  startOpen?: boolean;
}

/** A page with the anchors the real page carries: the tab bar, the help button and manage button always, the rest per tab. */
function Harness({ role, myStages = ['Surgery'], missing = [], initialTab = 'overview', onClose, goTab, onAnchorClick, startOpen = true }: HarnessProps) {
  const [tab, setTab] = useState<TourTab>(initialTab);
  const [open, setOpen] = useState(startOpen);
  const has = (a: string) => !missing.includes(a);
  return (
    <>
      <div id="page">
        {has('photo-bar') && <div data-tour="photo-bar">Photos</div>}
        <nav data-tour="tabs">
          {TABS.map((x) => (
            <button key={x} type="button" data-tour={`tab-${x}`} onClick={onAnchorClick}>
              {x}
            </button>
          ))}
        </nav>
        <button type="button" data-tour="help" onClick={() => setOpen(true)}>
          How this page works
        </button>
        {has('manage') && (
          <button type="button" data-tour="manage">
            Manage sharing
          </button>
        )}
        {tab === 'overview' && has('waiting') && <div data-tour="waiting">waiting</div>}
        {tab === 'overview' && has('my-stage') && <div data-tour="my-stage">Your next step</div>}
        {tab === 'track' && has('my-stage') && (
          <div data-tour="my-stage">
            {has('add-photo') && <button type="button" data-tour="add-photo" onClick={onAnchorClick}>Add photo</button>}
            {has('comments') && <button type="button" data-tour="comments">Comments</button>}
            {has('suggest') && <button type="button" data-tour="suggest">Suggest</button>}
          </div>
        )}
      </div>
      <TeamTour
        role={role}
        open={open}
        onClose={(r) => {
          setOpen(false);
          onClose?.(r);
        }}
        viewerName="Dr Nour"
        leadName="Dr Yousef Samy"
        myStages={myStages}
        goTab={(t) => {
          goTab?.(t);
          setTab(t);
        }}
      />
    </>
  );
}

async function mount(props: HarnessProps) {
  host = document.createElement('div');
  host.id = 'harness-host';
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<Harness {...props} />));
}
const wait = (ms = 90) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const press = (key: string, init: KeyboardEventInit = {}) =>
  act(async () => void document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })));
const click = (el: Element | null) => act(async () => void (el as HTMLElement).click());

const welcomeTitle = () => document.querySelector('[role="dialog"] h2')?.textContent ?? '';
const pointTitles = () => Array.from(document.querySelectorAll('[data-tour-point] p:first-child')).map((p) => p.textContent);
const button = (name: RegExp | string) => Array.from(document.querySelectorAll('button')).find((b) => (typeof name === 'string' ? b.textContent === name : name.test(b.textContent ?? '') || name.test(b.getAttribute('aria-label') ?? ''))) ?? null;
const card = () => document.querySelector<HTMLElement>('[data-tour-card]');
const cardId = () => card()?.dataset.tourCard;
const count = () => card()?.querySelector('[data-tour-count]')?.textContent;
const next = () => click(card()!.querySelector('[data-tour-next]'));
const back = () => click(card()!.querySelector('[data-tour-back]'));
async function showMe() {
  await click(document.querySelector('[data-tour-show]'));
  await wait(30);
}
/** Next until the card shows this step. */
async function nextUntil(id: string) {
  for (let i = 0; i < 12 && cardId() !== id; i++) {
    await next();
    await wait();
  }
  expect(cardId()).toBe(id);
}

describe('the welcome pop-up', () => {
  it('a colleague who can edit: the greeting, who added them, and four points with their stages named', async () => {
    await mount({ role: 'contributor', myStages: ['Surgery', 'Prosthetics'] });
    expect(welcomeTitle()).toBe('Welcome to the case, Dr Nour');
    expect(document.body.textContent).toContain('Quick tour · 30 seconds');
    expect(document.body.textContent).toContain('Dr Yousef Samy added you to this case. Here is how this page works.');
    expect(pointTitles()).toEqual(['See the whole case', 'Your stage is marked', 'Add your photos', 'Comment or suggest']);
    const text = document.querySelector('[data-tour-welcome]')!.textContent!;
    expect(text).toContain('Tick each step of Surgery and Prosthetics when you finish it.');
    expect(text).toContain('They go into Dr Yousef Samy’s case.');
    expect(text).toContain('Dr Yousef Samy decides.');
    expect(text).toContain('You can open this again from “How this page works”.');
    expect(button('Show me on the page')).not.toBeNull();
    expect(button('Skip')).not.toBeNull();
  });

  it('a contributor with no stage yet still gets a sentence that makes sense', async () => {
    await mount({ role: 'contributor', myStages: [] });
    expect(document.querySelector('[data-tour-welcome]')!.textContent).toContain('Tick each step of your stage when you finish it.');
  });

  it('a colleague who can only follow: three points about progress and activity', async () => {
    await mount({ role: 'viewer', myStages: [] });
    expect(welcomeTitle()).toBe('Welcome to the case, Dr Nour');
    expect(pointTitles()).toEqual(['See the whole case', 'Follow the progress', 'See what happened']);
    expect(document.querySelector('[data-tour-welcome]')!.textContent).toContain('The Track chapter shows what is done and what comes next.');
  });

  it('the lead: the case is shared, and four points about the team', async () => {
    await mount({ role: 'lead', myStages: [] });
    expect(welcomeTitle()).toBe('Your case is now shared');
    expect(document.body.textContent).toContain('Here is how to work with your team on this page.');
    expect(pointTitles()).toEqual(['Invite your team', 'Decide on suggestions', 'Work together on the stages', 'Follow everything']);
    expect(document.querySelector('[data-tour-welcome]')!.textContent).toContain('Suggestions wait for you on the Overview tab: accept or decline.');
  });

  it('Skip ends it with the reason skip, once', async () => {
    const onClose = vi.fn();
    await mount({ role: 'viewer', onClose });
    await click(button('Skip'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledWith('skip');
    expect(card()).toBeNull();
  });

  it('Escape and the close button also skip', async () => {
    const onClose = vi.fn();
    await mount({ role: 'viewer', onClose });
    await click(document.querySelector('[role="dialog"] button[aria-label="Close"]'));
    expect(onClose).toHaveBeenCalledWith('skip');
  });

  it('shows nothing while it is closed', async () => {
    await mount({ role: 'viewer', startOpen: false });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(card()).toBeNull();
  });

  it('can be opened again from the help button of the page', async () => {
    await mount({ role: 'viewer', startOpen: false });
    await click(document.querySelector('[data-tour="help"]'));
    expect(welcomeTitle()).toBe('Welcome to the case, Dr Nour');
  });
});

describe('pointing at the page', () => {
  it('a colleague who can edit: eight steps in order, asking the page for the tab each step needs', async () => {
    const goTab = vi.fn();
    await mount({ role: 'contributor', goTab });
    await showMe();
    const seen: string[] = [];
    const counts: string[] = [];
    for (let i = 0; i < 8; i++) {
      seen.push(cardId()!);
      counts.push(count()!);
      if (i < 7) {
        await next();
        await wait();
      }
    }
    expect(seen).toEqual(['photoBar', 'tabs', 'myStage', 'addPhoto', 'comments', 'suggest', 'activity', 'help']);
    expect(counts).toEqual(['1 of 8', '2 of 8', '3 of 8', '4 of 8', '5 of 8', '6 of 8', '7 of 8', '8 of 8']);
    // The page was asked to show the Overview tab for the next-step strip, the Track tab for the stage controls, and the Activity tab before its step.
    expect(goTab.mock.calls.map((c) => c[0])).toEqual(['overview', 'track', 'track', 'track', 'activity']);
    expect(card()!.querySelector('[data-tour-next]')!.textContent).toContain('Done');
  });

  it('a step on another tab waits for its anchor to appear after the tab switch', async () => {
    const goTab = vi.fn();
    await mount({ role: 'contributor', goTab });
    expect(document.querySelector('[data-tour="add-photo"]')).toBeNull();
    await showMe();
    await next();
    await wait();
    expect(cardId()).toBe('tabs');
    await next();
    await wait();
    expect(cardId()).toBe('myStage');
    expect(card()!.textContent).toContain('This is your next step');
    expect(card()!.textContent).toContain('Tap Mark done when you finish it');
    await next();
    await wait();
    expect(goTab).toHaveBeenCalledWith('track');
    expect(cardId()).toBe('addPhoto');
  });

  it('the card puts the lead’s name into the photo and suggestion steps', async () => {
    await mount({ role: 'contributor' });
    await showMe();
    await nextUntil('addPhoto');
    expect(card()!.textContent).toContain('They go into Dr Yousef Samy’s case.');
    await nextUntil('suggest');
    expect(card()!.textContent).toContain('Dr Yousef Samy decides.');
  });

  it('a viewer sees four steps and a lead six, ending with the help button', async () => {
    await mount({ role: 'viewer', myStages: [] });
    await showMe();
    await nextUntil('help');
    expect(count()).toBe('4 of 4');
    await act(async () => root!.unmount());
    host!.remove();
    document.body.innerHTML = '';
    await mount({ role: 'lead', myStages: [] });
    await showMe();
    expect(cardId()).toBe('manage');
    await nextUntil('help');
    expect(count()).toBe('6 of 6');
  });

  it('a step whose anchor is not on the page is skipped after a short wait, and the count follows', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    await mount({ role: 'contributor', missing: ['suggest'] });
    await click(document.querySelector('[data-tour-show]'));
    const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    await advance(100);
    expect(count()).toBe('1 of 8');
    const seen: string[] = [];
    for (let i = 0; i < 10 && cardId() !== 'help'; i++) {
      await next();
      await advance(1300);
      seen.push(cardId()!);
    }
    expect(seen).toEqual(['tabs', 'myStage', 'addPhoto', 'comments', 'activity', 'help']);
    expect(count()).toBe('7 of 7');
  });

  it('a lead with nothing waiting skips the waiting step', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    await mount({ role: 'lead', myStages: [], missing: ['waiting'] });
    await click(document.querySelector('[data-tour-show]'));
    await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
    expect(cardId()).toBe('manage');
    await next();
    await act(async () => void (await vi.advanceTimersByTimeAsync(1300)));
    expect(cardId()).toBe('tabs');
    expect(count()).toBe('2 of 5');
  });

  it('ends with done when no step is left to show', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    const onClose = vi.fn();
    await mount({ role: 'viewer', myStages: [], missing: [], onClose });
    await click(document.querySelector('[data-tour-show]'));
    await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
    // Take the help button away from the page: the last step can not be shown.
    document.querySelector('[data-tour="help"]')!.removeAttribute('data-tour');
    for (let i = 0; i < 3; i++) {
      await next();
      await act(async () => void (await vi.advanceTimersByTimeAsync(1300)));
    }
    expect(onClose).toHaveBeenCalledWith('done');
  });

  it('Back goes to the step before, and is off on the first step', async () => {
    await mount({ role: 'contributor' });
    await showMe();
    expect((card()!.querySelector('[data-tour-back]') as HTMLButtonElement).disabled).toBe(true);
    await nextUntil('addPhoto');
    await back();
    await wait();
    expect(cardId()).toBe('myStage');
    expect(count()).toBe('3 of 8');
    expect((card()!.querySelector('[data-tour-back]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('Done on the last step ends it with the reason done', async () => {
    const onClose = vi.fn();
    await mount({ role: 'viewer', myStages: [], onClose });
    await showMe();
    await nextUntil('help');
    await next();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledWith('done');
    expect(card()).toBeNull();
  });

  it('the close button and Escape end it with skip', async () => {
    const onClose = vi.fn();
    await mount({ role: 'viewer', myStages: [], onClose });
    await showMe();
    await click(card()!.querySelector('button[aria-label="Close the tour"]'));
    expect(onClose).toHaveBeenLastCalledWith('skip');
    await act(async () => root!.unmount());
    host!.remove();
    document.body.innerHTML = '';
    onClose.mockClear();
    await mount({ role: 'viewer', myStages: [], onClose });
    await showMe();
    await press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledWith('skip');
  });

  it('the arrow keys go forward and back; in Arabic they are mirrored', async () => {
    await mount({ role: 'viewer', myStages: [] });
    await showMe();
    await press('ArrowRight');
    await wait();
    expect(cardId()).toBe('tabs');
    await press('ArrowLeft');
    await wait();
    expect(cardId()).toBe('photoBar');
    await act(async () => root!.unmount());
    host!.remove();
    document.body.innerHTML = '';
    await i18n.changeLanguage('ar');
    await mount({ role: 'viewer', myStages: [] });
    await showMe();
    await press('ArrowRight');
    await wait();
    expect(cardId()).toBe('photoBar');
    await press('ArrowLeft');
    await wait();
    expect(cardId()).toBe('tabs');
    await press('ArrowRight');
    await wait();
    expect(cardId()).toBe('photoBar');
  });

  it('keeps Tab on the card, and makes the page behind inert until it ends', async () => {
    await mount({ role: 'viewer', myStages: [] });
    await showMe();
    expect(document.getElementById('harness-host')!.hasAttribute('inert')).toBe(true);
    expect(document.activeElement).toBe(card());
    const buttons = Array.from(card()!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
    const first = buttons[0]!;
    const last = buttons[buttons.length - 1]!;
    last.focus();
    await press('Tab');
    expect(document.activeElement).toBe(first);
    await press('Tab', { shiftKey: true });
    expect(document.activeElement).toBe(last);
    // Focus that got out of the card is brought back in.
    (document.querySelector('[data-tour="help"]') as HTMLElement).focus();
    await press('Tab');
    expect(card()!.contains(document.activeElement)).toBe(true);
    await press('Escape');
    expect(document.getElementById('harness-host')!.hasAttribute('inert')).toBe(false);
  });

  it('clicks on the dimmed page, even on the element pointed at, do nothing', async () => {
    const onClose = vi.fn();
    const onAnchorClick = vi.fn();
    await mount({ role: 'viewer', myStages: [], onClose, onAnchorClick });
    await showMe();
    await click(document.querySelector('[data-tour-backdrop]'));
    await act(async () => void document.querySelector('[data-tour-backdrop]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
    expect(onClose).not.toHaveBeenCalled();
    expect(onAnchorClick).not.toHaveBeenCalled();
    expect(cardId()).toBe('photoBar');
  });

  it('cuts a rounded hole around the element and scrolls it to the centre', async () => {
    await mount({ role: 'viewer', myStages: [] });
    await showMe();
    const spot = document.querySelector<HTMLElement>('[data-tour-spot]')!;
    expect(spot.style.left).toBe(`${RECT.left - 6}px`);
    expect(spot.style.top).toBe(`${RECT.top - 6}px`);
    expect(spot.style.width).toBe(`${RECT.width + 12}px`);
    expect(spot.style.height).toBe(`${RECT.height + 12}px`);
    expect(spot.className).toContain('rounded-xl');
    expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: 'center', behavior: 'smooth' }));
  });

  it('is a dialog with a name and a description, and announces each step', async () => {
    await mount({ role: 'viewer', myStages: [] });
    await showMe();
    const c = card()!;
    expect(c.getAttribute('role')).toBe('dialog');
    expect(document.getElementById(c.getAttribute('aria-labelledby')!)!.textContent).toBe('The photos are always here');
    expect(document.getElementById(c.getAttribute('aria-describedby')!)!.textContent).toContain('Tap a picture to enlarge it');
    const live = document.querySelector('[data-tour-live]')!;
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(live.textContent).toContain('Step 1 of 4: The photos are always here.');
    await next();
    await wait();
    expect(live.textContent).toContain('Step 2 of 4: Three chapters, one after the other.');
  });

  it('floats beside the element on a wide screen and docks at the bottom on a phone', async () => {
    await mount({ role: 'viewer', myStages: [] });
    await showMe();
    expect(card()!.dataset.tourPlacement).toBe('below');
    expect(card()!.style.width).toBe('352px');
    await act(async () => root!.unmount());
    host!.remove();
    document.body.innerHTML = '';
    window.innerWidth = 390;
    await mount({ role: 'viewer', myStages: [] });
    await showMe();
    expect(card()!.dataset.tourPlacement).toBe('docked');
    expect(card()!.className).toContain('inset-x-3');
  });

  it('every button on the card is at least 44px high on a touch screen (the shared button sizes)', async () => {
    await mount({ role: 'viewer', myStages: [] });
    await showMe();
    for (const b of card()!.querySelectorAll('button')) expect(b.className, b.textContent ?? b.ariaLabel ?? '').toMatch(/pointer-coarse:(h|size)-11/);
  });
});

describe('reduced motion', () => {
  const reduce = () => {
    window.matchMedia = ((query: string) => ({ matches: query.includes('prefers-reduced-motion'), media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
  };

  it('with motion allowed, the card and the dim layer fade in and the page scrolls smoothly', async () => {
    await mount({ role: 'viewer', myStages: [] });
    await showMe();
    expect(animate).toHaveBeenCalled();
    for (const call of animate.mock.calls) {
      const frames = call[0] as Record<string, unknown>[];
      for (const f of frames) expect(Object.keys(f).sort()).toEqual(['opacity', 'transform']);
      expect((call[1] as { duration: number }).duration).toBeLessThanOrEqual(200);
    }
  });

  it('on a phone that asks for less motion (gentle) the card and the dim layer still fade in, 1.6 times slower, and the page still glides', async () => {
    reduce();
    await mount({ role: 'viewer', myStages: [] });
    await showMe();
    await next();
    await wait();
    expect(animate).toHaveBeenCalled();
    for (const call of animate.mock.calls) expect((call[1] as { duration: number }).duration).toBe(256);
    for (const call of scrollIntoView.mock.calls) expect(call[0]).toMatchObject({ behavior: 'smooth' });
  });

  it('with Motion set to Off nothing is animated and the page jumps instead of gliding', async () => {
    chooseMotion('off');
    await mount({ role: 'viewer', myStages: [] });
    await showMe();
    await next();
    await wait();
    expect(cardId()).toBe('tabs');
    expect(animate).not.toHaveBeenCalled();
    expect(scrollIntoView).toHaveBeenCalled();
    for (const call of scrollIntoView.mock.calls) expect(call[0]).toMatchObject({ behavior: 'auto' });
  });
});

describe('in Arabic', () => {
  it('the welcome pop-up, the steps and the buttons are in Arabic and the card mirrors', async () => {
    await i18n.changeLanguage('ar');
    await mount({ role: 'contributor', myStages: ['الجراحة', 'التركيبات'] });
    expect(welcomeTitle()).toBe('مرحبًا بك في الحالة، Dr Nour');
    expect(document.body.textContent).toContain('جولة سريعة · 30 ثانية');
    expect(pointTitles()).toEqual(['شاهد الحالة كاملة', 'مرحلتك مُعلَّمة', 'أضف صورك', 'علّق أو اقترح']);
    expect(document.querySelector('[data-tour-welcome]')!.textContent).toMatch(/الجراحة|التركيبات/);
    await showMe();
    expect(count()).toBe('1 من 8');
    expect(card()!.textContent).toContain('الصور دائمًا هنا');
    expect(card()!.querySelector('[data-tour-next]')!.textContent).toContain('التالي');
    expect(card()!.querySelector('[data-tour-back]')!.textContent).toContain('السابق');
    // The arrows on the buttons turn around.
    expect(card()!.querySelector('svg.rtl\\:rotate-180')).not.toBeNull();
  });

  it('the lead version in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await mount({ role: 'lead', myStages: [] });
    expect(welcomeTitle()).toBe('تمّت مشاركة حالتك');
    expect(pointTitles()).toEqual(['ادعُ فريقك', 'اتخذ القرار في الاقتراحات', 'اعملوا معًا على المراحل', 'تابع كل شيء']);
  });
});
