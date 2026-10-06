import { patientPageEndsAt, type PatientPageDto } from '@casecapture/shared';
import { getSpecialty, useEditor } from '@/app/stores';
import { beginBusy } from '@/app/busy';
import type { CasePatientPage, CaseRecord, PhotoRecord } from '@/domain/types';
import { getCase, listPhotos, saveCase } from '@/features/cases/repo';
import { ensureFullPhotos } from '@/features/drive/fullPhotos';
import { ShareKeyError, encryptHtml, generateKey, hasWebCrypto, importKey } from '@/features/share/crypto';
import { trackFeature } from '@/features/sync/caseEvents';
import { PatientPageError, createPatientPage, stopPatientPage, updatePatientPage } from './api';
import { buildPatientPage, contentFor, wordingFor, type PageChoices } from './build';
import { cleanSay, hashOfContent } from './content';
import { pageBrand } from './settings';

export { patientPageUrl } from './model';

/** What came of making or updating a page. */
export interface PageResult {
  page: CasePatientPage;
  /** The server's view of it right after the upload (when it works until, its size). */
  dto: PatientPageDto;
  /** The old page was gone (stopped or expired), so a NEW page with a new link was made: the dentist must send the new link. */
  linkChanged: boolean;
  /** Pictures left out to keep the page small enough (0 normally). */
  droppedPhotos: number;
  hasFacePhotos: boolean;
}

export interface CreateOrUpdateOptions extends PageChoices {
  /** All photos of the case, with their pictures (see `loadPagePhotos`). */
  photos: readonly PhotoRecord[];
}

/** The page's words as they will be stored: only non-empty edits, tidy. */
function cleanSayMap(say: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(say)) {
    const text = cleanSay(v);
    if (text) out[k] = text;
  }
  return out;
}

/**
 * Put the page on the case (or take it off with `undefined`) and keep it NOW: the key inside it is the only copy there is, so it is saved at once
 * rather than a moment later, and it does not count as a change the dentist could undo (an undo must never lose a live link).
 * With the case open in the editor the editor's copy is changed (so the open screen shows it); otherwise the saved case is.
 */
export async function commitPatientPage(caseId: string, page: CasePatientPage | undefined): Promise<void> {
  const editor = useEditor.getState();
  if (editor.c?.id === caseId) {
    const { past, future } = editor;
    editor.update((d) => {
      if (page) d.patientPage = page;
      else delete d.patientPage;
    });
    useEditor.setState({ past, future });
    await useEditor.getState().flush();
    return;
  }
  const row = await getCase(caseId);
  if (!row) return;
  if (page) row.patientPage = page;
  else delete row.patientPage;
  await saveCase(row);
}

/**
 * Build, encrypt (on this device) and upload the page, then keep the result on the case.
 * - No page yet: a new key and a new page.
 * - A page exists: the same key (a fresh iv every time makes that safe) and the same id, so the patient's link stays the same.
 * - The server says the old page is gone (stopped from another device, or past its 90 days): a NEW page with a new key is made and `linkChanged` is true.
 */
