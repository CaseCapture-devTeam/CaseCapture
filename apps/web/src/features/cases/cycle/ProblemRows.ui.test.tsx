import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import type { CoverageRow } from './coverage';
import { ProblemRows } from './ProblemRows';
import { problemWords } from './problemWords';

let root: Root | null = null;
let host: HTMLElement | null = null;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

const MOUTH = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28', '48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'];
const row = (over: Partial<CoverageRow>): CoverageRow => ({ id: 'teeth|wear', key: 'i:teeth|wear', kind: 'problem', text: 'Wear: full mouth', teeth: MOUTH, status: 'none', plannedTeeth: [], unplannedTeeth: MOUTH, treatments: [], answering: [], offers: [], steps: 0, ...over });
const words = () => problemWords({ t: i18n.t.bind(i18n), lang: 'en', system: 'FDI', dentition: 'permanent' });
const show = (el: React.ReactElement) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(el));
};
const clean = (s: string | null | undefined) => (s ?? '').replace(/[⁦⁩]/g, '');

describe('ProblemRows', () => {
  it('is read-only without callbacks: no button anywhere, the badge is text with the whole list for assistive technology', () => {
    show(<ProblemRows rows={[row({}), row({ id: 'teeth|caries', text: 'Caries: 16, 26, 36, 46, 11, 21, 31', teeth: ['16', '26', '36', '46', '11', '21', '31'], unplannedTeeth: ['16', '26', '36', '46', '11', '21', '31'] })]} words={words()} />);
    expect(host!.querySelectorAll('button')).toHaveLength(0);
    const badges = [...host!.querySelectorAll('[data-problem-teeth]')];
    expect(badges.map((b) => b.tagName)).toEqual(['SPAN', 'SPAN']);
    expect(clean(badges[0]!.textContent)).toBe('Full mouth');
    // seven teeth that are no group: the first three on screen, all of them for a reader
    expect(badges[1]!.querySelector('[aria-hidden]')!.textContent).toContain('16, 26, 36 …');
    expect(clean(badges[1]!.querySelector('.sr-only')!.textContent)).toBe('16, 26, 36, 46, 11, 21, 31');
  });

  it('with callbacks the badge and "Choose a treatment" are buttons that hand the row over, and say whether the keyboard pressed them', () => {
    const onPlan = vi.fn();
    const onOpenTeeth = vi.fn();
    const r = row({ id: 'teeth|missing', text: 'Missing: 36', teeth: ['36'], unplannedTeeth: ['36'] });
    show(<ProblemRows rows={[r]} words={words()} onPlan={onPlan} onOpenTeeth={onOpenTeeth} />);
    const plan = host!.querySelector<HTMLButtonElement>('[data-plan-it]')!;
    const badge = host!.querySelector<HTMLButtonElement>('button[data-problem-teeth]')!;
    expect(badge.getAttribute('aria-label')).toBe('Plan tooth 36');
    act(() => badge.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
    expect(onOpenTeeth).toHaveBeenCalledWith(r, false);
    act(() => plan.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))); // Enter or Space on the button
    expect(onPlan).toHaveBeenCalledWith(r, true);
  });

  it('a planned row has the badge button but no "Choose a treatment"', () => {
    show(<ProblemRows rows={[row({ status: 'planned', plannedTeeth: MOUTH, unplannedTeeth: [], treatments: ['Crown'], answering: ['crown'], steps: 2 })]} words={words()} onPlan={vi.fn()} onOpenTeeth={vi.fn()} />);
    expect(host!.querySelector('[data-plan-it]')).toBeNull();
    expect(host!.querySelector('button[data-problem-teeth]')).not.toBeNull();
  });

  it('a row with a choice waiting for the lead says so with a clock; the warning is about the other teeth only, and "Choose a treatment" stays only for them', () => {
    const onPlan = vi.fn();
    const r = row({ id: 'teeth|caries', text: 'Caries: 16, 26', teeth: ['16', '26'], unplannedTeeth: ['16', '26'] });
    show(<ProblemRows rows={[r]} words={words()} onPlan={onPlan} onOpenTeeth={vi.fn()} waitingOf={() => ({ text: 'Dr Sara chose Crown for 16 · waiting for the lead', remaining: ['26'] })} />);
    const waiting = host!.querySelector('[data-plan-waiting]')!;
    expect(waiting.textContent).toBe('Dr Sara chose Crown for 16 · waiting for the lead');
    expect(waiting.querySelector('svg')).not.toBeNull();
    expect(clean(host!.querySelector('[data-not-planned]')!.textContent)).toBe('Tooth 26 is not planned yet');
    expect(host!.querySelector('[data-plan-it]')).not.toBeNull();
  });

  it('a row whose open teeth all have a choice waiting has no warning and no second "Choose a treatment", but keeps its tooth button', () => {
    const r = row({ id: 'teeth|missing', text: 'Missing: 36', teeth: ['36'], unplannedTeeth: ['36'] });
    show(<ProblemRows rows={[r]} words={words()} onPlan={vi.fn()} onOpenTeeth={vi.fn()} waitingOf={() => ({ text: 'Dr Sara chose Implant · waiting for the lead', remaining: [] })} />);
    expect(host!.querySelector('[data-plan-waiting]')).not.toBeNull();
    expect(host!.querySelector('[data-not-planned]')).toBeNull();
    expect(host!.querySelector('[data-plan-it]')).toBeNull();
    expect(host!.querySelector('button[data-problem-teeth]')).not.toBeNull();
    expect(host!.querySelector('li')!.getAttribute('data-status')).toBe('none'); // the numbers still say it is not planned
  });

  it('a row nothing waits on reads as it always did', () => {
    const r = row({ id: 'teeth|missing', text: 'Missing: 36', teeth: ['36'], unplannedTeeth: ['36'] });
    show(<ProblemRows rows={[r]} words={words()} onPlan={vi.fn()} waitingOf={() => undefined} />);
    expect(host!.querySelector('[data-plan-waiting]')).toBeNull();
    expect(clean(host!.querySelector('[data-not-planned]')!.textContent)).toBe('Not planned yet');
    expect(host!.querySelector('[data-plan-it]')).not.toBeNull();
  });
});

