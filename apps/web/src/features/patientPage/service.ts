import type { PatientPageDto } from '@casecapture/shared';
import { getSpecialty, useEditor } from '@/app/stores';
import { beginBusy } from '@/app/busy';
import type { CasePatientPage, CasePatientPageCharge, CaseRecord, PhotoRecord } from '@/domain/types';
import { getCase, listPhotos, saveCase } from '@/features/cases/repo';
import { ensureFullPhotos } from '@/features/drive/fullPhotos';
import { ShareKeyError, encryptHtml, generateKey, hasWebCrypto, importKey } from '@/features/share/crypto';
import { trackFeature } from '@/features/sync/caseEvents';
import { ensurePageCharged, type ChargeAttempt } from '@/features/sync/onlineCharge';
import { PatientPageError, createPatientPage, stopPatientPage, updatePatientPage } from './api';
import { buildPatientPage, contentFor, loadPageWording, savedChoices, type PageChoices } from './build';
import { cleanSay, hashOfContent, withoutRetiredSay, type PageSay } from './content';
import { pageBrand } from './settings';
import { assertAllReadable } from '@/features/photos/health/guard';
import type { CreditMember } from '@/features/team/credit';

export { isLive, pageEndsAt, patientPageUrl } from './model';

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

/**
 * The page could not be paid for, so nothing was made (and nothing is lost: the key of a page that was never made does not exist yet). `why`:
 * 'offline' (the first page of a case needs the internet for a moment), 'no_allowance' (nothing covers it: show the recharge choice), 'error' (any other refusal).
 */
export class PatientPageChargeError extends Error {
  readonly why: 'offline' | 'no_allowance' | 'error';
  readonly reason?: 'trial_exhausted' | 'limit_reached';
  constructor(attempt: Exclude<ChargeAttempt, { ok: true }>) {
    super(`patient_page_charge_${attempt.why}`);
    this.name = 'PatientPageChargeError';
    this.why = attempt.why;
    if (attempt.why === 'no_allowance') this.reason = attempt.reason;
  }
}

export interface CreateOrUpdateOptions extends PageChoices {
  /** All photos of the case, with their pictures (see `loadPagePhotos`). */
  photos: readonly PhotoRecord[];
  /** Told when the work moves on, so the dialog can say what is happening. */
  onStep?: (step: 'building' | 'encrypting' | 'uploading') => void;
}

/** The words of ONE language as they will be stored: only non-empty edits, tidy, and none for a line that has left the page for good (the old plan rows). */
function cleanSayMap(say: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(withoutRetiredSay(say))) {
    const text = cleanSay(v);
    if (text) out[k] = text;
  }
  return out;
}

/** The dentist's words of both languages, tidied for storing. */
const cleanSayBoth = (say: PageSay): { en: Record<string, string>; ar: Record<string, string> } => ({ en: cleanSayMap(say.en), ar: cleanSayMap(say.ar) });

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
 * Keep "this case's page has been charged" on the case and save it NOW (like the page itself: it is the memory that stops a second charge). It is not an undoable change.
 */
export async function commitPatientPageCharge(caseId: string, charge: CasePatientPageCharge): Promise<void> {
  const editor = useEditor.getState();
  if (editor.c?.id === caseId) {
    const { past, future } = editor;
    editor.update((d) => {
      d.patientPageCharge = charge;
    });
    useEditor.setState({ past, future });
    await useEditor.getState().flush();
    return;
  }
  const row = await getCase(caseId);
  if (!row) return;
  row.patientPageCharge = charge;
  await saveCase(row);
}

/**
 * The FIRST page of a case costs one case (or one of the dentist's free first pages), once per case: ask the server, keep the answer on the case, and
 * return the proof handle (the case's anonymous id) the upload needs. A case that already paid asks nothing. Needs the internet only when it has to ask.
 */
async function payForPage(c: CaseRecord, opts: { force?: boolean } = {}): Promise<string> {
  const live = useEditor.getState().c;
  const attempt = await ensurePageCharged(live?.id === c.id ? live : c, opts);
  if (!attempt.ok) throw new PatientPageChargeError(attempt);
  if (attempt.charge) {
    await commitPatientPageCharge(c.id, { chargedAt: attempt.charge.chargedAt });
    // Counted once: a repeat of a charge the server already had (another device, a retry) is not a new use.
    if (!attempt.charge.alreadyCharged) void trackFeature(attempt.charge.source === 'free_page' ? 'patient_page_free' : 'patient_page_charged', c.specialty);
  }
  return attempt.syncId;
}

