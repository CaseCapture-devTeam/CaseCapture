import { describe, expect, it } from 'vitest';
import type { CaseRecord } from '@/domain/types';
import { getSpecialty } from '@/app/stores';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { NO_PREVIEW_PHOTO, bestPreviewPhoto, cardOf, choiceToKeep, initialPreviewPick, parsePreviewPhoto, previewLangOf, previewWords, usablePreviewPhoto, usablePreviewPhotos } from './model';

/** What is decided on the device before anything is drawn or sent: which photos may be offered, which saved choice still holds, and the words. */
const ortho = getSpecialty('ortho');
const cats = photoCategoriesFor(ortho);
const idOf = (kind: string) => cats.find((c) => c.kind === kind)!.id;
const photo = (id: string, category: string, order = 0) => ({ id, category, order });

describe('which photos may be offered for the card', () => {
  it('any photo of the case, in the case\'s order (a face, a profile and an X-ray too); only "Don\'t use" is left out', () => {
    const photos = [photo('face', idOf('face'), 0), photo('b', idOf('intra'), 2), photo('profile', idOf('profile'), 1), photo('a', idOf('intra'), 1), photo('opg', idOf('opg'), 3), photo('unused', 'unused', 4)];
    expect(usablePreviewPhotos(ortho, photos).map((p) => p.id)).toEqual(['face', 'profile', 'a', 'b', 'opg']);
    expect(usablePreviewPhotos(ortho, [photo('face', idOf('face'))]).map((p) => p.id)).toEqual(['face']);
  });

  it('every specialty of the app offers a photo of every one of its categories', () => {
    for (const id of ['ortho', 'endo', 'perio', 'prostho', 'implant', 'pedo', 'cosmetic']) {
      const sp = getSpecialty(id);
      const all = photoCategoriesFor(sp).map((c, i) => photo(`p-${c.id}`, c.id, i));
      expect(usablePreviewPhotos(sp, all).map((p) => p.category), id).toEqual(all.filter((p) => p.category !== 'unused').map((p) => p.category));
    }
  });
});

describe('a saved choice', () => {
  const photos = [photo('mouth', idOf('intra')), photo('face', idOf('face'), 1)];

  it('holds only while it names a usable photo of the case, with the patient\'s agreement on record', () => {
    expect(usablePreviewPhoto({ previewPhoto: { id: 'mouth', at: 5 } }, ortho, photos)?.id).toBe('mouth');
    expect(usablePreviewPhoto({}, ortho, photos)).toBeNull(); // no agreement on record
    expect(usablePreviewPhoto({ previewPhoto: { id: 'face', at: 5 } }, ortho, photos)?.id).toBe('face'); // a face may be chosen now
    expect(usablePreviewPhoto({ previewPhoto: { id: 'gone', at: 5 } }, ortho, photos)).toBeNull(); // deleted since
    expect(usablePreviewPhoto({ previewPhoto: { id: 'mouth', at: 5 } }, ortho, [photo('mouth', 'unused')])).toBeNull(); // set to "Don't use" since
  });

  it('a damaged record is not a choice', () => {
    expect(parsePreviewPhoto({ id: 'x', at: 5 })).toEqual({ id: 'x', at: 5 });
    for (const bad of [null, undefined, 'x', 5, {}, { id: '', at: 5 }, { id: 'x' }, { id: 'x', at: 0 }, { id: 'x', at: -1 }, { id: 'x', at: NaN }, { id: 7, at: 5 }, { id: 'x'.repeat(65), at: 5 }]) expect(parsePreviewPhoto(bad), JSON.stringify(bad)).toBeNull();
  });
});

