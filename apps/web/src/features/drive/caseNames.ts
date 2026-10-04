import i18n from '@/i18n';
import { getSpecialty } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { caseFolderBase, photoFileNames, photoNamesRecord, type PhotoNameSource } from './names';
import type { CaseDisplay } from './provider';

/**
 * What the Drive layer is told about a case so it can name things: the patient's folder, the specialty folder (named in the app's
 * language at the moment it is first made) and the pictures. Only names, never patient data beyond the name the dentist typed.
 */
export function caseDisplayOf(
  c: Pick<CaseRecord, 'id' | 'specialty' | 'patient'> & { updatedAt?: number },
  photos: readonly PhotoNameSource[],
  lang: string = i18n.language ?? 'en',
): CaseDisplay {
  const sp = getSpecialty(c.specialty);
  const cats = new Map(sp.photoCats.map((x) => [x.id, x.label]));
  const arabic = lang.toLowerCase().startsWith('ar');
  return {
    folderName: caseFolderBase(c),
    specialtyId: c.specialty,
    specialtyName: (arabic && sp.nameAr ? sp.nameAr : sp.name) || c.specialty,
    photoNames: photoNamesRecord(photoFileNames(photos, cats)),
    // A specialty this device does not know yet (a custom one not restored) falls back to "General": that must not name a folder for good.
    ...(sp.id !== c.specialty ? { provisional: true } : {}),
    ...(typeof c.updatedAt === 'number' ? { updatedAt: c.updatedAt } : {}),
  };
}
