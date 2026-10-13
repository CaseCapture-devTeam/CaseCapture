import { act } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { $, $$, mount, setupDom, unmount } from '@/features/specialties/widgets/ui.testkit';
import { ClinicalStep } from './ClinicalStep';

// This file never preloads the forms: it checks what the dentist sees while they load on demand.
beforeAll(async () => {
  setupDom();
  await openUserDb('clinical-lazy-test');
});
afterAll(() => deleteUserDb('clinical-lazy-test'));
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useEditor.setState({ c: blankCase(getSpecialty('ortho')), photos: [], past: [], future: [], save: 'saved' });
});
afterEach(async () => {
  unmount();
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

describe('the Clinical step loads its forms on demand', () => {
  it('shows a loading state under each tool’s heading, then the form', async () => {
    mount(<ClinicalStep />);
    // the headings come from the registry at once; the forms are still on their way
    expect($$('h3').map((h) => h.textContent)).toEqual(['Tooth chart', 'Cephalometric analysis', 'Orthodontic analysis', 'Case complexity (based on the ABO Discrepancy Index)']);
    expect($$('[data-clinical-loading]').length).toBeGreaterThan(0);
    expect($('[data-clinical-loading]')!.getAttribute('role')).toBe('status');
    // …and then the forms arrive
    for (let i = 0; i < 800 && $('[data-clinical-loading]'); i++) await act(async () => new Promise((r) => setTimeout(r, 25)));
    expect($('[data-clinical-loading]')).toBeNull();
    expect($$('label').some((l) => /^SNA/.test(l.textContent ?? ''))).toBe(true);
  }, 30_000);
});
