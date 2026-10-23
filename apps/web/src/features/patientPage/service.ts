import type { PatientPageDto } from '@casecapture/shared';
import { getSpecialty, useEditor } from '@/app/stores';
import { beginBusy } from '@/app/busy';
import type { CasePatientPage, CasePatientPageCharge, CaseRecord, PhotoRecord } from '@/domain/types';
import { getCase, listPhotos, saveCase } from '@/features/cases/repo';
import { ensureFullPhotos } from '@/features/drive/fullPhotos';
import { ShareKeyError, encryptHtml, generateKey, hasWebCrypto, importKey } from '@/features/share/crypto';
import { trackFeature } from '@/features/sync/caseEvents';
import { ensurePageCharged, type ChargeAttempt } from '@/features/sync/onlineCharge';
import { ensureSyncId } from '@/features/sync/syncId';
import { boxOf, openBoxText } from '@/features/team/accountBox';
import { PatientPageError, createPatientPage, listPatientPages, pageForCase, stopPatientPage, updatePatientPage } from './api';
import { buildPatientPage, contentFor, loadPageWording, savedChoices, type PageChoices } from './build';
import { cleanSay, hashOfContent, withoutRetiredSay, type PageSay } from './content';
import { isKey, isLive } from './model';
import { retentionOption } from './retention/context';
import { engineNow, usePatientEngine } from './retention/engine';
import { pageBrand } from './settings';
import { assertAllReadable } from '@/features/photos/health/guard';
import type { CreditMember } from '@/features/team/credit';
import { withPageLock } from '@/features/pages/pageLock';
import { sendPreview } from '@/features/chatPreview/sync';

export { isLive, pageEndsAt, parsePatientLink, patientPageUrl } from './model';

/** What came of making or updating a page. */
export interface PageResult {
  page: CasePatientPage;
  /** The server's view of it right after the upload (when it works until, its size). */
  dto: PatientPageDto;
  /**
   * A NEW link was made: the dentist asked for one ("Change the link"), or the old page was not this dentist's at all (so it could not be brought back). The dentist must send the new link.
   * A page that was only switched off, or went past its 90 days, comes back under the SAME link and this stays false.
   */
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
  /** "Use a link I already sent": this page (its id and key, from `parsePatientLink`) becomes the case's page; the case's other pages are stopped. */
  adopt?: { id: string; key: string };
  /** "Change the link": a brand-new page and key replace the case's page, which stops working for good. */
  newLink?: boolean;
  /**
   * The page keeps itself up to date (features/pages/autoUpdate): only the case's EXISTING page may be sent again, under its own link. When that is not possible (the page is not this
   * dentist's any more, or the case has none) nothing is made, charged or changed and `PatientPageError('gone')` is thrown, so a link a patient holds can never change behind the dentist's back.
   */
  onlyUpdate?: boolean;
  /** The "keep this page up to date by itself" choice to store; left out = what the case's page has now. */
  auto?: boolean;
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
    }, undefined, { auto: true });
    useEditor.setState({ past, future });
    await useEditor.getState().flush();
    return;
  }
  const row = await getCase(caseId);
  if (!row) return;
  if (page) row.patientPage = page;
  else delete row.patientPage;
  await saveCase(row, { auto: true });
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
    }, undefined, { auto: true });
    useEditor.setState({ past, future });
    await useEditor.getState().flush();
    return;
  }
  const row = await getCase(caseId);
  if (!row) return;
  row.patientPageCharge = charge;
  await saveCase(row, { auto: true });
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

/** A page of this dentist: its id, its key as text and the imported key. */
interface PageTarget {
  id: string;
  key: string;
  crypto: CryptoKey;
}

/**
 * Build, encrypt (on this device) and upload the page, then keep the result on the case. ONE PATIENT = ONE LINK:
 * - The server remembers which page a case has (and a locked copy of its key, which only a device holding the account lock can open). A page made on another device is FOUND and updated,
 *   never doubled; when its key cannot be opened here nothing is changed and `PatientPageError('elsewhere')` is thrown.
 * - A page that was switched off, or went past its 90 days, comes back under the SAME id and key (the update does it).
 * - `opts.adopt` makes a pasted link the case's page; `opts.newLink` replaces the link on purpose (`linkChanged` is true then, and also when the old page was not this dentist's at all).
 * Only a NEW page can cost something, and only the first one of a case (see `payForPage`): updating, and a new page for a case that already paid, are free.
 * Throws `PatientPageChargeError` when the first page of a case could not be paid for (nothing was uploaded, nothing was changed).
 */
