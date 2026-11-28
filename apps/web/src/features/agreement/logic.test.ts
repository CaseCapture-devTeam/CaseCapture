import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { photoCategoriesFor } from '@/features/specialties/catalog';
import type { PhotoRecord } from '@/domain/types';
import { consentCurrent, consentSignature, isFacePhoto, needsCaseAgreement } from './logic';

const sp = getSpecialty('ortho');
const caseOf = () => blankCase(sp, {});
const cats = photoCategoriesFor(sp);
const faceCat = cats.find((c) => c.kind === 'face')!.id;
const profileCat = cats.find((c) => c.kind === 'profile')!.id;
const mouthCat = cats.find((c) => c.kind !== 'face' && c.kind !== 'profile')!.id;
const photo = (id: string, category: string) => ({ id, category }) as PhotoRecord;

describe('case agreement signature', () => {
  it('changes when a face photo is added, but not when only a mouth photo is added', () => {
    const c = caseOf();
    const before = consentSignature(c, [photo('f1', faceCat)]);
    expect(consentSignature(c, [photo('f1', faceCat), photo('f2', profileCat)])).not.toBe(before);
    expect(consentSignature(c, [photo('f1', faceCat), photo('m1', mouthCat)])).toBe(before);
  });

  it('changes when the patient name changes', () => {
    const c = caseOf();
    expect(consentSignature({ ...c, patient: { ...c.patient, name: 'Sara' } }, [])).not.toBe(consentSignature(c, []));
  });

  it('does not put the patient name into the stored signature', () => {
    const c = { ...caseOf(), patient: { ...caseOf().patient, name: 'Sara Hassan' } };
    expect(consentSignature(c, [])).not.toContain('Sara');
  });
});

describe('when a case agreement is needed', () => {
  it('is never needed for a case with no face photo and no personal details to publish', () => {
    expect(needsCaseAgreement(caseOf(), [photo('m1', mouthCat)], false)).toBe(false);
  });

  it('is needed when a face photo is in the case', () => {
    expect(needsCaseAgreement(caseOf(), [photo('f1', faceCat)], false)).toBe(true);
  });

  it('is needed for a portfolio case even without a face photo', () => {
    expect(needsCaseAgreement(caseOf(), [], true)).toBe(true);
  });

  it('never needs one for the sample case', () => {
    const sample = { ...caseOf(), sample: { v: 1 as const, at: 1, story: 'ortho' } };
    expect(needsCaseAgreement(sample, [photo('f1', faceCat)], false)).toBe(false);
    expect(consentCurrent(sample, [photo('f1', faceCat)])).toBe(true);
  });
});

describe('current agreement', () => {
  it('is missing until the matching confirmation is stored', () => {
    const c = caseOf();
    const photos = [photo('f1', faceCat)];
    expect(consentCurrent(c, photos)).toBe(false);
    const sig = consentSignature(c, photos);
    expect(consentCurrent({ ...c, patientConsent: { at: 1, sig } }, photos)).toBe(true);
    expect(consentCurrent({ ...c, patientConsent: { at: 1, sig } }, [photo('f2', faceCat)])).toBe(false);
  });

  it('recognises a face or profile photo for the chat-card gate', () => {
    expect(isFacePhoto(sp, photo('f1', faceCat))).toBe(true);
    expect(isFacePhoto(sp, photo('p1', profileCat))).toBe(true);
    expect(isFacePhoto(sp, photo('m1', mouthCat))).toBe(false);
  });
});
