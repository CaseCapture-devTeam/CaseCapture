import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeTrees } from '@casecapture/shared';
import i18n from '@/i18n';
import { $, $$, button, click, key, mount, setupDom, unmount } from '../ui.testkit';
import { BUILTIN_TREE } from './builtinTree';
import { OptionPicker } from './OptionPicker';
import { applyPlanItem, planItemsFor, type ToothPlanData } from './planModel';
import { act } from 'react';

const tree = mergeTrees(BUILTIN_TREE, {
  plan: [
    { id: 'sealant', retired: true },
    { id: 'extraction', children: [{ id: 'extraction.simple', retired: true }, { id: 'extraction.u_mini0001', label: { en: 'Mini', ar: 'صغير' }, short: { en: 'mini', ar: 'صغير' } }] },
    { id: 'u_plan0001', label: { en: 'Splint', ar: 'جبيرة' }, mark: { badge: 'SP' } },
  ],
});

/** The picker on one tooth, driven the way a chart drives it: a tap on an id sets or clears that id. */
function Harness({ held: start = [], onDepth, disabled, lang = 'en', nodes = tree.plan }: { held?: string[]; onDepth?: (n: number) => void; disabled?: boolean; lang?: 'en' | 'ar'; nodes?: typeof tree.plan }) {
  const [plan, setPlan] = useState<ToothPlanData>(() => ({ formatVersion: 1, teeth: start.length ? { '16': { plan: start } } : ({} as ToothPlanData['teeth']) }));
  const { main, more } = planItemsFor('endo', tree);
  return (
    <div data-held={(plan.teeth['16']?.plan ?? []).join(',')}>
      <OptionPicker
        nodes={nodes}
        labels={plan.labels}
        lang={lang}
        main={main}
        more={more}
        last="other"
        held={plan.teeth['16']?.plan ?? []}
        disabled={disabled}
        onToggle={(id) => setPlan((p) => applyPlanItem(p, ['16'], id, !p.teeth['16']?.plan.includes(id), tree))}
        swatch={(id) => <i data-swatch={id} />}
        moreLabel="More"
        fewerLabel="Fewer"
        dataAttr="data-plan-item"
        onDepthChange={onDepth}
      />
    </div>
  );
}
const held = () => $('[data-held]')!.getAttribute('data-held');
const opt = (id: string) => $<HTMLButtonElement>(`[data-option="${id}"]`);
const esc = () => act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));

beforeAll(() => setupDom());
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => unmount());