describe('the words', () => {
  const { c } = fixtureCase('ortho', { photoCount: 1 });
  const named: CaseRecord = { ...c, casetype: 'Non-extraction case', doctor: 'Yousef Samy Abbas', patient: { ...c.patient, name: 'Mona Hassan Ali', phone: '+201012345678', age: '12' } };

  it('a shared case link is in English whatever the case\'s language; a patient page follows the case', () => {
    const arabic = { ...named, output: { ...named.output, lang: 'ar' as const } };
    expect(previewLangOf('share', arabic)).toBe('en');
    expect(previewLangOf('patient', arabic)).toBe('ar');
    expect(previewLangOf('patient', named)).toBe('en');
  });

  it('is the specialty, the case type and the dentist\'s name, with no patient name by default', () => {
    const w = previewWords(named, ortho, { kind: 'share', showName: false, settingsDoctor: '' });
    expect(w.title).toBe('Orthodontics · Non-extraction case');
    expect(w.description).toBe('Dr. Yousef Samy Abbas shared a case with you on CaseCapture.');
    expect(JSON.stringify(w)).not.toMatch(/Mona|Hassan|Ali|1012345678|\b12\b/);
  });

  it('the first name only, and only when the switch is on', () => {
    const w = previewWords(named, ortho, { kind: 'share', showName: true, settingsDoctor: '' });
    expect(w.title).toBe('Mona · Non-extraction case · Orthodontics');
    expect(JSON.stringify(w)).not.toMatch(/Hassan|Ali|1012345678|\b12\b/);
    expect(w.message).not.toContain('Mona');
    const page = previewWords(named, ortho, { kind: 'patient', showName: true, settingsDoctor: '' });
    expect(page.ribbon).toBe('Mona · Your treatment journey');
  });

  it('the case\'s own doctor wins over the one in Settings; Settings fills in when the case has none', () => {
    expect(previewWords({ ...named, doctor: '' }, ortho, { kind: 'share', showName: false, settingsDoctor: 'Sara' }).by).toBe('Dr. Sara');
    expect(previewWords(named, ortho, { kind: 'share', showName: false, settingsDoctor: 'Sara' }).by).toBe('Dr. Yousef Samy Abbas');
    expect(previewWords({ ...named, doctor: '' }, ortho, { kind: 'share', showName: false, settingsDoctor: '' }).by).toBe('');
  });

  it('an Arabic patient page is written in Arabic, right to left', () => {
    const w = previewWords({ ...named, doctor: 'يوسف سامي عباس', output: { ...named.output, lang: 'ar' } }, ortho, { kind: 'patient', showName: false, settingsDoctor: '' });
    expect(w.title).toBe('رحلة علاجك · د. يوسف سامي عباس');
    expect(w.message).toBe('أهلاً، هذه رحلة علاجك مع د. يوسف:');
  });
});

describe('the ready-made card a specialty falls back to', () => {
  it('is the specialty\'s own, or the general one for a specialty the dentist made up', () => {
    expect(cardOf({ id: 'ortho' })).toBe('ortho');
    expect(cardOf({ id: 'my-own-template' })).toBe('general');
  });
});

describe('the card picks the most fitting photo by itself (owner 2026-11-27)', () => {
  const ph = (id: string, category: string, order: number, more: Record<string, unknown> = {}) => ({ id, category, order, cover: false, ...more });

  it('a teeth photo first: the cover one, then a final-result one, then the first; never a scan or a "Don\'t use" photo', () => {
    const photos = [ph('face', 'extraoral', 0), ph('opg', 'opg', 1), ph('i1', 'intraoral', 2), ph('scan', 'scan', 3), ph('i2', 'intraoral', 4, { phase: 'f' }), ph('no', 'unused', 5)];
    expect(bestPreviewPhoto(ortho, photos)!.id).toBe('i2');
    expect(bestPreviewPhoto(ortho, [...photos, ph('i3', 'intraoral', 6, { cover: true })])!.id).toBe('i3');
    expect(bestPreviewPhoto(ortho, photos.filter((p) => p.id !== 'i2'))!.id).toBe('i1');
  });

  it('no teeth photo: a face; a photo still waiting in "Not sorted yet" comes after a sorted one; nothing usable: none', () => {
    expect(bestPreviewPhoto(ortho, [ph('opg', 'opg', 0), ph('face', 'extraoral', 1)])!.id).toBe('face');
    expect(bestPreviewPhoto(ortho, [ph('i1', 'intraoral', 0, { unsure: true }), ph('i2', 'intraoral', 1)])!.id).toBe('i2');
    expect(bestPreviewPhoto(ortho, [ph('no', 'unused', 0)])).toBeNull();
  });

  it('the dialog starts with the case\'s own choice, or nothing after "no photo", or the best photo', () => {
    const photos = [ph('i1', 'intraoral', 0), ph('face', 'extraoral', 1)];
    expect(initialPreviewPick({ previewPhoto: { id: 'face', at: 1 } }, ortho, photos)).toBe('face');
    expect(initialPreviewPick({ previewPhoto: { id: NO_PREVIEW_PHOTO, at: 1 } }, ortho, photos)).toBeNull();
    expect(initialPreviewPick({}, ortho, photos)).toBe('i1');
    // a saved photo that is gone: the best one instead
    expect(initialPreviewPick({ previewPhoto: { id: 'deleted', at: 1 } }, ortho, photos)).toBe('i1');
  });

  it('"no photo" is kept only when there were photos to choose from; it never names a photo on the card', () => {
    expect(choiceToKeep('i1', 5, 2)).toEqual({ id: 'i1', at: 5 });
    expect(choiceToKeep(null, null, 2)!.id).toBe(NO_PREVIEW_PHOTO);
    expect(choiceToKeep(null, null, 0)).toBeNull();
    expect(usablePreviewPhoto({ previewPhoto: { id: NO_PREVIEW_PHOTO, at: 1 } }, ortho, [ph('i1', 'intraoral', 0)])).toBeNull();
  });
});