describe('"Scaling also treats this"', () => {
  const offers = [{ id: 'scaling', label: 'Scaling' }];
  const stain = () => row({ id: 'teeth|discoloured.stain', text: 'Surface stain: 11, 21', teeth: ['11', '21'], unplannedTeeth: ['11', '21'], offers });

  it('is a button of an open row, only when the page can act on it, and hands the row and the treatment over', () => {
    const onAlso = vi.fn();
    const r = stain();
    show(<ProblemRows rows={[r]} words={words()} onPlan={vi.fn()} onAlso={onAlso} />);
    const b = host!.querySelector<HTMLButtonElement>('[data-also-treats="scaling"]')!;
    expect(b.textContent).toBe('Scaling also treats this');
    expect(b.getAttribute('aria-label')).toBe('Count Scaling as the treatment of this problem too');
    expect(b.className).toContain('min-h-11');
    act(() => b.click());
    expect(onAlso).toHaveBeenCalledWith(r, 'scaling');
  });

  it('is not there without the callback (the team page), nor in a planned row', () => {
    show(<ProblemRows rows={[stain()]} words={words()} onPlan={vi.fn()} />);
    expect(host!.querySelector('[data-also-treats]')).toBeNull();
    act(() => root?.unmount());
    host!.remove();
    show(<ProblemRows rows={[{ ...stain(), status: 'planned', plannedTeeth: ['11', '21'], unplannedTeeth: [], treatments: ['Whitening'], answering: ['whitening'] }]} words={words()} onPlan={vi.fn()} onAlso={vi.fn()} />);
    expect(host!.querySelector('[data-also-treats]')).toBeNull();
  });

  it('says it in Arabic', async () => {
    await i18n.changeLanguage('ar');
    show(<ProblemRows rows={[stain()]} words={words()} onAlso={vi.fn()} />);
    expect(host!.querySelector('[data-also-treats]')!.textContent).toBe('«Scaling» يعالج هذه أيضاً');
  });
});

describe('"not planned yet" for a few teeth', () => {
  const said = (teeth: string[], lang: 'en' | 'ar' = 'en') => {
    const w = problemWords({ t: i18n.t.bind(i18n), lang, system: 'FDI', dentition: 'permanent' });
    return clean(w.unplanned(row({ status: 'partly', teeth: ['16', '26', '36', '46', '14', '24'], unplannedTeeth: teeth })).text);
  };

  it('one tooth is "Tooth 12 is not planned yet", two or more are "Teeth 12, 22 are not planned yet"', () => {
    expect(said(['12'])).toBe('Tooth 12 is not planned yet');
    expect(said(['12', '22'])).toBe('Teeth 12, 22 are not planned yet');
    expect(said(['12', '22', '32'])).toBe('Teeth 12, 22, 32 are not planned yet');
  });

  it('says one, two and several teeth in Arabic with the right singular, dual and plural', async () => {
    await i18n.changeLanguage('ar');
    expect(said(['12'], 'ar')).toBe('السن 12 لم يُخطَّط بعد');
    expect(said(['12', '22'], 'ar')).toBe('السنّان 12, 22 لم يُخطَّطا بعد');
    expect(said(['12', '22', '32'], 'ar')).toBe('الأسنان 12, 22, 32 لم تُخطَّط بعد');
    expect(said(['12', '22', '32', '42', '13', '23'], 'ar')).toBe('الأسنان 12, 22, 32, 42, 13, 23 لم تُخطَّط بعد');
  });
});
