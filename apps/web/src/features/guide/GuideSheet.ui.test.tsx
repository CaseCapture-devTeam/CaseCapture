import { describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { GUIDES } from './guides';
import { clickEl, guideButton, mountGuide, pressEscape, q, qa, setReducedMotion, setupGuideTests, until, wait } from './guide.testkit';

/**
 * The story's drawings are big. This stand-in counts how often the real module is loaded (the factory runs once, the first time anything imports it), so the tests can prove
 * it is not loaded before a sheet opens, and that the real scene plays once it is.
 */
const story = vi.hoisted(() => ({ loads: 0 }));
vi.mock('@/features/howItWorks/Illustrations', async (orig) => {
  story.loads += 1;
  return orig<typeof import('@/features/howItWorks/Illustrations')>();
});

setupGuideTests('guide-sheet-test');

const open = async (id: 'diagnose' | 'plan' | 'track' | 'photos' = 'diagnose') => {
  await mountGuide(id);
  const b = guideButton(id)!;
  b.focus();
  await clickEl(b);
  await until(() => q('[role="dialog"]') !== null, 20);
};
const sceneBox = () => q('[data-guide-scene]');

describe('the Guide sheet', () => {
  // First on purpose: it needs the story module to be untouched.
  it('the story code is NOT loaded until a sheet opens; then the scene shows a skeleton and plays the right scene', async () => {
    expect(story.loads).toBe(0);
    await mountGuide('plan');
    expect(story.loads).toBe(0);
    await clickEl(guideButton('plan'));
    await until(() => sceneBox() !== null);
    expect(story.loads).toBe(1);
    // the plan guide plays scene 4 of the story ("Plan: every problem gets a treatment")
    expect(sceneBox()!.getAttribute('data-guide-scene')).toBe('4');
    expect(q('[data-guide-skeleton]')).toBeNull();
    expect(q('[data-guide-scene-box]')!.className).toContain('aspect-[16/11]');
    expect(q('[data-guide-scene-box]')!.getAttribute('aria-label')).toBe('Animation: Plan');
  });

  it('opens with the screen\'s name, the moving tutorial, the points in order, and the link to the full story pinned last', async () => {
    await open('diagnose');
    const dialog = q('[role="dialog"]')!;
    expect(dialog.getAttribute('aria-labelledby')).toBeTruthy();
    expect(dialog.querySelector('h2')!.textContent).toBe('Diagnose');
    const box = dialog.querySelector('[data-guide-sheet="diagnose"]')!;
    const parts = [...box.children].map((c) => (c.hasAttribute('data-guide-scene-box') ? 'scene' : c.hasAttribute('data-guide-points') ? 'points' : '?'));
    expect(parts).toEqual(['scene', 'points']);
    const more = dialog.querySelector<HTMLAnchorElement>('[data-guide-more]')!;
    expect(more.textContent).toContain('Watch the full story');
    expect(more.getAttribute('href')).toBe('/how-it-works?part=1');
    // the link sits in the footer, after the scrolling content
    expect(more.closest('.overflow-y-auto')).toBeNull();
    expect(box.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('the points come from the registry: short lines, numbered when the order matters', async () => {
    await open('diagnose');
    const lines = qa('[data-guide-points] li').map((li) => li.textContent!.trim());
    expect(lines).toEqual(GUIDES.diagnose.points.map((k, i) => `${i + 1}${i18n.t(k)}`));
    expect(q('[data-guide-points]')!.tagName).toBe('OL');
  });

  it('a guide whose order does not matter uses a plain bullet list', async () => {
    await open('track');
    expect(q('[data-guide-points]')!.tagName).toBe('UL');
    expect(qa('[data-guide-points] li').map((li) => li.textContent!.trim())).toEqual(GUIDES.track.points.map((k) => i18n.t(k)));
  });

  it('every registered guide opens (the Photos step too), through the registry only', async () => {
    await open('photos');
    expect(q('[role="dialog"] h2')!.textContent).toBe('Photos');
    expect(qa('[data-guide-points] li')).toHaveLength(GUIDES.photos.points.length);
  });

  it('while the scene loads a skeleton of the same shape stands in its place', async () => {
    await mountGuide('track');
    await clickEl(guideButton('track'));
    // the box exists at once, even before the drawing has arrived
    expect(q('[data-guide-scene-box]')).not.toBeNull();
    expect(q('[data-guide-scene-box]')!.className).toContain('aspect-[16/11]');
    await until(() => sceneBox() !== null);
    expect(sceneBox()!.getAttribute('data-guide-scene')).toBe('5');
  });

  it('plays by itself with a 44 px pause control, and Pause stops it', async () => {
    await open('diagnose');
    await until(() => sceneBox() !== null);
    expect(sceneBox()!.getAttribute('data-state')).toBe('playing');
    const pp = q<HTMLButtonElement>('[data-guide-playpause]')!;
    expect(pp.getAttribute('aria-label')).toBe('Pause');
    expect(pp.className).toContain('size-11');
    await clickEl(pp);
    expect(sceneBox()!.getAttribute('data-state')).toBe('paused');
    expect(q('[data-guide-playpause]')!.getAttribute('aria-label')).toBe('Play');
    await clickEl(q('[data-guide-playpause]'));
    expect(sceneBox()!.getAttribute('data-state')).toBe('playing');
  });

  it('reduced motion: the scene waits as a still picture with a Play button, and plays only when asked', async () => {
    setReducedMotion(true);
    await open('diagnose');
    await until(() => sceneBox() !== null);
    expect(sceneBox()!.getAttribute('data-state')).toBe('still');
    expect(q('[data-guide-playpause]')!.getAttribute('aria-label')).toBe('Play');
    await clickEl(q('[data-guide-playpause]'));
    expect(sceneBox()!.getAttribute('data-state')).toBe('playing');
  });

  it('closing the sheet takes the scene away (nothing keeps playing behind it)', async () => {
    await open('diagnose');
    await until(() => sceneBox() !== null);
    await pressEscape();
    await until(() => q('[role="dialog"]') === null, 40);
    expect(q('[role="dialog"]')).toBeNull();
    expect(sceneBox()).toBeNull();
  });

  it('Escape closes it and the focus returns to the Guide button', async () => {
    await open('plan');
    await pressEscape();
    await until(() => q('[role="dialog"]') === null, 40);
    expect(document.activeElement).toBe(guideButton('plan'));
  });

  it('the link to the full story leaves the sheet and opens that part', async () => {
    await open('diagnose');
    await clickEl(q('[data-guide-more]'));
    await wait(40);
    expect(q('[data-testid="where"]')!.textContent).toBe('/how-it-works?part=1');
  });

  it('Arabic: right-to-left, the words are Arabic, and the arrow of the link turns round', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await open('diagnose');
    expect(q('[role="dialog"] h2')!.textContent).toBe('التشخيص');
    expect(qa('[data-guide-points] li').map((li) => li.textContent)).toEqual(GUIDES.diagnose.points.map((k, i) => `${i + 1}${i18n.t(k)}`));
    expect(q('[data-guide-more]')!.textContent).toContain('شاهد القصة كاملة');
    expect(q('[data-guide-more] svg')!.getAttribute('class')).toContain('rtl:rotate-180');
    expect(q('[data-guide-playpause]')!.className).toContain('end-1');
  });
});
