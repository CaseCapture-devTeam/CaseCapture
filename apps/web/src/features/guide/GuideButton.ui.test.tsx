import { describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { kvGet, kvSet } from '@/storage/db';
import { GUIDES_SEEN_KEY } from './seen';
import { guideButton, mountGuide, setOsReducedMotion, setReducedMotion, setupGuideTests, until, wait } from './guide.testkit';

setupGuideTests('guide-button-test');

describe('the Guide button', () => {
  it('the pill says "Guide", is named after its screen, is a 44 px dialog opener and keeps the accent tint', async () => {
    await mountGuide('diagnose', 'pill');
    const b = guideButton('diagnose')!;
    expect(b.getAttribute('aria-label')).toBe('Guide: Diagnose');
    expect(b.getAttribute('aria-haspopup')).toBe('dialog');
    expect(b.getAttribute('data-variant')).toBe('pill');
    expect(b.textContent).toContain('Guide');
    expect(b.className).toContain('h-11');
    expect(b.className).toContain('bg-accent-soft');
    expect(b.className).toContain('text-accent-text');
    // narrower than 360 px it collapses to the round icon (the word hides, the box becomes 44 x 44)
    expect(b.className).toContain('max-[359px]:w-11');
    expect(b.querySelector('span')!.className).toContain('max-[359px]:hidden');
    expect(b.querySelector('svg')).not.toBeNull();
  });

  it('the icon variant is a 44 px round tinted button with no word', async () => {
    await mountGuide('plan', 'icon');
    const b = guideButton('plan')!;
    expect(b.getAttribute('aria-label')).toBe('Guide: Plan');
    expect(b.getAttribute('data-variant')).toBe('icon');
    expect(b.className).toContain('h-11');
    expect(b.className).toContain('w-11');
    expect(b.className).toContain('rounded-full');
    expect(b.className).toContain('bg-accent-soft');
    expect(b.textContent).toBe('');
  });

  it('the pill is the default look', async () => {
    await mountGuide('track');
    expect(guideButton('track')!.getAttribute('data-variant')).toBe('pill');
  });

  it('Arabic: the word and the name follow the language', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await mountGuide('diagnose', 'pill');
    const b = guideButton('diagnose')!;
    expect(b.textContent).toContain('الدليل');
    expect(b.getAttribute('aria-label')).toBe('الدليل: ' + i18n.t('cycle.diagnose'));
  });

  it('the first visit to a screen draws attention once, and it is remembered for the account', async () => {
    await mountGuide('diagnose');
    await until(() => guideButton('diagnose')!.getAttribute('data-attention') === 'true');
    const b = guideButton('diagnose')!;
    expect(b.getAttribute('data-attention')).toBe('true');
    expect(b.className).toContain('guide-ring');
    // remembered in the note that the preferences sync carries to every device
    await wait(100);
    expect(await kvGet(GUIDES_SEEN_KEY, [])).toEqual(['diagnose']);
  });

  it('a second visit (and a guide already pointed out on another device) shows no ring', async () => {
    await kvSet(GUIDES_SEEN_KEY, ['plan']);
    await mountGuide('plan');
    await wait(120);
    const b = guideButton('plan')!;
    expect(b.getAttribute('data-attention')).toBeNull();
    expect(b.className).not.toContain('guide-ring');
  });

  it('each guide is pointed out on its own: seeing one does not use up the others', async () => {
    await kvSet(GUIDES_SEEN_KEY, ['diagnose']);
    await mountGuide('track');
    await until(() => guideButton('track')!.getAttribute('data-attention') === 'true');
    expect(guideButton('track')!.getAttribute('data-attention')).toBe('true');
    await wait(100);
    expect(await kvGet(GUIDES_SEEN_KEY, [])).toEqual(['diagnose', 'track']);
  });

  it('pressing the button ends the ring, and the height never changes', async () => {
    await mountGuide('diagnose');
    await until(() => guideButton('diagnose')!.getAttribute('data-attention') === 'true');
    const heightClasses = (el: Element) => el.className.split(/\s+/).filter((c) => /^(h|min-h|max-h|py|p|border)-/.test(c)).join(' ');
    const ringing = heightClasses(guideButton('diagnose')!);
    // the ring is the only class that comes and goes, and it is a shadow outside the box
    expect(ringing).toContain('h-11');
    // pressing the button ends the ring at once
    guideButton('diagnose')!.click();
    await wait(30);
    expect(guideButton('diagnose')!.getAttribute('data-attention')).toBeNull();
    expect(heightClasses(guideButton('diagnose')!)).toBe(ringing);
  });

  it('Motion Off: no ring at all (the tint stays), but the guide still counts as pointed out', async () => {
    setReducedMotion(true);
    await mountGuide('diagnose');
    await wait(150);
    const b = guideButton('diagnose')!;
    expect(b.getAttribute('data-attention')).toBeNull();
    expect(b.className).not.toContain('guide-ring');
    expect(b.className).toContain('bg-accent-soft');
    expect(await kvGet(GUIDES_SEEN_KEY, [])).toEqual(['diagnose']);
  });

  it('a phone that asks for less motion (Auto = gentle) still shows the ring', async () => {
    setOsReducedMotion(true);
    await mountGuide('diagnose');
    await wait(150);
    expect(guideButton('diagnose')!.getAttribute('data-attention')).not.toBeNull();
    expect(guideButton('diagnose')!.className).toContain('guide-ring');
  });

  it('the stylesheet pulses the ring three times (1.6 times slower when gentle) and switches it off only for Motion Off', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const css = readFileSync(join(__dirname, '../../styles/index.css'), 'utf8');
    expect(css).toMatch(/\.guide-ring\s*\{\s*animation:\s*guide-ring\s+calc\(1\.5s \* var\(--mk, 1\)\)\s+ease-out\s+3;?\s*\}/);
    expect(css).toMatch(/html\[data-motion='off'\] \.guide-ring\s*\{\s*animation:\s*none;?\s*\}/);
    // only the shadow moves
    const frames = css.slice(css.indexOf('@keyframes guide-ring'), css.indexOf('.guide-ring {'));
    expect(frames).toContain('box-shadow');
    expect(frames).not.toMatch(/width|height|margin|padding|top:|left:/);
  });
});
