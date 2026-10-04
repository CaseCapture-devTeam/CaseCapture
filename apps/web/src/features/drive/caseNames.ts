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
    // One fallback rule for the backup and the tidy-up: a specialty this device does not know goes to the "Other" folder, never a stand-in named after a guess.
    specialtyId: sp.id !== c.specialty ? 'unsorted' : c.specialty,
    specialtyName: sp.id !== c.specialty ? i18n.t('drive.names.other') : (arabic && sp.nameAr ? sp.nameAr : sp.name) || c.specialty,
    photoNames: photoNamesRecord(photoFileNames(photos, cats)),
    photoFacts: photoFactsOf(photos),
    // A specialty this device does not know yet (a custom one not restored) is filed under "Other" for now: a guess must not name a folder for good.
    ...(sp.id !== c.specialty ? { provisional: true } : {}),
    ...(typeof c.updatedAt === 'number' ? { updatedAt: c.updatedAt } : {}),
  };
}

/** What the device holds of each picture whose real image it has (sizes and stamp), to tell the real copy in Drive from an older one. */
function photoFactsOf(photos: readonly PhotoNameSource[]): Record<string, { full: number; thumb: number; stamp: number }> | undefined {
  const out: Record<string, { full: number; thumb: number; stamp: number }> = {};
  for (const p of photos) {
    const q = p as PhotoNameSource & { blob?: { size: number }; thumb?: { size: number }; pending?: boolean; thumbPlaceholder?: boolean; updatedAt?: number };
    if (!q.blob || !q.thumb || q.pending || q.thumbPlaceholder) continue;
    out[p.id] = { full: q.blob.size, thumb: q.thumb.size, stamp: q.updatedAt ?? q.createdAt ?? 0 };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
