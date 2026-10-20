import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { getSpecialty, useEditor, useSettings } from '@/app/stores';
import { db } from '@/storage/db';
import { onCaseWritten } from '@/storage/caseWrites';
import { getCase, listPhotos } from '@/features/cases/repo';
import { currentGlobalFeatures } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { isSample } from '@/features/sample/flag';
import { PatientPageError } from '@/features/patientPage/api';
import { isLive } from '@/features/patientPage/model';
import { needsUpdate, updateFromSaved } from '@/features/patientPage/service';
import { pageBrand } from '@/features/patientPage/settings';
import { caseSignature } from '@/features/share/signature';
import { allLocalShares, loadShares, type ShareLocal } from '@/features/share/store';
import { shareIsStale, updateSharedCopyUnlocked, type UpdateOutcome } from '@/features/share/update';
import { tryPageLock } from './pageLock';
import { isProDentist, retentionPrefs } from '@/features/patientPage/retention/context';
import { remindersTick } from '@/features/patientPage/retention/reminders';
import { useAutoTrouble } from './trouble';

/**
 * KEEP THE PAGES UP TO DATE BY ITSELF. A case's patient page and its shared-case link are built, locked and sent from the dentist's device (the server never reads them), so the sending has
 * to happen here: a minute after the case last changed, whatever changed it (the dentist's own edit, a colleague's work the lead folded in, a photo, an approved chart batch), the page
 * is built again and replaced under the SAME link, through the very code of the manual "Update" buttons. Nothing is charged (the page was paid for once, with the case).
 *
 * The rules, in one place:
 *  - Only a case that holds the page (and its key) on THIS device: the lead's devices. A page the dentist switched "Keep this page up to date by itself" off for is left to the buttons.
 *  - Only when something the page shows has changed (the page's own fingerprint; for a shared case, a fingerprint of the case's content and pictures). A burst of ticks is ONE update: every
 *    write of the case moves the timer back to a full minute.
 *  - Never offline (it is tried again when the connection returns), never two uploads of one page at once (a Web Lock per page, shared with the buttons), at most one upload per page per two
 *    minutes, and a longer pause after every failure.
 *  - It never makes a page, never charges, never changes a link: `onlyUpdate`. A page it cannot send (a face photo to confirm, too big, ended) is put in `useAutoTrouble`, so the bar asks the dentist.
 */

export const DEBOUNCE_MS = 60_000;
export const MIN_GAP_MS = 120_000;
export const BACKOFF_BASE_MS = 60_000;
export const BACKOFF_MAX_MS = 30 * 60_000;
/** After this many failures in a row the dentist is told (the bar shows), and the tries go on slowly. */
const TROUBLE_AFTER = 3;
/** The first look after the app opens waits this long (the first backup pass goes first), and the cases follow each other this far apart. */
export const START_DELAY_MS = 20_000;
export const START_STAGGER_MS = 4_000;
/** The patient reminders are looked at this often while the app is open. */
export const REMIND_EVERY_MS = 30 * 60_000;
/** A page that was busy (another tab is sending it) is looked at again after this. */
const BUSY_RETRY_MS = 15_000;

export type AutoKind = 'patient' | 'share';
export type AutoResult = 'updated' | 'in_step' | 'skipped';

