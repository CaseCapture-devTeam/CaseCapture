import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '../repo';
import { markKey, setStepFor } from '../journey';
import { carryRenameOnDraft } from './pointPhotoActions';

/** A problem the dentist typed and then renamed keeps the steps that are for it. */
describe('renaming a problem', () => {
  it('the steps that were for it are for it under its new words', () => {
    const d = blankCase(getSpecialty('ortho'));
    d.problem = { '0': [{ text: 'Crowded upper arch', hl: false }] };
    d.journey = setStepFor(undefined, 'p:0', 'IPR', ['c:upper crowding', 'c:increased overjet']);
    carryRenameOnDraft(d, 'Upper crowding', 'Crowded upper arch');
    expect(d.journey!.for![markKey('p:0', 'IPR')]).toEqual(['c:crowded upper arch', 'c:increased overjet']);
  });

  it('nothing moves while the old words are still said by another chip', () => {
    const d = blankCase(getSpecialty('ortho'));
    d.problem = { '0': [{ text: 'Upper crowding', hl: false }] };
    d.findings = [{ text: 'Upper crowding', flag: false }];
    d.journey = setStepFor(undefined, 'p:0', 'IPR', ['c:upper crowding']);
    carryRenameOnDraft(d, 'Upper crowding', 'Crowded upper arch');
    expect(d.journey!.for![markKey('p:0', 'IPR')]).toEqual(['c:upper crowding']);
  });
});
