import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { getSpecialty, useEditor, useSettings } from '@/app/stores';
import { db } from '@/storage/db';
import { onCaseWritten } from '@/storage/caseWrites';
import { getCase, listPhotos } from '@/features/cases/repo';
import { consentCurrent } from '@/features/agreement/logic';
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
import { proCardWanted } from '@/features/share/buildExtras';
import { tryPageLock } from './pageLock';
import { isProDentist, retentionPrefs } from '@/features/patientPage/retention/context';
import { engineNow, usePatientEngine } from '@/features/patientPage/retention/engine';
import { remindersTick } from '@/features/patientPage/retention/reminders';
import { useAutoTrouble } from './trouble';
import { useAutoStatus, type AutoBlock } from './autoStatus';

/**
 * KEEP THE PAGES UP TO DATE BY ITSELF. A case's patient page and its shared-case link are built, locked and sent from the dentist's device (the server never reads them), so the sending has
 * to happen here: a few seconds after the case last changed, whatever changed it (the dentist's own edit, a colleague's work the lead folded in, a photo, an approved chart batch), the page
 * is built again and replaced under the SAME link, through the very code of the manual "Update" buttons. Nothing is charged (the page was paid for once, with the case).
 *
 * The rules, in one place:
 *  - Only a case that holds the page (and its key) on THIS device: the lead's devices. A page the dentist switched "Keep this page up to date by itself" off for is left to the buttons.
 *  - Only when something the page shows has changed. Every write of the case is first compared with the last one by a cheap fingerprint of what the pages show (the case's content and the list of
 *    its pictures, never the app's own bookkeeping: a backup stamp, a charge memory, a sync note). A write that leaves it unchanged does nothing, so the app's own background writes can never push
 *    the sending back. A burst of ticks is ONE update: each real change moves the timer to QUIET_MS after it, but never later than MAX_WAIT_MS after the first change that is not sent yet.
 *  - Never offline (it is tried again when the connection returns), never two uploads of one page at once (a Web Lock per page, shared with the buttons), at most one upload per page per
 *    MIN_GAP_MS, and a longer pause after every failure.
 *  - What it is doing is told to `autoStatus.ts`, so the dialogs can say "Sending in 12 s…", "Sending…", "Sent 8:06 PM" (or why it cannot) instead of guessing.
 *  - It never makes a page, never charges, never changes a link: `onlyUpdate`. A page it cannot send (too big, ended) is put in `useAutoTrouble`, so the bar asks the dentist.
 */

/** The pause after the last real change before the pages are sent. */
export const QUIET_MS = 15_000;
/** A burst of changes never holds the sending back longer than this after the first change that is not sent yet. */
export const MAX_WAIT_MS = 45_000;
/** At most one upload per page per this long. */
export const MIN_GAP_MS = 30_000;
export const BACKOFF_BASE_MS = 60_000;
const BACKOFF_MAX_MS = 30 * 60_000;
/** After this many failures in a row the dentist is told (the bar shows), and the tries go on slowly. */
const TROUBLE_AFTER = 3;
/** The first look after the app opens waits this long (the first backup pass goes first), and the cases follow each other this far apart. */
export const START_DELAY_MS = 20_000;
const START_STAGGER_MS = 4_000;
/** The patient reminders are looked at this often while the app is open. */
export const REMIND_EVERY_MS = 30 * 60_000;
/** A page that was busy (another tab is sending it) is looked at again after this. */
const BUSY_RETRY_MS = 15_000;