/** Everything the updater touches outside itself, so the tests can stand in for the app. */
export interface AutoDeps {
  now: () => number;
  online: () => boolean;
  /** Is the app on screen? (A quiet toast is only shown then.) */
  visible: () => boolean;
  patientPageOn: () => boolean;
  /** A short text for the clinic details the patient page shows (name, doctor, logo, WhatsApp number): the page changes when they do, though the case does not. */
  brandSig: () => string;
  /** Tell `cb` when those details change. Returns the stop function. */
  watchBrand: (cb: () => void) => () => void;
  /** The saved case (the open editor's pending change is saved first). */
  readCase: (caseId: string) => Promise<CaseRecord | undefined>;
  readPhotos: (caseId: string) => Promise<PhotoRecord[]>;
  /** Has the case changed since the patient page was sent? */
  patientBehind: (c: CaseRecord, photos: readonly PhotoRecord[]) => Promise<boolean>;
  /** Send the case's patient page again under its own link (the caller holds the page's turn). Throws on trouble. */
  sendPatient: (c: CaseRecord) => Promise<void>;
  readShares: (caseId: string) => Promise<ShareLocal[]>;
  sendShare: (c: CaseRecord, local: ShareLocal) => Promise<UpdateOutcome>;
  /** The cases that have a page or a link on this device (the look when the app opens). */
  caseIds: () => Promise<string[]>;
  getMarker: (caseId: string) => Promise<Marker>;
  setMarker: (caseId: string, marker: Marker) => Promise<void>;
  /** A quiet toast ("Patient page updated" / "Shared case updated"). */
  toast: (what: 'patient' | 'share') => void;
  /**
   * The patient reminders (`features/patientPage/retention/reminders.ts`): which patients are due a short "News about your treatment" push is decided on THIS device, from the cases and the dentist's
   * choices, and asked of the server one page at a time (it refuses a second one inside a week). Never throws. Left out = no reminders (tests).
   */
  remind?: () => Promise<unknown>;
}

/**
 * What the last look that found each page in step saw (device only: lets the app open without reading a case's pictures again): the case's `updatedAt`, and for the patient page the
 * clinic details too (`<updatedAt>|<brand>`).
 */
export type Marker = { patient?: string; share?: string };

interface Failures {
  n: number;
  until: number;
}

let deps: AutoDeps | null = null;
/** The pause after the last change (a test shortens it to run against the real database without waiting a minute). */
let debounceMs = DEBOUNCE_MS;
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const running = new Set<string>();
const again = new Set<string>();
/** Cases that wanted a look while offline. */
const waiting = new Set<string>();
const lastUpload = new Map<string, number>();
const failures = new Map<string, Failures>();
/** The in-session markers (the same as the stored ones, without reading them). */
const seen = new Map<string, Marker>();

const patientKey = (caseId: string) => `patient:${caseId}`;
const shareKey = (shareId: string) => `share:${shareId}`;

/** Look at this case in `delay` ms (the default is the minute that makes a burst of changes ONE update). A newer call replaces an older one. */
export function schedule(caseId: string, delay = debounceMs): void {
  if (!deps) return;
  const old = timers.get(caseId);
  if (old) clearTimeout(old);
  timers.set(
    caseId,
    setTimeout(() => {
      timers.delete(caseId);
      void run(caseId);
    }, Math.max(0, delay)),
  );
}

/** Look at this case now (the tests, and the "come online" trigger). */
export async function runNow(caseId: string): Promise<void> {
  const t = timers.get(caseId);
  if (t) clearTimeout(t);
  timers.delete(caseId);
  await run(caseId);
}

/** The app is about to reload (a forced update): look now at every case whose look was only waiting for its minute, so the page or link is not left a minute behind. */
export async function flushScheduled(): Promise<void> {
  if (!deps) return;
  await Promise.all([...timers.keys()].map((id) => runNow(id)));
}

/** Wait until nothing is running (the tests). */
export async function whenAutoIdle(): Promise<void> {
  while (running.size) await new Promise((r) => setTimeout(r, 0));
}

function backOff(key: string, caseId: string, kind: AutoKind): void {
  const d = deps!;
  const n = (failures.get(key)?.n ?? 0) + 1;
  const wait = Math.min(BACKOFF_BASE_MS * 2 ** (n - 1), BACKOFF_MAX_MS);
  failures.set(key, { n, until: d.now() + wait });
  if (n >= TROUBLE_AFTER) useAutoTrouble.getState().set(kind, caseId, true);
  schedule(caseId, wait);
}

/** The page cannot be sent without the dentist (retrying would not help): the bar asks, and the next change of the case looks again after a long pause. */
function needsDentist(key: string, caseId: string, kind: AutoKind): void {
  failures.set(key, { n: TROUBLE_AFTER, until: deps!.now() + BACKOFF_MAX_MS });
  useAutoTrouble.getState().set(kind, caseId, true);
}

function sent(key: string, caseId: string, kind: AutoKind): void {
  const d = deps!;
  lastUpload.set(key, d.now());
  failures.delete(key);
  useAutoTrouble.getState().set(kind, caseId, false);
  if (d.visible()) d.toast(kind);
}

