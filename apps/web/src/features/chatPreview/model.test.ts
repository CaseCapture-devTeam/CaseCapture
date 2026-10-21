import { describe, expect, it } from 'vitest';
import type { CaseRecord } from '@/domain/types';
import { getSpecialty } from '@/app/stores';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { cardOf, parsePreviewPhoto, previewLangOf, previewWords, teethPhotos, usablePreviewPhoto } from './model';

/** What is decided on the device before anything is drawn or sent: which photos may be offered, which saved choice still holds, and the words. */
const ortho = getSpecialty('ortho');
const cats = photoCategoriesFor(ortho);
const idOf = (kind: string) => cats.find((c) => c.kind === kind)!.id;
const photo = (id: string, category: string, order = 0) => ({ id, category, order });

describe('which photos may be offered for the card', () => {
  it('only intra-oral photos, in the case\'s order; never a face, a profile, an X-ray or anything else', () => {
    const photos = [photo('face', idOf('face'), 0), photo('b', idOf('intra'), 2), photo('profile', idOf('profile'), 1), photo('a', idOf('intra'), 1), photo('opg', idOf('opg'), 3), photo('unused', 'unused', 4)];
    expect(teethPhotos(ortho, photos).map((p) => p.id)).toEqual(['a', 'b']);
    expect(teethPhotos(ortho, [photo('face', idOf('face'))])).toEqual([]);
  });

  it('every specialty of the app offers photos from intra-oral categories only', () => {
    for (const id of ['ortho', 'endo', 'perio', 'prostho', 'implant', 'pedo', 'cosmetic']) {
      const sp = getSpecialty(id);
      const intra = new Set(photoCategoriesFor(sp).filter((c) => c.kind === 'intra').map((c) => c.id));
      const all = photoCategoriesFor(sp).map((c, i) => photo(`p-${c.id}`, c.id, i));
      for (const p of teethPhotos(sp, all)) expect(intra.has(p.category), `${id}/${p.category}`).toBe(true);
    }
  });
});

describe('a saved choice', () => {
  const photos = [photo('mouth', idOf('intra')), photo('face', idOf('face'), 1)];

  it('holds only while it names an intra-oral photo of the case, with the patient\'s agreement on record', () => {
    expect(usablePreviewPhoto({ previewPhoto: { id: 'mouth', at: 5 } }, ortho, photos)?.id).toBe('mouth');
    expect(usablePreviewPhoto({}, ortho, photos)).toBeNull(); // no agreement on record
    expect(usablePreviewPhoto({ previewPhoto: { id: 'face', at: 5 } }, ortho, photos)).toBeNull(); // a face is never used, even if it was somehow chosen
    expect(usablePreviewPhoto({ previewPhoto: { id: 'gone', at: 5 } }, ortho, photos)).toBeNull(); // deleted since
    expect(usablePreviewPhoto({ previewPhoto: { id: 'mouth', at: 5 } }, ortho, [photo('mouth', idOf('face'))])).toBeNull(); // moved out of the intra-oral group since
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