type AutoKind = 'patient' | 'share';
type AutoResult = 'updated' | 'in_step' | 'skipped';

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
  /** The saved case (the open editor's pending change is saved first, unless `peek`: the cheap look at every write must not save anything). */
  readCase: (caseId: string, opts?: { peek?: boolean }) => Promise<CaseRecord | undefined>;
  readPhotos: (caseId: string) => Promise<PhotoRecord[]>;
  /** Has the case changed since the patient page was sent? */
  patientBehind: (c: CaseRecord, photos: readonly PhotoRecord[]) => Promise<boolean>;
  /** Send the case's patient page again under its own link (the caller holds the page's turn). Throws on trouble. */
  sendPatient: (c: CaseRecord) => Promise<'done' | 'consent'>;
  readShares: (caseId: string) => Promise<ShareLocal[]>;
  sendShare: (c: CaseRecord, local: ShareLocal) => Promise<UpdateOutcome>;
  /**
   * Would a shared page built now carry the dentist's identity card (a Pro plan with a clinic name)? A link whose page lacks it (made before the card existed) is then "behind" even though the case did not change: it
   * is updated once, by itself, and remembers the card afterwards. Left out = no (tests).
   */
  cardWanted?: () => boolean;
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
/** The pauses (a test shortens them to run against the real database without waiting). */
let quietMs = QUIET_MS;
let maxWaitMs = MAX_WAIT_MS;
const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** When the first change that is not sent yet happened, per case (the longest a burst may be held back is counted from here). */
const firstChange = new Map<string, number>();
/** The fingerprint of what the pages show, as last seen for each case (a write that leaves it unchanged is ignored). */
const seenSig = new Map<string, string>();
/** Cases whose run left a page waiting for a later look (the minimum gap, a back-off, a busy page): the first-change stamp is kept for them. */
const held = new Set<string>();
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

/**
 * Look at this case in `delay` ms (the default is the quiet pause that makes a burst of changes ONE update). A newer call replaces an older one. The dialogs count down to it unless `silent`
 * (a wait that is not a promise to send, like the long pause after a page that needs the dentist).
 */
export function schedule(caseId: string, delay = quietMs, silent = false): void {
  const d = deps;
  if (!d) return;
  const old = timers.get(caseId);
  if (old) clearTimeout(old);
  const wait = Math.max(0, delay);
  timers.set(
    caseId,
    setTimeout(() => {
      timers.delete(caseId);
      void run(caseId);
    }, wait),
  );
  useAutoStatus.getState().setDue(caseId, silent ? null : d.now() + wait);
}

/**
 * Something the pages show changed in this case: look at it `quietMs` after this change, but never later than `maxWaitMs` after the first change that is not sent yet (a long run of ticks must not
 * hold the sending back for ever).
 */
export function noteChange(caseId: string): void {
  const d = deps;
  if (!d) return;
  const now = d.now();
  const first = firstChange.get(caseId) ?? now;
  firstChange.set(caseId, first);
  schedule(caseId, Math.min(quietMs, first + maxWaitMs - now));
}

/** The text that says what the pages of a case show: the case's content and the list of its pictures, plus the few switches that decide whether a page is kept up to date. */
async function signatureOf(d: AutoDeps, caseId: string): Promise<string | null> {
  const c = await d.readCase(caseId, { peek: true });
  if (!c || c.deletedAt) return null;
  return sigOfCase(c, await d.readPhotos(caseId));
}

function sigOfCase(c: CaseRecord, photos: readonly PhotoRecord[]): string {
  const p = c.patientPage;
  // (the switches count: turning "by itself" back on, or the page back on, must be looked at; a page that only changed because it was just sent must not)
  const page = p ? `${p.auto === false ? 'o' : 'a'}${p.stoppedAt === undefined ? '' : 's'}${p.hash === '' ? 'h' : ''}` : '-';
  return `${caseSignature(c, photos)}|${page}|${c.shareAuto === false ? 'o' : 'a'}|${c.team ? 't' : '-'}`;
}

/**
 * A case was written (the editor, a colleague's work folded in, Drive, the app's own bookkeeping). Only a write that changes what the pages show moves the timer; the rest are ignored after one
 * cheap comparison, so a background write can never push the sending back.
 */
export async function caseWasWritten(caseId: string): Promise<void> {
  const d = deps;
  if (!d) return;
  let sig: string | null;
  try {
    sig = await signatureOf(d, caseId);
  } catch {
    sig = null;
  }
  if (deps !== d || sig === null) return;
  if (seenSig.get(caseId) === sig) return;
  seenSig.set(caseId, sig);
  noteChange(caseId);
}