const stampOf = (kind: AutoKind, c: Pick<CaseRecord, 'updatedAt'>): string => (kind === 'patient' ? `${c.updatedAt}|${deps!.brandSig()}` : String(c.updatedAt));

async function remember(caseId: string, kind: AutoKind, stamp: string): Promise<void> {
  const d = deps!;
  const now = { ...(seen.get(caseId) ?? (await d.getMarker(caseId))), [kind]: stamp };
  seen.set(caseId, now);
  await d.setMarker(caseId, now).catch(() => undefined);
}

async function isInStep(caseId: string, kind: AutoKind, stamp: string): Promise<boolean> {
  const d = deps!;
  const m = seen.get(caseId) ?? (await d.getMarker(caseId).catch(() => ({}) as Marker));
  seen.set(caseId, m);
  return m[kind] === stamp;
}

async function run(caseId: string): Promise<void> {
  const d = deps;
  if (!d) return;
  if (running.has(caseId)) {
    again.add(caseId);
    return;
  }
  if (!d.online()) {
    waiting.add(caseId);
    return;
  }
  running.add(caseId);
  try {
    const c = await d.readCase(caseId);
    if (!c || c.deletedAt || isSample(c)) return;
    let photos: PhotoRecord[] | null = null;
    const photosOf = async () => (photos ??= await d.readPhotos(caseId));
    await tryPatient(c, photosOf);
    await tryShare(c, photosOf);
  } catch {
    // (nothing here may throw: the next change of the case looks again)
  } finally {
    running.delete(caseId);
    if (again.delete(caseId)) schedule(caseId);
  }
}

async function tryPatient(c: CaseRecord, photosOf: () => Promise<PhotoRecord[]>): Promise<AutoResult> {
  const d = deps!;
  const page = c.patientPage;
  if (!page || page.auto === false || page.stoppedAt !== undefined || !isLive(page, d.now()) || !d.patientPageOn()) return 'skipped';
  // A page taken from another device and never sent from here has no fingerprint and none of this device's choices: the dialog sorts it out, never this.
  if (page.hash === '') return 'skipped';
  const key = patientKey(c.id);
  const fail = failures.get(key);
  if (fail && fail.until > d.now()) {
    schedule(c.id, fail.until - d.now());
    return 'skipped';
  }
  const stamp = stampOf('patient', c);
  if (await isInStep(c.id, 'patient', stamp)) return 'in_step';
  if (!(await d.patientBehind(c, await photosOf()))) {
    await remember(c.id, 'patient', stamp);
    useAutoTrouble.getState().set('patient', c.id, false);
    return 'in_step';
  }
  const due = Math.max(lastUpload.get(key) ?? 0, page.updatedAt) + MIN_GAP_MS;
  if (due > d.now()) {
    schedule(c.id, due - d.now());
    return 'skipped';
  }
  try {
    const out = await tryPageLock(key, async () => {
      // The turn is ours: look again at the saved case (another tab may just have sent it).
      const fresh = await d.readCase(c.id);
      const p = fresh?.patientPage;
      if (!fresh || !p || p.auto === false || p.stoppedAt !== undefined || p.hash === '') return 'skipped' as const;
      if (!(await d.patientBehind(fresh, await d.readPhotos(c.id)))) return 'in_step' as const;
      await d.sendPatient(fresh);
      return 'updated' as const;
    });
    if (out === 'busy') {
      schedule(c.id, BUSY_RETRY_MS);
      return 'skipped';
    }
    if (out === 'updated') sent(key, c.id, 'patient');
    return out;
  } catch (e) {
    // The page is not this dentist's to send from here, or has ended: the dentist decides. Anything else is the connection or the server: again, later.
    if (e instanceof PatientPageError && (e.reason === 'gone' || e.reason === 'elsewhere' || e.reason === 'too_large' || e.reason === 'limit')) needsDentist(key, c.id, 'patient');
    else backOff(key, c.id, 'patient');
    return 'skipped';
  }
}

