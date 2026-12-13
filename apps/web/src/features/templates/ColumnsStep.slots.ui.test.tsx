import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useEditor, useSpecialties } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { ColumnsStep } from '@/features/cases/editor/ColumnsStep';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { useContent } from '@/features/content/store';
import { closeUserDb, deleteUserDb, openUserDb, type CustomTemplate } from '@/storage/db';
import { fromDraft, initialNextSlots, normalizeDraft, toDraft } from './convert';

vi.mock('@/features/sync/caseEvents', () => ({ trackFeature: vi.fn(async () => undefined), trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackStatusChanged: vi.fn() }));

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});
beforeEach(async () => {
  userId = `tpl-columns-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  useContent.setState({ doc: null, ready: true });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  useEditor.setState({ c: null });
  useSpecialties.setState({ custom: [] });
  closeUserDb();
  await deleteUserDb(userId);
});

const ortho = BUILT_IN_SPECIALTIES.ortho!;
function template(): CustomTemplate {
  // "Skeletal" (slot 1) removed, "Soft tissue" (slot 3) moved first
  const { draft, next } = normalizeDraft(toDraft(ortho), initialNextSlots(ortho));
  const d = { ...draft, problem: [draft.problem[3]!, draft.problem[0]!, draft.problem[2]!] };
  return { ...fromDraft(d, ortho), id: 'ortho', baseId: 'ortho', updatedAt: 1, baseVersion: 0, nextSlot: next };
}

describe('the case editor with a customised problem list', () => {
  it('shows each column\'s own text, hides (keeps) the removed column\'s text, and saves new text under the right slot', async () => {
    const c = blankCase(ortho);
    c.problem = { '0': [{ text: 'Mouth breather', hl: false }], '1': [{ text: 'Class II skeletal', hl: false }], '2': [{ text: 'Spacing', hl: false }], '3': [{ text: 'Gummy smile', hl: false }] };
    useSpecialties.setState({ custom: [template()] });
    useEditor.setState({ c, loading: false, missing: false, past: [], future: [], photos: [] });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(<ColumnsStep kind="problem" />));

    const heads = [...host.querySelectorAll('h3')].map((h) => h.textContent);
    expect(heads).toEqual(['Soft tissue', 'Pathology', 'Dental']);
    expect(host.textContent).toContain('Gummy smile');
    expect(host.textContent).toContain('Mouth breather');
    expect(host.textContent).toContain('Spacing');
    expect(host.textContent).not.toContain('Class II skeletal'); // not shown…

    // typing in the first card ("Soft tissue", slot 3) writes slot "3" and never touches the hidden slot "1"
    const inputs = host.querySelectorAll<HTMLInputElement>('input');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      set.call(inputs[0]!, 'Lip trap');
      inputs[0]!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      inputs[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    const after = useEditor.getState().c!;
    expect(after.problem['3']!.map((t) => t.text)).toEqual(['Gummy smile', 'Lip trap']);
    expect(after.problem['1']).toEqual([{ text: 'Class II skeletal', hl: false }]); // …but kept
    expect(Object.keys(after.problem).sort()).toEqual(['0', '1', '2', '3']);
  });
});