describe('option picker', () => {
  it('shows the specialty’s roots first, the rest behind "More", and "Other" last', () => {
    mount(<Harness />);
    expect($$('[data-option]').map((b) => b.dataset.option)).toEqual(['rct', 'retreatment', 'postCore', 'crown', 'onlay', 'restoration', 'extraction', 'rootResection', 'other']);
    expect(opt('whitening')).toBeNull();
    click(button('More'));
    expect(opt('whitening')).toBeTruthy();
    expect(button('Fewer')!.getAttribute('aria-expanded')).toBe('true');
    expect(opt('other')).toBeTruthy();
  });

  it('hides a retired root until the tooth holds it, and keeps "More" open for a root that sits there', () => {
    mount(<Harness />);
    click(button('More'));
    expect(opt('sealant')).toBeNull();
    expect(opt('u_plan0001')).toBeTruthy(); // the dentist’s own root, appended after the built-in ones
    unmount();
    mount(<Harness held={['sealant']} />);
    expect(opt('sealant')!.getAttribute('aria-pressed')).toBe('true'); // behind "More", which opened by itself
  });

  it('a root with sub-options opens them in the same place: Back, the breadcrumb, "Just <root>", then the options', () => {
    const depths: number[] = [];
    mount(<Harness onDepth={(n) => depths.push(n)} />);
    const chev = opt('extraction')!;
    expect(chev.querySelector('svg')).toBeTruthy(); // the chevron
    expect(chev.getAttribute('aria-describedby')).toBeTruthy();
    click(chev);
    expect(held()).toBe(''); // opening a level chooses nothing
    expect($('nav')!.textContent).toBe('Extraction');
    expect($('nav')!.getAttribute('aria-label')).toBe('Options for Extraction');
    expect($$('[data-option]').map((b) => b.dataset.option)).toEqual(['extraction', 'extraction.surgical', 'extraction.socket', 'extraction.rootTip', 'extraction.coronectomy', 'extraction.alveoloplasty', 'extraction.u_mini0001']); // retired "simple" hidden
    expect(button('Just Extraction')).toBeTruthy();
    expect(button('Back to the list')).toBeTruthy();
    expect(document.activeElement).toBe(button('Back to the list'));
    expect(depths).toEqual([1]);
    click(button('Back to the list'));
    expect($('nav')).toBeNull();
    expect(depths).toEqual([1, 0]);
    expect(document.activeElement).toBe(opt('extraction')); // focus returns to the chip that opened the level
  });

  it('a tap on a sub-option ticks it and the picker STAYS on the level, the chip keeps its place and the root names everything ticked', () => {
    mount(<Harness />);
    click(opt('extraction'));
    const socket = opt('extraction.socket')!;
    click(socket);
    expect(held()).toBe('extraction.socket');
    expect($('nav')).toBeTruthy();
    expect(opt('extraction.socket')).toBe(socket); // not rebuilt: the keyboard focus stays on it
    expect(socket.getAttribute('aria-pressed')).toBe('true');
    click(opt('extraction.rootTip')); // a second kind, without re-opening the branch
    expect(held()).toBe('extraction.socket,extraction.rootTip');
    click(socket); // and a tap again unticks only that one
    expect(held()).toBe('extraction.rootTip');
    click(button('Back to the list'));
    expect(opt('extraction')!.getAttribute('aria-pressed')).toBe('true');
    click(opt('extraction'));
    click(opt('extraction.socket'));
    click(button('Back to the list'));
    expect(opt('extraction')!.textContent).toContain('with socket preservation, root tip'); // every ticked kind, joined
    expect(opt('extraction')!.querySelector('.line-clamp-2')).toBeTruthy(); // clipped to two lines
  });

  it('"Just <root>" ticks the root itself and clears every kind below it; ticking a kind clears the bare root', () => {
    mount(<Harness held={['extraction.surgical']} />);
    click(opt('extraction'));
    expect(opt('extraction.surgical')!.getAttribute('aria-pressed')).toBe('true'); // it holds a branch, so the branch chip opens its own level
    click(button('Just Extraction'));
    expect(held()).toBe('extraction');
    expect($('nav')).toBeTruthy(); // still on the level
    expect(button('Just Extraction')!.getAttribute('aria-pressed')).toBe('true');
    click(opt('extraction.rootTip'));
    expect(held()).toBe('extraction.rootTip');
    expect(button('Just Extraction')!.getAttribute('aria-pressed')).toBe('false');
    click(button('Just Extraction'));
    click(button('Just Extraction'));
    expect(held()).toBe('');
  });

  it('opens a third level, shows the whole path as the breadcrumb, and goes back one level at a time', () => {
    mount(<Harness />);
    click(opt('extraction'));
    click(opt('extraction.surgical'));
    expect($$('nav li').map((li) => li.textContent)).toEqual(['Extraction', 'Surgical']);
    expect(button('Just Surgical')).toBeTruthy();
    expect($$('[data-option]').map((b) => b.dataset.option)).toEqual(['extraction.surgical', 'extraction.surgical.cyst', 'extraction.surgical.bone', 'extraction.surgical.sectioning']);
    click(button('Back to the list'));
    expect($$('nav li').map((li) => li.textContent)).toEqual(['Extraction']);
    click(opt('extraction.surgical'));
    click(opt('extraction.surgical.cyst'));
    expect(held()).toBe('extraction.surgical.cyst');
    expect($$('nav li').map((li) => li.textContent)).toEqual(['Extraction', 'Surgical']); // still on the third level
    click(button('Back to the list'));
    click(button('Back to the list'));
    expect($('nav')).toBeNull();
    expect(opt('extraction')!.textContent).toContain('surgical · with cyst removal');
  });

  it('Escape and Backspace go back one level; Escape from the roots is left to the chart', () => {
    const outer = vi.fn();
    document.addEventListener('keydown', outer); // stands for the chart (or a dialog around it): it must not see an Escape that went back a level
    mount(<Harness />);
    click(opt('extraction'));
    click(opt('extraction.surgical'));
    esc();
    expect($$('nav li').map((li) => li.textContent)).toEqual(['Extraction']);
    key($('[data-level-first]'), 'Backspace');
    expect($('nav')).toBeNull();
    expect(outer.mock.calls.filter((c) => (c[0] as KeyboardEvent).key === 'Escape')).toHaveLength(0);
    esc(); // at the roots nothing is held back
    expect(outer.mock.calls.filter((c) => (c[0] as KeyboardEvent).key === 'Escape')).toHaveLength(1);
    document.removeEventListener('keydown', outer);
  });

  it('does not take Backspace from a text field', () => {
    mount(
      <>
        <Harness />
        <input data-note />
      </>,
    );
    click(opt('extraction'));
    key($('[data-note]'), 'Backspace');
    expect($('nav')).toBeTruthy();
  });

  it('names an option the tree no longer has, so the dentist can still remove it', () => {
    mount(<Harness held={['extraction.u_gone0001']} nodes={BUILTIN_TREE.plan} />);
    const orphan = opt('extraction.u_gone0001')!;
    expect(orphan.getAttribute('aria-pressed')).toBe('true');
    expect(orphan.getAttribute('aria-label')).toBe('Extraction · u_gone0001 (no longer offered)');
    click(orphan);
    expect(held()).toBe('');
  });

  it('applies nothing while disabled', () => {
    mount(<Harness disabled />);
    expect($$<HTMLButtonElement>('[data-option]').every((b) => b.disabled)).toBe(true);
    click(opt('rct'));
    expect(held()).toBe('');
  });

  it('speaks Arabic: the chevrons mirror and the words are Arabic', async () => {
    await i18n.changeLanguage('ar');
    mount(<Harness lang="ar" />);
    expect(opt('extraction')!.querySelector('svg')!.getAttribute('class')).toContain('rtl:rotate-180');
    click(opt('extraction'));
    expect(button('رجوع إلى القائمة')).toBeTruthy();
    expect(button('خلع فقط')).toBeTruthy();
    expect($('nav')!.textContent).toBe('خلع');
  });
});