/** The people of the shared case from this device's own roster (no network); null when the case is not shared or the device has no roster. Never throws. */
async function loadRoster(c: CaseRecord): Promise<CreditMember[] | null> {
  if (!c.team) return null;
  try {
    return await (await import('@/features/team/creditRoster')).leadRoster(c);
  } catch {
    return null;
  }
}

/**
 * Build, encrypt (on this device) and upload the page, then keep the result on the case.
 * - No page yet: a new key and a new page.
 * - A page exists: the same key (a fresh iv every time makes that safe) and the same id, so the patient's link stays the same.
 * - The server says the old page is gone (stopped from another device, or past its 90 days): a NEW page with a new key is made and `linkChanged` is true.
 * Only a NEW page can cost something, and only the first one of a case (see `payForPage`): updating, and a new page for a case that already paid, are free.
 * Throws `PatientPageChargeError` when the first page of a case could not be paid for (nothing was uploaded, nothing was changed).
 */
export async function createOrUpdate(c: CaseRecord, opts: CreateOrUpdateOptions): Promise<PageResult> {
  if (!hasWebCrypto()) throw new Error('web_crypto_missing');
  const sp = getSpecialty(c.specialty);
  const existing = c.patientPage;
  // Building, encrypting and uploading, and keeping the key: a reload in the middle would lose the key of a page that exists.
  const endBusy = beginBusy('patientPage');
  try {
    // Before anything is built, charged or uploaded: a device that cannot open its pictures builds nothing.
    if (opts.photos) await assertAllReadable(opts.photos);
    const say = cleanSayBoth(opts.say);
    opts.onStep?.('building');
    // The people of the shared case come from the roster this device keeps (a local read; none = the page simply has no team section).
    const roster = opts.showTeam && opts.roster === undefined ? await loadRoster(c) : opts.roster;
    const built = await buildPatientPage(c, sp, { ...opts, say, roster });

    const upload = async (key: CryptoKey) => {
      opts.onStep?.('encrypting');
      const bytes = await encryptHtml(built.html, key);
      opts.onStep?.('uploading');
      return bytes;
    };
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
      // Paid for BEFORE anything is encrypted or uploaded (the page is already built, so nothing local can fail after the charge).
      const proof = await payForPage(c);
      const { key, keyB64: k } = await generateKey();
      const bytes = await upload(key);
      let dto2: PatientPageDto;
      try {
        dto2 = await createPatientPage(bytes, proof);
      } catch (e) {
        // The server has no charge for this case although this device thought there was one (an account restored, a charge that never reached it): ask again, once.
        if (!(e instanceof PatientPageError && e.reason === 'unpaid')) throw e;
        dto2 = await createPatientPage(bytes, await payForPage(c, { force: true }));
      }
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
      // `lang` and `say` are only there for an OLDER app version that reads this case from Drive and knows one language per page: this app reads `sayBy`.
      lang: 'en',
      photoIds: [...opts.photoIds],
      showName: opts.showName,
      say: { ...say.en },
      sayBy: { en: say.en, ar: say.ar },
      ...(opts.teeth === false ? { teeth: false as const } : {}),
      ...(opts.showSpecialists ? { specialists: true as const } : {}),
      ...(opts.showTeam ? { team: true as const } : {}),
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
  // A page made before pages cost a case never registered its charge: remember that, so a new page for the same case can swap a grandfathered token for it.
  if (!c.patientPageCharge) await commitPatientPageCharge(c.id, { legacy: true });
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
    const wording = await loadPageWording(c);
    const roster = page.team === true ? await loadRoster(c) : null;
    return hashOfContent(contentFor(c, getSpecialty(c.specialty), wording, { ...savedChoices(page), roster }, photos, pageBrand())) !== page.hash;
  } catch {
    return false;
  }
}

/** "Update the page" with the settings it already has (the prompt after a step is done, and the Update button when nothing was edited). */
export async function updateFromSaved(c: CaseRecord): Promise<PageResult> {
  const page = c.patientPage;
  if (!page) throw new Error('no_patient_page');
  const photos = await loadPagePhotos(c.id, page.photoIds);
  return createOrUpdate(c, { ...savedChoices(page), photos });
}
