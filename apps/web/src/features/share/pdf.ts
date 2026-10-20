import { SHARE_PDF_MAX_BYTES } from '@casecapture/shared';
import { publicOrigin } from '@/app/publicAddress';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { madeWith } from '@/features/export/madeWith';
import { photoCategoriesFor, type Specialty } from '@/features/specialties/catalog';
import type { ShareBuildOptions, ShareScope } from './build';
import { encryptBytes, importKey } from './crypto';

/**
 * THE VIEWER'S PDF. When "Allow download" is on, the dentist's DEVICE builds the case's PDF with the export engine, locks it with the SAME key as the page and uploads it as the link's second file; the viewer's
 * browser fetches it and opens it with the key from the address. It follows the page's two choices: the patient's name, age, date of birth and file number are left off when the page leaves them off, and a page that
 * shares only the highlights gets a PDF of the cover, the problem list, the plan and the steps (never every slide).
 */

/** The slides a "highlights" PDF leaves out (everything but the cover, the problem list, the plan and the steps). */
const HIGHLIGHT_HIDDEN = ['notes', 'findingPhotos', 'justify', 'journey', 'team', 'record:during', 'journeyPhotos', 'photos:steps', 'record:final', 'references'];

/** The case as the PDF is made from: without the patient's identifiers when the page hides them, with only the highlight slides for a "highlights" page. */
export function caseForSharePdf(c: CaseRecord, sp: Specialty, o: { hidePatient: boolean; scope: ShareScope }): CaseRecord {
  const patient = o.hidePatient ? { ...c.patient, name: '', age: '', dob: '', fileNo: '', phone: undefined } : c.patient;
  const hidden =
    o.scope === 'highlights'
      ? [...new Set([...c.slides.hidden, ...HIGHLIGHT_HIDDEN, ...photoCategoriesFor(sp).map((k) => `photos:${k.id}`), ...sp.widgets.map((w) => `widget:${w}`)])]
      : c.slides.hidden;
  return { ...c, patient, slides: { ...c.slides, hidden } };
}

/**
 * The locked PDF of a case (the bytes to upload), or `'too_large'` when it is over the PDF limit. `photos` must be complete (full photos), like for the page. Throws when the PDF cannot be made (the caller says
 * the download could not be switched on; the link itself is not affected).
 */
export async function buildLockedSharePdf(
  c: CaseRecord,
  sp: Specialty,
  photos: PhotoRecord[],
  o: { hidePatient: boolean; scope: ShareScope; keyB64: string; lang: 'en' | 'ar'; extras: Pick<ShareBuildOptions, 'brand' | 'watermark' | 'journey'> },
): Promise<Uint8Array | 'too_large'> {
  const { generateFiles } = await import('@/features/export/generate');
  const out = await generateFiles(caseForSharePdf(c, sp, o), sp, photos, {
    formats: ['pdf'],
    brand: o.extras.brand,
    watermark: o.extras.watermark ?? null,
    journey: o.extras.journey,
    madeWith: madeWith(o.lang, publicOrigin(), 'share'),
    // the shared PDF never carries the team's roster of a case (it is not the dentist's own file)
    team: null,
  });
  const file = out.files.find((f) => f.format === 'pdf');
  if (!file) throw new Error('share_pdf_failed');
  const bytes = new Uint8Array(await file.data.arrayBuffer());
  const locked = await encryptBytes(bytes, await importKey(o.keyB64));
  return locked.byteLength > SHARE_PDF_MAX_BYTES ? 'too_large' : locked;
}