/** Look at this case now (the tests, and the "come online" trigger). */
async function runNow(caseId: string): Promise<void> {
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
  held.add(caseId);
  useAutoStatus.getState().setKind(kind, caseId, { s: 'blocked', why: 'failed' });
  // (the dialogs count down to the next try only while it is a short wait; after the third failure they ask the dentist)
  schedule(caseId, wait, n >= TROUBLE_AFTER);
}

/** The page cannot be sent without the dentist (retrying would not help): the bar asks, and the next change of the case looks again after a long pause. */
function needsDentist(key: string, caseId: string, kind: AutoKind, why: AutoBlock): void {
  failures.set(key, { n: TROUBLE_AFTER, until: deps!.now() + BACKOFF_MAX_MS });
  useAutoTrouble.getState().set(kind, caseId, true);
  useAutoStatus.getState().setKind(kind, caseId, { s: 'blocked', why });
}

function sent(key: string, caseId: string, kind: AutoKind): void {
  const d = deps!;
  lastUpload.set(key, d.now());
  failures.delete(key);
  useAutoTrouble.getState().set(kind, caseId, false);
  useAutoStatus.getState().setKind(kind, caseId, { s: 'sent', at: d.now() });
  if (d.visible()) d.toast(kind);
}

/** The page is in step with the case: whatever the dialogs said about a failure is over. */
function inStep(caseId: string, kind: AutoKind): void {
  const st = useAutoStatus.getState();
  const k = st.kinds[`${kind}:${caseId}`];
  if (k?.s === 'blocked') st.setKind(kind, caseId, null);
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
  const status = useAutoStatus.getState();
  if (!d.online()) {
    waiting.add(caseId);
    // (what waits for the connection is told to the dialogs; the countdown stops)
    status.setDue(caseId, null);
    status.setOffline(caseId, true);
    return;
  }
  status.setOffline(caseId, false);
  status.setDue(caseId, null);
  running.add(caseId);
  held.delete(caseId);
  // This look takes over the change that was waiting; a change that happens while it runs starts a new stamp.
  const claimed = firstChange.get(caseId);
  firstChange.delete(caseId);
  try {
    const c = await d.readCase(caseId);
    if (!c || c.deletedAt || isSample(c)) return;
    const loaded: { photos: PhotoRecord[] | null } = { photos: null };
    const photosOf = async () => (loaded.photos ??= await d.readPhotos(caseId));
    await tryPatient(c, photosOf);
    await tryShare(c, photosOf);
    // What the pages show now is the new "seen" fingerprint: the writes that follow (the page's own bookkeeping after it was sent) change nothing. (Only when the pictures were read anyway: a look
    // that the remembered marker answered stays as cheap as it was.)
    if (loaded.photos) seenSig.set(caseId, sigOfCase(c, loaded.photos));
  } catch {
    // (nothing here may throw: the next change of the case looks again)
  } finally {
    running.delete(caseId);
    // A page that only waits for the minimum gap, a back-off or its turn still has its change unsent: the wait is counted from the first change.
    if (held.has(caseId) && claimed !== undefined) firstChange.set(caseId, Math.min(claimed, firstChange.get(caseId) ?? claimed));
    if (again.delete(caseId)) noteChange(caseId);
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
    held.add(c.id);
    schedule(c.id, fail.until - d.now(), fail.n >= TROUBLE_AFTER);
    return 'skipped';
  }
  const stamp = stampOf('patient', c);
  if (await isInStep(c.id, 'patient', stamp)) return 'in_step';
  if (!(await d.patientBehind(c, await photosOf()))) {
    await remember(c.id, 'patient', stamp);
    useAutoTrouble.getState().set('patient', c.id, false);
    inStep(c.id, 'patient');
    return 'in_step';
  }
  const due = Math.max(lastUpload.get(key) ?? 0, page.updatedAt) + MIN_GAP_MS;
  if (due > d.now()) {
    held.add(c.id);
    schedule(c.id, due - d.now());
    return 'skipped';
  }
  const status = useAutoStatus.getState();
  status.setKind('patient', c.id, { s: 'sending' });
  try {
    const out = await tryPageLock(key, async () => {
      // The turn is ours: look again at the saved case (another tab may just have sent it).
      const fresh = await d.readCase(c.id);
      const p = fresh?.patientPage;
      if (!fresh || !p || p.auto === false || p.stoppedAt !== undefined || p.hash === '') return 'skipped' as const;
      if (!(await d.patientBehind(fresh, await d.readPhotos(c.id)))) return 'in_step' as const;
      const sentPage = await d.sendPatient(fresh);
      if (sentPage === 'consent') {
        needsDentist(key, c.id, 'patient', 'consent');
        return 'consent' as const;
      }
      return 'updated' as const;
    });
    if (out === 'busy') {
      held.add(c.id);
      status.setKind('patient', c.id, null);
      schedule(c.id, BUSY_RETRY_MS);
      return 'skipped';
    }
    if (out === 'updated') sent(key, c.id, 'patient');
    else if (out !== 'consent') {
      status.setKind('patient', c.id, null);
      inStep(c.id, 'patient');
    }
    return out === 'consent' ? 'skipped' : out;
  } catch (e) {
    // The page is not this dentist's to send from here, or has ended: the dentist decides. Anything else is the connection or the server: again, later.
    if (e instanceof PatientPageError && (e.reason === 'gone' || e.reason === 'elsewhere' || e.reason === 'too_large' || e.reason === 'limit')) needsDentist(key, c.id, 'patient', e.reason === 'gone' ? 'ended' : e.reason);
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
  const wantCard = d.cardWanted?.() ?? false;
  // (a link without the identity card is behind whatever the case says, so the cheap "nothing changed" answer is not taken for it)
  const lacksCard = (l: ShareLocal) => wantCard && !l.card;
  if (!links.some(lacksCard) && (await isInStep(c.id, 'share', stamp))) return 'in_step';
  const photos = await photosOf();
  const sig = caseSignature(c, photos);
  const behind = (l: ShareLocal) => lacksCard(l) || (l.sharedSig ? l.sharedSig !== sig : shareIsStale(c, l));
  const todo = links.filter(behind);
  if (todo.length === 0) {
    await remember(c.id, 'share', stamp);
    useAutoTrouble.getState().set('share', c.id, false);
    inStep(c.id, 'share');
    return 'in_step';
  }
  let result: AutoResult = 'skipped';
  const status = useAutoStatus.getState();
  for (const local of todo) {
    const key = shareKey(local.shareId);
    const fail = failures.get(key);
    if (fail && fail.until > d.now()) {
      held.add(c.id);
      schedule(c.id, fail.until - d.now(), fail.n >= TROUBLE_AFTER);
      continue;
    }
    const due = Math.max(lastUpload.get(key) ?? 0, local.sharedAt ?? local.createdAt) + MIN_GAP_MS;
    if (due > d.now()) {
      held.add(c.id);
      schedule(c.id, due - d.now());
      continue;
    }
    status.setKind('share', c.id, { s: 'sending' });
    try {
      const out = await tryPageLock(key, async () => {
        const fresh = await d.readCase(c.id);
        const mine = (await d.readShares(c.id)).find((l) => l.shareId === local.shareId);
        if (!fresh || !mine || fresh.shareAuto === false) return 'skipped' as const;
        const now = caseSignature(fresh, await d.readPhotos(c.id));
        if (!lacksCard(mine) && (mine.sharedSig ? mine.sharedSig === now : !shareIsStale(fresh, mine))) return 'in_step' as const;
        return d.sendShare(fresh, mine);
      });
      if (out === 'busy') {
        held.add(c.id);
        status.setKind('share', c.id, null);
        schedule(c.id, BUSY_RETRY_MS);
        continue;
      }
      if (out === 'skipped' || out === 'in_step') {
        status.setKind('share', c.id, null);
        continue;
      }
      if (out.kind === 'done') {
        sent(key, c.id, 'share');
        result = 'updated';
      } else if (out.kind === 'gone') {
        // (the link ended: the device forgot it; nothing to tell)
        status.setKind('share', c.id, null);
        continue;
      } else {
        // a case too big for a link, pictures that cannot be read, or patient agreement not confirmed: the bar asks
        needsDentist(key, c.id, 'share', out.kind === 'too_large' ? 'too_large' : out.kind === 'aborted' ? 'consent' : 'photos');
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
  return [b.clinic, b.doctor, b.logo ? `${b.logo.length}:${b.logo.slice(-48)}` : '', b.whatsapp ?? '', b.madeWith ? 'm' : '', JSON.stringify(retentionPrefs()), isProDentist() ? 'pro' : '', engineSig()].join('|');
}

/** Where the dentist stands with the free cases of the patient engine (a page is built with or without the engine's cards by it): a change builds the pages again. */
function engineSig(): string {
  const e = engineNow();
  return `${e.pro ? 'p' : 'f'}${e.free}:${e.used}`;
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
      const engine = usePatientEngine.subscribe(() => {
        const now = brandText();
        if (now === last) return;
        last = now;
        cb();
      });
      return () => {
        settings();
        session();
        engine();
      };
    },
    readCase: async (id, opts) => {
      // What the dentist typed a moment ago is saved first, so the page is built from what is on screen (the cheap look at every write, `peek`, saves nothing).
      if (!opts?.peek) {
        const ed = useEditor.getState();
        if (ed.c?.id === id) await ed.flush().catch(() => undefined);
      }
      return getCase(id);
    },
    readPhotos: (id) => listPhotos(id),
    patientBehind: (c, photos) => needsUpdate(c, photos),
    sendPatient: async (c) => {
      if (!consentCurrent(c, await listPhotos(c.id))) return 'consent';
      // (This module holds the page's turn; `onlyUpdate`: no new page, no charge, no new link.)
      await updateFromSaved(c, { onlyUpdate: true, unlocked: true });
      return 'done';
    },
    readShares: (id) => loadShares(id),
    cardWanted: () => proCardWanted(),
    sendShare: async (c, local) => {
      if (!consentCurrent(c, await listPhotos(c.id))) return { kind: 'aborted' as const };
      return updateSharedCopyUnlocked({ c, sp: getSpecialty(c.specialty), local, journey: currentGlobalFeatures().journey });
    },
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
export function startAutoUpdate(toastFor: (what: 'patient' | 'share') => void, override?: Partial<AutoDeps>, opts: { quietMs?: number; maxWaitMs?: number } = {}): () => void {
  stopAutoUpdate();
  quietMs = opts.quietMs ?? QUIET_MS;
  maxWaitMs = opts.maxWaitMs ?? MAX_WAIT_MS;
  const d: AutoDeps = { ...realDeps(toastFor), ...override };
  deps = d;
  // (the hook fires INSIDE the database's write, in its transaction context: the look is taken a moment later, outside it, and waits its turn behind the write)
  const off = onCaseWritten((id) => void setTimeout(() => void caseWasWritten(id), 0));
  // The clinic details changed (name, doctor, logo, WhatsApp number, the plan's branding): the patient pages show them, so every case with a page is looked at again after the usual pause.
  const offBrand = d.watchBrand(() => lookAll(quietMs, START_STAGGER_MS));

  const lookAll = (first: number, stagger: number) => {
    void d
      .caseIds()
      .then((ids) => {
        ids.forEach((id, i) => {
          if (!timers.has(id)) schedule(id, first + i * stagger, true);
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
    ids.forEach((id, i) => {
      useAutoStatus.getState().setOffline(id, false);
      schedule(id, 2_000 + i * 2_000);
    });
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
    firstChange.clear();
    seenSig.clear();
    held.clear();
    useAutoStatus.getState().clear();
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

function stopAutoUpdate(): void {
  stopRef?.();
}

/** Tests only: forget everything the updater remembers. */
export function resetAutoUpdateForTests(): void {
  stopAutoUpdate();
  running.clear();
}
