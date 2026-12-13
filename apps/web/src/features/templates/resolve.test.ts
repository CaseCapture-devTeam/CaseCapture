import { describe, expect, it } from 'vitest';
import { defaultContentDoc, KNOWN_WIDGET_IDS, type ContentDoc } from '@casecapture/shared';
import { BUILT_IN_SPECIALTIES, type Specialty } from '@/features/specialties/catalog';
import { listSpecialties, resolveSpecialty, standardSpecialty } from '@/features/content/merge';
import type { CustomTemplate } from '@/storage/db';
import { fromDraft, initialNextSlots, normalizeDraft, toDraft } from './convert';
import { sectionsOf } from './types';

const published = (edit: (d: ContentDoc) => void = () => undefined): ContentDoc => {
  const d = defaultContentDoc();
  edit(d);
  return { ...d, version: 4 };
};

/** A template the way the editor saves it: the dentist's own findings on top of the standard. */
function templateOf(id: string, findings: string[]): CustomTemplate {
  const std = BUILT_IN_SPECIALTIES[id]!;
  const { draft, next } = normalizeDraft({ ...toDraft(std), findings }, initialNextSlots(std));
  return { ...fromDraft(draft, std), id, baseId: id, updatedAt: 5, baseVersion: 0, baseSnapshot: sectionsOf(std), nextSlot: next };
}

describe('which version of a specialty is used', () => {
  it('the dentist\'s template wins over the owner\'s published content, which wins over the built-in one', () => {
    const doc = published((d) => (d.specialties.items.ortho!.findings = ['Owner finding']));
    const mine = templateOf('ortho', ['My finding']);

    expect(resolveSpecialty('ortho', null, [mine]).findings).toEqual(['My finding']); // template over built-in
    expect(resolveSpecialty('ortho', doc, [mine]).findings).toEqual(['My finding']); // template over published
    expect(resolveSpecialty('ortho', doc, []).findings).toEqual(['Owner finding']); // published over built-in
    expect(resolveSpecialty('ortho', null, []).findings).toEqual(BUILT_IN_SPECIALTIES.ortho!.findings); // built-in
    expect(resolveSpecialty('gone', doc, [mine]).id).toBe('general'); // never fails
  });

  it('after a reset (no template row) the published, then the built-in, content is back', () => {
    const doc = published((d) => (d.specialties.items.ortho!.findings = ['Owner finding']));
    const custom: Specialty[] = [templateOf('ortho', ['My finding'])];
    expect(resolveSpecialty('ortho', doc, custom).findings).toEqual(['My finding']);
    custom.length = 0; // reset to standard
    expect(resolveSpecialty('ortho', doc, custom).findings).toEqual(['Owner finding']);
    expect(resolveSpecialty('ortho', null, custom)).toBe(BUILT_IN_SPECIALTIES.ortho);
  });

  it('what a dentist cannot edit keeps following the standard: names, titles, widgets (a template from "My specialty templates" only)', () => {
    const doc = published((d) => {
      d.specialties.items.ortho!.name = { en: 'Orthodontics Plus', ar: 'تقويم بلس' };
      d.specialties.items.ortho!.titles.problem = 'Diagnosis';
      d.specialties.items.ortho!.widgets = ['teeth'];
      d.seenWidgets = [...KNOWN_WIDGET_IDS]; // published after the newest tools: a shortened list is the owner's choice
    });
    const sp = resolveSpecialty('ortho', doc, [templateOf('ortho', ['Mine'])]);
    expect(sp).toMatchObject({ name: 'Orthodontics Plus', nameAr: 'تقويم بلس', widgets: ['teeth'], findings: ['Mine'] });
    expect(sp.titles.problem).toBe('Diagnosis');
    // the same object while nothing changed (screens memoise on it)
    const mine = templateOf('ortho', ['Mine']);
    expect(resolveSpecialty('ortho', doc, [mine])).toBe(resolveSpecialty('ortho', doc, [mine]));
  });

  it('a customised specialty appears once, in its own place in the new-case picker; a switched-off one is not offered', () => {
    const doc = published((d) => (d.specialties.items.endo!.enabled = false));
    const list = listSpecialties(doc, [templateOf('ortho', ['Mine']), templateOf('endo', ['Mine too'])]);
    const ids = list.map((s) => s.id);
    expect(ids.filter((i) => i === 'ortho')).toHaveLength(1);
    expect(ids[0]).toBe('ortho');
    expect(list[0]!.findings).toEqual(['Mine']);
    expect(ids).not.toContain('endo'); // the owner switched it off for new cases
    // …but a case that already uses it still opens with the dentist's version
    expect(resolveSpecialty('endo', doc, [templateOf('endo', ['Mine too'])]).findings).toEqual(['Mine too']);
  });

  it('standardSpecialty never returns the dentist\'s copy', () => {
    expect(standardSpecialty('ortho', null)).toBe(BUILT_IN_SPECIALTIES.ortho);
    expect(standardSpecialty('nope', null)).toBeUndefined();
  });
});