/**
 * Two DIFFERENT pages for one case (made before the app kept one link per case: a second device made its own): which one does the patient hold? The one that was opened more
 * often; when both were opened equally, the older one. True = the page on this device is the patient's, so it must be the one that stays. A local page the server no longer
 * lists as live, or a server that cannot be asked, says false (the page the server names is used, as for any other device).
 */
async function localIsThePatients(local: Pick<CasePatientPage, 'id'>, named: Pick<PatientPageDto, 'openCount' | 'createdAt'>): Promise<boolean> {
  try {
    const mine = (await listPatientPages()).items.find((x) => x.id === local.id);
    if (!mine) return false;
    return mine.openCount !== named.openCount ? mine.openCount > named.openCount : mine.createdAt < named.createdAt;
  } catch {
    return false;
  }
}

export function createOrUpdate(c: CaseRecord, opts: CreateOrUpdateOptions): Promise<PageResult> {
  // One upload at a time for one case's page, across the tabs of this browser (the automatic update of features/pages takes the same turn).
  return withPageLock(`patient:${c.id}`, () => createOrUpdateUnlocked(c, opts));
}

/** `createOrUpdate` for a caller that already holds the page's turn (see `withPageLock` / `tryPageLock`). */
export async function createOrUpdateUnlocked(c: CaseRecord, opts: CreateOrUpdateOptions): Promise<PageResult> {
  if (!hasWebCrypto()) throw new Error('web_crypto_missing');
  const sp = getSpecialty(c.specialty);
  const local = c.patientPage;
  // Building, encrypting and uploading, and keeping the key: a reload in the middle would lose the key of a page that exists.
  const endBusy = beginBusy('patientPage');
  try {
    // Before anything is built, charged or uploaded: a device that cannot open its pictures builds nothing.
    if (opts.photos) await assertAllReadable(opts.photos);
    const say = cleanSayBoth(opts.say);
    opts.onStep?.('building');
    // The patient engine is free for a few cases and Pro after that: where the dentist stands is asked first (once, quietly), so the page is built with or without the engine's cards for THIS case.
    if (usePatientEngine.getState().status !== 'ready') await usePatientEngine.getState().load();
    const usesEngine = retentionOption(c)?.engine === true && !engineNow().pro;
    // The people of the shared case come from the roster this device keeps (a local read; none = the page simply has no team section).
    const roster = opts.showTeam && opts.roster === undefined ? await loadRoster(c) : opts.roster;
    const built = await buildPatientPage(c, sp, { ...opts, say, roster });
    const ref = await ensureSyncId(c);

    const upload = async (key: CryptoKey) => {
      opts.onStep?.('encrypting');
      const bytes = await encryptHtml(built.html, key);
      opts.onStep?.('uploading');
      return bytes;
    };
    const target = async (id: string, key: string): Promise<PageTarget> => ({ id, key, crypto: await importKey(key) });
    /** The page the SERVER names for this case: its key comes out of the locked box. Not openable here = 'elsewhere' (nothing has been changed yet). */
    const serverTarget = async (id: string, keyBox: string | null): Promise<PageTarget> => {
      const key = keyBox ? await openBoxText(keyBox) : null;
      if (!key) throw new PatientPageError('elsewhere');
      try {
        return await target(id, key);
      } catch (e) {
        if (e instanceof ShareKeyError) throw new PatientPageError('elsewhere');
        throw e;
      }
    };

    let linkChanged = false;
    let fromServer = false;
    let adopt = false;
    // Another page this device had for the case: stopped quietly once the upload worked.
    let stopId: string | null = null;
    let chosen: PageTarget | null = null;
    if (opts.adopt) {
      chosen = await target(opts.adopt.id, opts.adopt.key);
      adopt = true;
      if (local && local.id !== chosen.id) stopId = local.id;
    } else if (!opts.newLink) {
      let known: Awaited<ReturnType<typeof pageForCase>> = null;
      try {
        known = await pageForCase(ref);
      } catch {
        /* offline or a server hiccup: go on with the page this device has */
      }
      // The server names another page than the one on this device: the one the patient holds stays, and takes the case (the other is stopped).
      let keepLocal = false;
      if (known && local && known.page.id !== local.id && (await localIsThePatients(local, known.page))) {
        try {
          chosen = await target(local.id, local.key);
          adopt = true;
          keepLocal = true;
        } catch (e) {
          if (!(e instanceof ShareKeyError)) throw e;
        }
      }
      if (keepLocal) {
        /* decided above */
      } else if (known && known.page.id !== local?.id) {
        chosen = await serverTarget(known.page.id, known.keyBox);
        fromServer = true;
        if (local) stopId = local.id;
      } else if (local) {
        try {
          chosen = await target(local.id, local.key);
        } catch (e) {
          if (!(e instanceof ShareKeyError)) throw e;
        }
      }
    }

    // The automatic update only ever sends the page THIS case holds under its own link; two different pages for one case are for the dentist to sort out (the dialog does).
    if (opts.onlyUpdate && chosen && (!local || chosen.id !== local.id)) throw new PatientPageError('elsewhere');

    type Made = { id: string; keyB64: string; dto: PatientPageDto; updated: boolean };
    /** The page is updated under its own id and key (waking it when it was off), and the server learns the case and the locked key. */
    const update = async (t: PageTarget): Promise<Made> => {
      const dto = await updatePatientPage(t.id, await upload(t.crypto), { caseRef: ref, keyBox: await boxOf(t.key), adopt });
      return { id: t.id, keyB64: t.key, dto, updated: true };
    };
    /** A brand-new page. `exists` (two devices at the same moment) means the case has a page after all: that one is updated instead. */
    const fresh = async (replace: boolean): Promise<Made> => {
      // Paid for BEFORE anything is encrypted or uploaded (the page is already built, so nothing local can fail after the charge).
      const proof = await payForPage(c);
      const { key, keyB64 } = await generateKey();
      const keyBox = await boxOf(keyB64);
      const bytes = await upload(key);
      const make = (p: string) => createPatientPage(bytes, p, { keyBox, replace });
      try {
        let dto: PatientPageDto;
        try {
          dto = await make(proof);
        } catch (e) {
          // The server has no charge for this case although this device thought there was one (an account restored, a charge that never reached it): ask again, once.
          if (!(e instanceof PatientPageError && e.reason === 'unpaid')) throw e;
          dto = await make(await payForPage(c, { force: true }));
        }
        return { id: dto.id, keyB64, dto, updated: false };
      } catch (e) {
        if (!(e instanceof PatientPageError && e.reason === 'exists' && e.id)) throw e;
        fromServer = true;
        if (local && local.id !== e.id) stopId = local.id;
        return update(await serverTarget(e.id, e.keyBox ?? null));
      }
    };

    let made: Made;
    if (chosen) {
      try {
        made = await update(chosen);
      } catch (e) {
        // Not this dentist's page at all (so it cannot be brought back): a new page with a new link. A pasted link is never replaced behind the dentist's back.
        if (adopt || opts.onlyUpdate || !(e instanceof PatientPageError && e.reason === 'gone')) throw e;
        made = await fresh(false);
        linkChanged = !made.updated;
      }
    } else {
      // Nothing to send again: the automatic update never makes a page (it costs a case, and a new link is not for it to give).
      if (opts.onlyUpdate) throw new PatientPageError('gone');
      made = await fresh(opts.newLink === true);
      linkChanged = !made.updated && (opts.newLink === true || !!local);
    }
    if (stopId && stopId !== made.id) await stopQuietly({ id: stopId });

    // The card a chat app shows for this page (its words in the case's language, the first name only when the page shows it, and the teeth-only photo the dentist picked with the patient's agreement). Best effort: the page is
    // sent either way, and the card is sent again with every update.
    await sendPreview({ kind: 'patient', id: made.id, c, sp, showName: opts.showName, photos: opts.photos });
    // A page built with the engine's cards on a free case takes its place among the free cases (every device of the account sees it at once); a Pro dentist's page is not marked.
    if (usesEngine) await usePatientEngine.getState().claim(made.id);
    const now = Date.now();
    const sameLink = !!local && local.id === made.id && !linkChanged;
    // "Keep this page up to date by itself": on unless the dentist (or this page's earlier self) said off.
    const auto = opts.auto ?? local?.auto !== false;
    const page: CasePatientPage = {
      id: made.id,
      key: made.keyB64,
      // `lang` and `say` are only there for an OLDER app version that reads this case from Drive and knows one language per page: this app reads `sayBy`.
      lang: 'en',
      photoIds: [...opts.photoIds],
      showName: opts.showName,
      say: { ...say.en },
      sayBy: { en: say.en, ar: say.ar },
      ...(opts.teeth === false ? { teeth: false as const } : {}),
      ...(opts.showSpecialists ? { specialists: true as const } : {}),
      ...(opts.showTeam ? { team: true as const } : {}),
      createdAt: sameLink ? local.createdAt : fromServer || adopt ? made.dto.createdAt : now,
      updatedAt: now,
      hash: built.hash,
      ...(auto ? {} : { auto: false as const }),
    };
    await commitPatientPage(c.id, page);
    void trackFeature(made.updated && !linkChanged ? 'patient_page_update' : 'patient_page_create', c.specialty);
    return { page, dto: made.dto, linkChanged, droppedPhotos: built.droppedPhotos, hasFacePhotos: built.hasFacePhotos };
  } finally {
    endBusy();
  }
}