async function tryShare(c: CaseRecord, photosOf: () => Promise<PhotoRecord[]>): Promise<AutoResult> {
  const d = deps!;
  if (c.shareAuto === false) return 'skipped';
  const links = (await d.readShares(c.id)).filter((l) => l.diesAt > d.now());
  if (links.length === 0) return 'skipped';
  const stamp = stampOf('share', c);
  if (await isInStep(c.id, 'share', stamp)) return 'in_step';
  const photos = await photosOf();
  const sig = caseSignature(c, photos);
  const behind = (l: ShareLocal) => (l.sharedSig ? l.sharedSig !== sig : shareIsStale(c, l));
  const todo = links.filter(behind);
  if (todo.length === 0) {
    await remember(c.id, 'share', stamp);
    useAutoTrouble.getState().set('share', c.id, false);
    return 'in_step';
  }
  let result: AutoResult = 'skipped';
  for (const local of todo) {
    const key = shareKey(local.shareId);
    const fail = failures.get(key);
    if (fail && fail.until > d.now()) {
      schedule(c.id, fail.until - d.now());
      continue;
    }
    const due = Math.max(lastUpload.get(key) ?? 0, local.sharedAt ?? local.createdAt) + MIN_GAP_MS;
    if (due > d.now()) {
      schedule(c.id, due - d.now());
      continue;
    }
    try {
      const out = await tryPageLock(key, async () => {
        const fresh = await d.readCase(c.id);
        const mine = (await d.readShares(c.id)).find((l) => l.shareId === local.shareId);
        if (!fresh || !mine || fresh.shareAuto === false) return 'skipped' as const;
        const now = caseSignature(fresh, await d.readPhotos(c.id));
        if (mine.sharedSig ? mine.sharedSig === now : !shareIsStale(fresh, mine)) return 'in_step' as const;
        return d.sendShare(fresh, mine);
      });
      if (out === 'busy') {
        schedule(c.id, BUSY_RETRY_MS);
        continue;
      }
      if (out === 'skipped' || out === 'in_step') continue;
      if (out.kind === 'done') {
        sent(key, c.id, 'share');
        result = 'updated';
      } else if (out.kind === 'gone') {
        // (the link ended: the device forgot it; nothing to tell)
        continue;
      } else {
        // a face photo the dentist has not confirmed, a case too big for a link, pictures that cannot be read: the bar asks
        needsDentist(key, c.id, 'share');
      }
    } catch {
      backOff(key, c.id, 'share');
    }
  }
  return result;
}

/* ------------------------------ the real app ------------------------------ */

const markerKey = (caseId: string) => `share.auto.${caseId}`;

/** A short text for the clinic details a patient page shows; cheap (the logo is only measured and its end read), so it can be worked out at every change of the settings. */
function brandText(): string {
  const b = pageBrand();
  // The patient reminders are on the page too (the cards, the Google review link): a changed choice builds the pages again.
  return [b.clinic, b.doctor, b.logo ? `${b.logo.length}:${b.logo.slice(-48)}` : '', b.whatsapp ?? '', b.madeWith ? 'm' : '', JSON.stringify(retentionPrefs()), isProDentist() ? 'pro' : ''].join('|');
}

function realDeps(toastFor: (what: 'patient' | 'share') => void): AutoDeps {
  return {
    now: () => Date.now(),
    online: () => useSession.getState().online,
    visible: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
    patientPageOn: () => currentGlobalFeatures().patientPage,
    brandSig: () => brandText(),
    watchBrand: (cb) => {
      let last = brandText();
      const settings = useSettings.subscribe(() => {
        const now = brandText();
        if (now === last) return;
        last = now;
        cb();
      });
      const session = useSession.subscribe(() => {
        const now = brandText();
        if (now === last) return;
        last = now;
        cb();
      });
      return () => {
        settings();
        session();
      };
    },
    readCase: async (id) => {
      // What the dentist typed a moment ago is saved first, so the page is built from what is on screen.
      const ed = useEditor.getState();
      if (ed.c?.id === id) await ed.flush().catch(() => undefined);
      return getCase(id);
    },
    readPhotos: (id) => listPhotos(id),
    patientBehind: (c, photos) => needsUpdate(c, photos),
    sendPatient: async (c) => {
      // (This module holds the page's turn; `onlyUpdate`: no new page, no charge, no new link.)
      await updateFromSaved(c, { onlyUpdate: true, unlocked: true });
    },
    readShares: (id) => loadShares(id),
    sendShare: (c, local) => updateSharedCopyUnlocked({ c, sp: getSpecialty(c.specialty), local, journey: currentGlobalFeatures().journey, faceOk: local.faceOk === true }),
    caseIds: async () => {
      const ids = new Set<string>();
      for (const s of await allLocalShares()) ids.add(s.caseId);
      for (const id of await db.cases.filter((c) => !!c.patientPage && !c.deletedAt).primaryKeys()) ids.add(id as string);
      return [...ids];
    },
    getMarker: async (id) => ((await db.kv.get(markerKey(id)))?.value as Marker | undefined) ?? {},
    setMarker: async (id, m) => {
      await db.kv.put({ key: markerKey(id), value: m });
    },
    toast: toastFor,
    remind: () => remindersTick(),
  };
}