export async function createOrUpdate(c: CaseRecord, opts: CreateOrUpdateOptions): Promise<PageResult> {
  if (!hasWebCrypto()) throw new Error('web_crypto_missing');
  const sp = getSpecialty(c.specialty);
  const existing = c.patientPage;
  // Building, encrypting and uploading, and keeping the key: a reload in the middle would lose the key of a page that exists.
  const endBusy = beginBusy('patientPage');
  try {
    const say = cleanSayMap(opts.say);
    const built = await buildPatientPage(c, sp, { ...opts, say });

    const upload = async (key: CryptoKey) => encryptHtml(built.html, key);
    let id: string;
    let keyB64: string;
    let dto: PatientPageDto;
    let linkChanged = false;
    let reused: CryptoKey | null = null;
    if (existing) {
      try {
        reused = await importKey(existing.key);
      } catch (e) {
        if (!(e instanceof ShareKeyError)) throw e;
      }
    }
    const fresh = async () => {
      const { key, keyB64: k } = await generateKey();
      const dto2 = await createPatientPage(await upload(key));
      return { id: dto2.id, keyB64: k, dto: dto2 };
    };
    if (existing && reused) {
      try {
        dto = await updatePatientPage(existing.id, await upload(reused));
        id = existing.id;
        keyB64 = existing.key;
      } catch (e) {
        if (!(e instanceof PatientPageError && e.reason === 'gone')) throw e;
        ({ id, keyB64, dto } = await fresh());
        linkChanged = true;
      }
    } else {
      ({ id, keyB64, dto } = await fresh());
      linkChanged = !!existing;
    }

    const now = Date.now();
    const page: CasePatientPage = {
      id,
      key: keyB64,
      lang: opts.lang,
      photoIds: [...opts.photoIds],
      showName: opts.showName,
      say,
      createdAt: existing && !linkChanged ? existing.createdAt : now,
      updatedAt: now,
      hash: built.hash,
    };
    await commitPatientPage(c.id, page);
    void trackFeature(existing && !linkChanged ? 'patient_page_update' : 'patient_page_create', c.specialty);
    return { page, dto, linkChanged, droppedPhotos: built.droppedPhotos, hasFacePhotos: built.hasFacePhotos };
  } finally {
    endBusy();
  }
}

/** Stop the page for good and take it off the case. Throws when the server cannot be reached (the page then stays, nothing is lost). */
export async function stop(c: CaseRecord): Promise<void> {
  const page = c.patientPage;
  if (!page) return;
  await stopPatientPage(page.id);
  await commitPatientPage(c.id, undefined);
  void trackFeature('patient_page_stop', c.specialty);
}

/**
 * Switch the page of a case off when the case is deleted for good (best effort, never blocks a deletion). Does not touch the case: it is going away.
 * The key is not needed to stop a page, only its id.
 */
export async function stopQuietly(page: Pick<CasePatientPage, 'id'> | undefined): Promise<void> {
  if (!page) return;
  try {
    await stopPatientPage(page.id);
  } catch {
    /* offline or signed out: the page dies by itself within 90 days */
  }
}

/** The page works until this moment (ms) unless the dentist updates it before. */
export const pageEndsAt = (page: Pick<CasePatientPage, 'updatedAt'>): number => patientPageEndsAt(page.updatedAt);

/** The page still works as far as this device can tell (it is not past its 90 days). The server has the last word. */
export const isLive = (page: Pick<CasePatientPage, 'updatedAt'> | undefined, now = Date.now()): boolean => !!page && pageEndsAt(page) > now;

/** The pictures of the case ready for a build: the full pictures of the chosen photos are made sure to be on this device first. */
export async function loadPagePhotos(caseId: string, photoIds: readonly string[], onProgress?: (done: number, total: number) => void): Promise<PhotoRecord[]> {
  await ensureFullPhotos(caseId, { photoIds: [...photoIds], onProgress });
  return listPhotos(caseId);
}

/**
 * Has anything the patient would read changed since the page was last sent? Works out the words again (cheap: no picture is read) and compares the
 * fingerprint. False when there is no page, or when the plain-words file could not be loaded (then nothing can be said).
 */
export async function needsUpdate(c: CaseRecord, photos: readonly Pick<PhotoRecord, 'id' | 'category' | 'cover' | 'order'>[]): Promise<boolean> {
  const page = c.patientPage;
  if (!page) return false;
  try {
    const wording = await wordingFor(c.specialty);
    return hashOfContent(contentFor(c, getSpecialty(c.specialty), wording, page, photos, pageBrand())) !== page.hash;
  } catch {
    return false;
  }
}

/** "Update the page" with the settings it already has (the prompt after a step is done, and the Update button when nothing was edited). */
export async function updateFromSaved(c: CaseRecord): Promise<PageResult> {
  const page = c.patientPage;
  if (!page) throw new Error('no_patient_page');
  const photos = await loadPagePhotos(c.id, page.photoIds);
  return createOrUpdate(c, { lang: page.lang, photoIds: page.photoIds, showName: page.showName, say: page.say, photos });
}