/**
 * Switch the page off. The server stops it (it stops opening for the patient), and the page STAYS on the case with `stoppedAt`: the link and key are kept, so switching it on again
 * (`createOrUpdate`) brings the same link back. Throws when the server cannot be reached (the page then stays on, nothing is lost).
 */
export async function stop(c: CaseRecord): Promise<void> {
  const page = c.patientPage;
  if (!page) return;
  await stopPatientPage(page.id);
  // A page made before pages cost a case never registered its charge: remember that, so a new page for the same case can swap a grandfathered token for it.
  if (!c.patientPageCharge) await commitPatientPageCharge(c.id, { legacy: true });
  await commitPatientPage(c.id, { ...page, stoppedAt: Date.now() });
  void trackFeature('patient_page_stop', c.specialty);
}

/** What `adoptKnownPage` found: the case's page from another device is on this device now, there is nothing to bring, or a page exists but its key cannot be opened here. */
export type AdoptResult = 'adopted' | 'none' | 'locked';

/**
 * On opening the dialog (online): does the server know a page for this case that this device does not have (made on another device, or an older copy of the case)? Then its key is
 * opened from the locked box and the page is put on the case at once, so the dialog shows the SAME link. Its choices are this device's own, or safe empty ones (`hash: ''` makes the dialog
 * say "changes not sent yet", and the dialog suggests the photos again). `'locked'`: a page exists but this device cannot open its key. For a page this device already has it only brings
 * the on / off state in step with the server. Never throws.
 */