let stopRef: (() => void) | null = null;

/**
 * Start the updater for the signed-in dentist (app start, account switch). It listens to every write of a case, looks at every case that has a page or a link a little after the app opens,
 * and again when the connection returns or the app comes back on screen. Returns the stop function.
 */
export function startAutoUpdate(toastFor: (what: 'patient' | 'share') => void, override?: Partial<AutoDeps>, opts: { debounceMs?: number } = {}): () => void {
  stopAutoUpdate();
  debounceMs = opts.debounceMs ?? DEBOUNCE_MS;
  const d: AutoDeps = { ...realDeps(toastFor), ...override };
  deps = d;
  const off = onCaseWritten((id) => schedule(id));
  // The clinic details changed (name, doctor, logo, WhatsApp number, the plan's branding): the patient pages show them, so every case with a page is looked at again after the usual pause.
  const offBrand = d.watchBrand(() => lookAll(debounceMs, START_STAGGER_MS));

  const lookAll = (first: number, stagger: number) => {
    void d
      .caseIds()
      .then((ids) => {
        ids.forEach((id, i) => {
          if (!timers.has(id)) schedule(id, first + i * stagger);
        });
      })
      .catch(() => undefined);
  };
  lookAll(START_DELAY_MS, START_STAGGER_MS);

  // The patient reminders: a little after the app opens (the cases and the first backup pass go first), then every half hour while it is open, when it comes back on screen and when the connection returns.
  // The engine itself keeps to the dentist's time of day, tries a page once a day, and the server allows one reminder a week per page.
  // (Only while the patient page is switched on for the account; the dentist's own choice "Patient reminders" is checked by the engine itself.)
  const remind = () => {
    if (d.patientPageOn()) void d.remind?.().catch(() => undefined);
  };
  const remindFirst = setTimeout(remind, START_DELAY_MS + 10_000);
  const remindEvery = setInterval(remind, REMIND_EVERY_MS);

  const onOnline = () => {
    const ids = [...waiting];
    waiting.clear();
    ids.forEach((id, i) => schedule(id, 2_000 + i * 2_000));
    // The connection is back: a reminder that could not be asked for is looked at again (the engine tries a page at most once a day).
    remind();
  };
  const onVisible = () => {
    if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
    onOnline();
  };
  if (typeof window !== 'undefined') window.addEventListener('online', onOnline);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
  // The session's own online flag (it also notices a connection that the browser calls "online" but is not): when it turns on, what waited is looked at.
  let wasOnline = d.online();
  const unsubSession = useSession.subscribe((s) => {
    const now = s.online;
    if (now && !wasOnline) onOnline();
    wasOnline = now;
  });

  const stop = () => {
    clearTimeout(remindFirst);
    clearInterval(remindEvery);
    off();
    offBrand();
    unsubSession();
    if (typeof window !== 'undefined') window.removeEventListener('online', onOnline);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
    for (const t of timers.values()) clearTimeout(t);
    timers.clear();
    waiting.clear();
    again.clear();
    // (what it remembers belongs to this dentist)
    lastUpload.clear();
    failures.clear();
    seen.clear();
    useAutoTrouble.getState().clear();
    if (deps === d) deps = null;
    if (stopRef === stop) stopRef = null;
  };
  stopRef = stop;
  return stop;
}

export function stopAutoUpdate(): void {
  stopRef?.();
}

/** Tests only: forget everything the updater remembers. */
export function resetAutoUpdateForTests(): void {
  stopAutoUpdate();
  running.clear();
}
