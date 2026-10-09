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
const row = (over: Partial<CoverageRow>): CoverageRow => ({ id: 'teeth|wear', text: 'Wear: full mouth', teeth: MOUTH, status: 'none', plannedTeeth: [], unplannedTeeth: MOUTH, treatments: [], steps: 0, ...over });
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
    show(<ProblemRows rows={[row({ status: 'planned', plannedTeeth: MOUTH, unplannedTeeth: [], treatments: ['Crown'], steps: 2 })]} words={words()} onPlan={vi.fn()} onOpenTeeth={vi.fn()} />);
    expect(host!.querySelector('[data-plan-it]')).toBeNull();
    expect(host!.querySelector('button[data-problem-teeth]')).not.toBeNull();
  });
});