export async function adoptKnownPage(c: CaseRecord): Promise<AdoptResult> {
  try {
    const found = await pageForCase(await ensureSyncId(c));
    if (!found) return 'none';
    const local = c.patientPage;
    const server = found.page;
    if (local && local.id === server.id) {
      // The same page: switched off (or on) from another device since this one last knew.
      if (!server.alive && local.stoppedAt === undefined && isLive(local)) {
        await commitPatientPage(c.id, { ...local, stoppedAt: Date.now() });
        return 'adopted';
      }
      if (server.alive && local.stoppedAt !== undefined) {
        const { stoppedAt: _off, ...on } = local;
        await commitPatientPage(c.id, { ...on, updatedAt: Math.max(local.updatedAt, server.updatedAt) });
        return 'adopted';
      }
      return 'none';
    }
    // This device has another page for the case, and it is the one the patient holds: it stays (the next update gives it the case and stops the other).
    if (local && (await localIsThePatients(local, server))) return 'none';
    const key = found.keyBox ? await openBoxText(found.keyBox) : null;
    if (!key || !isKey(key)) return 'locked';
    const page: CasePatientPage = {
      id: server.id,
      key,
      lang: 'en',
      photoIds: local?.photoIds ?? [],
      showName: local?.showName ?? false,
      say: local?.say ?? {},
      sayBy: local?.sayBy ?? { en: {}, ar: {} },
      ...(local?.teeth === false ? { teeth: false as const } : {}),
      ...(local?.specialists === true ? { specialists: true as const } : {}),
      ...(local?.team === true ? { team: true as const } : {}),
      createdAt: server.createdAt,
      updatedAt: server.updatedAt,
      hash: '',
      ...(server.alive ? {} : { stoppedAt: server.updatedAt }),
      ...(local?.auto === false ? { auto: false as const } : {}),
    };
    await commitPatientPage(c.id, page);
    return 'adopted';
  } catch {
    return 'none';
  }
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
export async function updateFromSaved(c: CaseRecord, opts: { onlyUpdate?: boolean; unlocked?: boolean } = {}): Promise<PageResult> {
  const page = c.patientPage;
  if (!page) throw new Error('no_patient_page');
  const photos = await loadPagePhotos(c.id, page.photoIds);
  const run = opts.unlocked ? createOrUpdateUnlocked : createOrUpdate;
  return run(c, { ...savedChoices(page), photos, ...(opts.onlyUpdate ? { onlyUpdate: true } : {}) });
}
