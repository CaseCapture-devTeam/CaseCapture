import { create } from 'zustand';
import { getSpecialty, useEditor, useSpecialties } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { useAppConfig } from '@/features/appconfig/store';
import { combineFeatures } from '@/features/appconfig/features';
import { isApiError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { listPhotos } from '@/features/cases/repo';
import { PicturesUnreadableError } from '@/features/photos/health/guard';
import { deviceKnownStuck, requestHealthCheck, watchHealth } from '@/features/photos/health/signal';
import { db } from '@/storage/db';
import { teamApi, isGone, isOffline, type TeamApi } from '../api';
import { bodyHash, parseSharedBody, type BodyPhoto, type SharedBody } from '../body';
import { fillBoxes } from '../boxes';
import { getCaseRow, nudgeTeam, patchCaseRow, wipeTeamCase } from '../cache';
import { openBytes, openJson } from '../crypto';
import { currentDeviceId, registerDevice } from '../device';
import { importTeamKey } from '../keys';
import { flushOutbox } from '../outbox';
import { pullCase, rosterView, type StampedRow } from '../pull';
import { applyEntries, type PhotoImport } from './apply';
import { absorbCharts, backfillChartAnswers } from './charts';
import { absorbLinkProposals } from './link';
import { commitTeam, commitTeamQuiet, currentCase, isQuiet, mutateCaseQuietly } from './commit';
import { findingWordsOf, pointWordsOf } from './pointWords';
import { candidateBody, planPhotos, publishBody, realImageTools, type ImageTools, type PublishDeps } from './publish';

/**
 * The lead's engine: keeps the shared copy of every case the dentist shares in step with the REAL case, and the real case in step with what colleagues
 * did. One pass per case, under a Web Lock (so two tabs never run the same pass), in this order:
 *   1. pull the entries after what this device absorbed (a 404 = sharing ended elsewhere: `c.team` is cleared, `c.teamCharge` stays), and lock the case key for
 *      the devices of colleagues (and of the lead) that wait for it (`needsBoxes` of the open answer, one attempt, never a loop: see boxes.ts);
 *   2. when the server's body revision is not the one this device last published or saw, read that body and take the FLOOR = the larger of what this
 *      device absorbed and what that body already folded in, so a second lead device never replays what the first one absorbed;
 *   3. absorb the rows above the floor into the case (ticks on a colleague's own stages, accepted suggestions, colleagues' pictures; what the link for another app did, with its plan edits applied at once);
 *   4. when nothing changed since the last publish (same fingerprint, nothing to upload) stop: a quiet pass makes ONE request;
 *   5. when the body on the server was made from a NEWER copy of the case than this device holds, do not publish ("updated from your other device");
 *   6. otherwise upload what is missing and publish with `If-Match` (a 412 pulls again and tries once more).
 * The engine never writes journal entries, so its own publish cannot start another round: the next pass finds the same revision and the same entries.
 */

export type SyncState = 'idle' | 'syncing' | 'waiting' | 'error' | 'ahead-elsewhere';
export interface CaseSync {
  state: SyncState;
  /** ms epoch of the last change of `state`. */
  at: number;
  /** A short machine word when `state` is 'error'. */
  error?: string;
  /** 'waiting' because this device cannot open its pictures right now (not because it is offline): the screens say so. */
  why?: 'pictures';
}
const IDLE: CaseSync = { state: 'idle', at: 0 };

/** What the screens read: the state of the sharing of each case the dentist leads, by the LOCAL case id. */
export const useTeamSync = create<{ cases: Record<string, CaseSync> }>(() => ({ cases: {} }));
export const useCaseSync = (caseId: string): CaseSync => useTeamSync((s) => s.cases[caseId] ?? IDLE);
function setSync(caseId: string, state: SyncState, error?: string, why?: 'pictures'): void {
  useTeamSync.setState((s) => ({ cases: { ...s.cases, [caseId]: { state, at: Date.now(), ...(error ? { error } : {}), ...(why ? { why } : {}) } } }));
}
export const resetTeamSync = (): void => useTeamSync.setState({ cases: {} });

/* ------------------------------ dependencies ------------------------------ */

export interface EngineDeps extends PublishDeps {
  /** Bring a colleague's picture into the lead's case (default: download, open, shrink, save). Throws when it cannot (the pass then stops before it). */
  importPhoto?: (c: CaseRecord, imp: PhotoImport, io: PhotoImportIo) => Promise<void>;
  /** Local photo ids the dentist deleted for good. */
  tombstones?: () => Promise<Set<string>>;
}

/** What bringing a colleague's picture in needs: the server, the case and its key, and the picture work (a test stands in for the canvas). */
export interface PhotoImportIo {
  api: TeamApi;
  teamCaseId: string;
  key: CryptoKey;
  images?: Pick<ImageTools, 'shrink'>;
}

export const defaultDeps = (): EngineDeps => ({ api: teamApi, now: () => Date.now() });

async function localTombstones(): Promise<Set<string>> {
  const rows = await db.tombstones.where('kind').equals('photo').toArray();
  return new Set(rows.map((r) => r.refId));
}

/** Download, open and keep one colleague's picture as a photo of the case (a JPEG, always: whatever the shared copy says it is). */
export async function importPhotoReal(c: CaseRecord, imp: PhotoImport, io: PhotoImportIo): Promise<void> {
  if (await db.photos.get(imp.localId)) return;
  const sealed = await io.api.getBlob(io.teamCaseId, imp.blobId);
  const bytes = await openBytes(sealed, io.key);
  const blob = new Blob([bytes as BlobPart], { type: 'image/jpeg' });
  const small = await (io.images ?? realImageTools).shrink(blob, 480, 0.8);
  if (!small) throw new Error('team_photo_unreadable');
  const now = Date.now();
  const count = await db.photos.where('caseId').equals(c.id).count();
  await db.photos.put({ id: imp.localId, caseId: c.id, name: 'colleague-photo.jpg', category: 'steps', order: count, cover: false, w: imp.w, h: imp.h, blob, thumb: small.blob, mime: 'image/jpeg', createdAt: now, updatedAt: now });
}

/* ------------------------------ locks ------------------------------ */

const held = new Set<string>();

/** Run `work` unless the same pass is already running somewhere (another tab: the Web Lock; this tab: the in-memory flag). */
async function withLock<T>(name: string, work: () => Promise<T>): Promise<{ ran: true; value: T } | { ran: false }> {
  const locks = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { locks?: LockManager }).locks;
  if (locks && typeof locks.request === 'function') {
    return (await locks.request(name, { ifAvailable: true }, async (lock) => (lock ? { ran: true as const, value: await work() } : { ran: false as const }))) as { ran: true; value: T } | { ran: false };
  }
  if (held.has(name)) return { ran: false };
  held.add(name);
  try {
    return { ran: true, value: await work() };
  } finally {
    held.delete(name);
  }
}

/* ------------------------------ one pass ------------------------------ */

export interface PassResult {
  state: SyncState;
  /** The shared copy was replaced on the server. */
  published: boolean;
  /** Something was absorbed into the real case. */
  applied: boolean;
  /** Sharing had ended on the server: `c.team` was cleared. */
  ended: boolean;
  /** The pass did not run (another one was running). */
  skipped?: boolean;
  /** The publish was held back because this device cannot read its pictures right now (`state` is 'waiting'). Nothing was uploaded, committed or pruned. */
  why?: 'pictures';
}

const done = (state: SyncState, over: Partial<PassResult> = {}): PassResult => ({ state, published: false, applied: false, ended: false, ...over });

const rowsOf = (raw: unknown): StampedRow[] => (Array.isArray(raw) ? (raw as StampedRow[]).filter((r) => r && typeof r.seq === 'number' && r.entry && typeof r.authorId === 'string') : []);

async function readBody(api: TeamApi, teamCaseId: string, key: CryptoKey): Promise<SharedBody | null> {
  try {
    const ans = await api.getBody(teamCaseId);
    if (ans.status !== 'ok') return null;
    return parseSharedBody(await openJson(ans.bytes, key));
  } catch (e) {
    // A body this key does not open (a second device took the case over with a new key) is not a reason to stop: it is replaced by the next publish.
    if (isApiError(e)) throw e;
    return null;
  }
}

/** Cases whose last pass was held back for pictures, and the ones that already had their one automatic retry (see `startTeamEngine`). */
const heldForPictures = new Set<string>();
const autoRetried = new Set<string>();

/** This pass publishes nothing: ask for a health check and wait. The next trigger (pulse, edit, online) or a recovered device runs it again. */
function holdForPictures(caseId: string, applied: boolean): PassResult {
  heldForPictures.add(caseId);
  requestHealthCheck('team-publish');
  return done('waiting', { applied, why: 'pictures' });
}

async function pass(caseId: string, deps: EngineDeps, attempt: number): Promise<PassResult> {
  const c0 = await currentCase(caseId);
  if (!c0?.team) return done('idle');
  const teamId = c0.team.id;
  const now = deps.now();
  const cryptoKey = await importTeamKey(c0.team.key);
  const row = await getCaseRow(teamId);
  const cachedRows = rowsOf(row?.entries);

  // 1. What is new on the server.
  let pulled;
  try {
    pulled = await pullCase(deps.api, teamId, cryptoKey, row ? { lastSeq: row.lastSeq ?? 0, rows: cachedRows } : undefined);
  } catch (e) {
    if (isGone(e)) {
      // Sharing ended (stopped on another device, expired, or removed by the server): the key goes with it, the memory of having paid stays.
      await commitTeam(caseId, undefined);
      await wipeTeamCase(teamId);
      nudgeTeam();
      return done('idle', { ended: true });
    }
    if (isOffline(e)) return done('waiting');
    throw e;
  }

  // The devices that wait for the case key (a colleague added by name, or another device of the lead) get their box now.
  await fillBoxes(deps.api, teamId, c0.team.key, pulled.needsBoxes, { userId: useSession.getState().user?.id ?? '', isLead: pulled.role === 'lead' });

  // 2. Did another lead device publish since this one did?
  let remote: SharedBody | null = null;
  let floor = c0.team.appliedSeq;
  const knownRev = row?.bodyRev;
  const cachedBody = parseSharedBody(row?.body);
  if (pulled.dto.bodyRev >= 1 && pulled.dto.bodyRev !== knownRev) {
    remote = await readBody(deps.api, teamId, cryptoKey);
    if (remote) floor = Math.max(floor, remote.foldedSeq);
  }

  // 3. Absorb what colleagues did.
  const sp = getSpecialty(c0.specialty);
  const roster = await rosterView(pulled.roster, pulled.rows, cryptoKey);
  const photos0 = await listPhotos(c0.id);
  const have = new Set(photos0.map((p) => p.id));
  const tombstones = await (deps.tombstones ?? localTombstones)();
  const ctx = { have, tombstones, lead: roster.lead, now };
  const dry = applyEntries(c0, sp, pulled.rows, floor, ctx, roster.events);
  let until: number | undefined;
  const importer = deps.importPhoto ?? importPhotoReal;
  for (const imp of [...dry.imports].sort((a, b) => a.seq - b.seq)) {
    try {
      await importer(c0, imp, { api: deps.api, teamCaseId: teamId, key: cryptoKey, ...(deps.images ? { images: deps.images } : {}) });
      have.add(imp.localId);
    } catch {
      // Not yet (offline, a picture that does not read): everything before it is absorbed now, it and what follows wait for the next pass.
      until = imp.seq;
      break;
    }
  }
  if (dry.imports.length && useEditor.getState().c?.id === caseId) await useEditor.getState().refreshPhotos();
  const upTo = until !== undefined ? { until } : {};
  const imported = dry.imports.filter((i) => have.has(i.localId)).length;
  const settled = applyEntries(c0, sp, pulled.rows, floor, { ...ctx, have, ...upTo }, roster.events);
  const appliedSeq = Math.max(floor, settled.appliedSeq);
  let applied = false;
  if (settled.changed || imported > 0) {
    // The case changes (a tick, an accepted suggestion, a picture): through the editor or the saved case, as a change of the case (it reaches the backup).
    await mutateCaseQuietly(caseId, (d) => {
      const r = applyEntries(d, sp, pulled.rows, floor, { ...ctx, have, ...upTo }, roster.events);
      if (r.changed) Object.assign(d, r.c);
      if (d.team) d.team = { ...d.team, appliedSeq: Math.max(d.team.appliedSeq, appliedSeq) };
    }, { auto: true });
    applied = true;
  } else if (appliedSeq > c0.team.appliedSeq) {
    // Only the position moved (everything below it was absorbed elsewhere, or none of it changes the case): not a change of the case.
    await commitTeamQuiet(caseId, { ...c0.team, appliedSeq });
  }

  // 3b. Colleagues' tooth-chart batches. They are NEVER cut by the checkpoint (`appliedSeq` / `foldedSeq` above): a batch waits in the case's waiting layer until
  //     the lead answers it, and an answer he gave on another device is caught up here. Idempotent by the batch's id, so every pass and every lead device agree.
  //     A failure here (damaged data) must never stop ticks, pictures and the publish.
  try {
    if (await absorbCharts(caseId, sp, pulled.rows, roster, now)) applied = true;
  } catch (e) {
    console.warn('Shared case: the tooth chart batches could not be read', e instanceof Error ? e.name : 'unknown');
  }

  // 3c. The plan edits of the link for another app go into the real case at once (no approval), and the lead's "accepted" entry for each is sent. A failure here must never stop the rest.
  try {
    if (await absorbLinkProposals(deps.api, teamId, cryptoKey, caseId, sp, pulled.rows, roster, now)) applied = true;
  } catch (e) {
    console.warn('Shared case: the plan edits of the link could not be applied', e instanceof Error ? e.name : 'unknown');
  }

  const c1 = (await currentCase(caseId)) ?? c0;
  const team1 = c1.team;
  if (!team1) return done('idle', { applied });

  // The lead's answers the case remembers whose decision entry never left (the app was closed between the two): sent now, with the batch's own entry id.
  await backfillChartAnswers(deps.api, teamId, cryptoKey, c1, pulled.rows, { userId: roster.lead.userId, name: roster.lead.name }, now).catch(() => 0);

  // The rest of the pass reads local picture bytes and publishes. While this device is known to be unable to open its pictures it waits (colleagues' entries
  // above were absorbed already): a shared copy built now would go out without pictures. It is tried again when the device reads its pictures again.
  if (deviceKnownStuck()) return holdForPictures(caseId, applied);

  // 4. Did anything change since the last publish?
  const photos = await listPhotos(c1.id);
  const publishedBody = remote ?? cachedBody;
  const lastManifest: BodyPhoto[] = publishedBody?.photos ?? [];
  const blobs = pulled.blobs ?? [];
  // The words of the diagnosis points, so the photos linked to them reach colleagues (nothing to do while the case has no such links).
  const pointWords = await pointWordsOf(c1, sp);
  // The words of the findings that are not problems, so a colleague sees the lead's split. If the diagnosis engine cannot be loaded now, the words of the copy already published stay.
  const findingWords = await findingWordsOf(c1, sp).catch(() => publishedBody?.content.findingWords);
  const plan = planPhotos(c1, sp, photos, lastManifest, blobs, team1.key, pointWords);
  const foldedSeq = Math.max(appliedSeq, team1.appliedSeq);
  const candidate = candidateBody(c1, sp, team1, plan, foldedSeq, pointWords, findingWords);
  const publishedFolded = publishedBody?.foldedSeq ?? 0;
  const foldsSomething = pulled.rows.some((r) => (r.kind === 'step' || r.kind === 'photo') && r.seq > publishedFolded && r.seq <= foldedSeq);
  const candidateHash = bodyHash(candidate);
  // The shared copy on the server already says exactly this (another device of the lead published it): nothing to publish, and this device learns its fingerprint.
  const sameAsRemote = !!remote && plan.upload.length === 0 && bodyHash(remote) === candidateHash && !foldsSomething;
  const unchanged = pulled.dto.bodyRev >= 1 && plan.upload.length === 0 && (candidateHash === team1.hash || sameAsRemote) && !foldsSomething;
  const keepRow = async (rev: number, body: SharedBody | null) =>
    patchCaseRow(teamId, { role: 'lead', roster: pulled.roster, entries: pulled.rows, lastSeq: pulled.lastSeq, bodyRev: rev, ...(body ? { body } : {}), fetchedAt: now });
  if (unchanged) {
    if (team1.hash !== candidateHash) await commitTeamQuiet(caseId, { ...team1, hash: candidateHash, appliedSeq: Math.max(team1.appliedSeq, foldedSeq) });
    await keepRow(pulled.dto.bodyRev, publishedBody);
    return done('idle', { applied });
  }

  // 5. Is the shared copy ahead of this device's case?
  if (remote && remote.caseUpdatedAt > c1.updatedAt) {
    await keepRow(pulled.dto.bodyRev, remote);
    return done('ahead-elsewhere', { applied });
  }

  // 6. Publish.
  try {
    const keep = new Set(pulled.rows.filter((r) => r.kind === 'photo' && r.seq > foldedSeq && r.entry.type === 'photo_added').map((r) => (r.entry.type === 'photo_added' ? r.entry.blobId : '')));
    const out = await publishBody(deps, { c: c1, sp, team: team1, cryptoKey, rev: pulled.dto.bodyRev, foldedSeq, lastManifest, blobs, keep, photos, teamCaseId: teamId, ...(pointWords ? { pointWords } : {}), ...(findingWords ? { findingWords } : {}) });
    const latest = (await currentCase(caseId))?.team;
    if (latest) await commitTeamQuiet(caseId, { ...latest, hash: out.hash, publishedAt: deps.now(), appliedSeq: Math.max(latest.appliedSeq, foldedSeq) });
    await keepRow(out.rev, out.body);
    nudgeTeam();
    return done('idle', { applied, published: true });
  } catch (e) {
    if (e instanceof PicturesUnreadableError) return holdForPictures(caseId, applied);
    if (isApiError(e) && e.status === 412 && attempt === 0) {
      // Somebody (another device of the lead) published first: pull again, take its floor, try once more.
      return pass(caseId, deps, 1);
    }
    if (isGone(e)) {
      await commitTeam(caseId, undefined);
      await wipeTeamCase(teamId);
      nudgeTeam();
      return done('idle', { applied, ended: true });
    }
    if (isOffline(e) || (isApiError(e) && e.status === 429)) return done('waiting', { applied });
    throw e;
  }
}

/* ------------------------------ entry points ------------------------------ */

const running = new Map<string, Promise<PassResult>>();
const again = new Set<string>();

/**
 * One pass for one case (the LOCAL case id). Never throws. A trigger that arrives while a pass is running asks for one more pass right after it, so a
 * change made during a publish is never missed.
 */
export function syncCase(caseId: string, deps: EngineDeps = defaultDeps()): Promise<PassResult> {
  const current = running.get(caseId);
  if (current) {
    again.add(caseId);
    return current;
  }
  const job = (async (): Promise<PassResult> => {
    let last = done('idle', { skipped: true });
    for (let round = 0; round < 3; round++) {
      again.delete(caseId);
      const out = await withLock(`cc-team-${caseId}`, async () => {
        setSync(caseId, 'syncing');
        try {
          return await pass(caseId, deps, 0);
        } catch (e) {
          console.warn('Shared case: a pass failed', e instanceof Error ? e.message : 'unknown'); if (process.env.TEAM_DEBUG) console.warn(e);
          setSync(caseId, 'error', isApiError(e) ? e.code : 'failed');
          return done('error');
        }
      });
      if (out.ran) {
        last = out.value;
        if (last.state !== 'error') setSync(caseId, last.state, undefined, last.why);
        if (last.why !== 'pictures') {
          heldForPictures.delete(caseId);
          autoRetried.delete(caseId);
        }
      } else {
        // Another tab runs it: that one will do the work.
        last = done('idle', { skipped: true });
        useTeamSync.setState((s) => {
          const { [caseId]: _gone, ...rest } = s.cases;
          void _gone;
          return { cases: rest };
        });
      }
      if (!again.has(caseId) || last.state === 'waiting' || last.state === 'error') break;
    }
    return last;
  })().finally(() => {
    running.delete(caseId);
    again.delete(caseId);
  });
  running.set(caseId, job);
  return job;
}

/** Resolves when no pass is running (tests, and anything that must not start while the engine works on the case). */
export async function whenEngineIdle(): Promise<void> {
  while (running.size) await Promise.allSettled([...running.values()]);
}

/** "Update now" and the invite dialog: one pass for this case. */
export const syncNow = (caseId: string, deps?: EngineDeps): Promise<PassResult> => syncCase(caseId, deps);

/** A pass for every case this device leads that has a team. */
export async function syncAll(deps: EngineDeps = defaultDeps()): Promise<void> {
  const shared = await db.cases.filter((c) => !!c.team && !c.deletedAt).primaryKeys();
  for (const id of shared as string[]) await syncCase(id, deps);
}

/** The owner's switch for the whole feature (the licence card AND the public config must both say yes). */
export const teamsEnabled = (): boolean => combineFeatures(useSession.getState().licence?.globalFeatures, useAppConfig.getState().config?.globalFeatures).teams;

/* ------------------------------ triggers ------------------------------ */

/** After an edit of a shared case the engine waits this long (the dentist is probably still typing) before it publishes. */
export const EDIT_DELAY_MS = 8_000;

let active: { deps: EngineDeps; userId: string } | null = null;

/** Flush what colleagues' offline writes left in the outbox, then keep every shared case in step. */
async function runAll(): Promise<void> {
  const a = active;
  if (!a || !teamsEnabled()) return;
  // This device's lock is told to the server (once per start; a refusal waits for the next trigger), so a dentist who adds this person finds it.
  const hadLock = currentDeviceId();
  await registerDevice(a.deps.api).catch(() => undefined);
  // From now on every request names this device: screens that listed before this look again, so a box the server holds for it opens the case at once.
  if (!hadLock && currentDeviceId()) nudgeTeam();
  try {
    const flushed = await flushOutbox(a.deps.api);
    if (flushed.sent || flushed.gone.length || flushed.dropped.length) nudgeTeam();
  } catch {
    /* tried again at the next trigger */
  }
  await syncAll(a.deps).catch(() => undefined);
}

/** The pulse's `team` fingerprint moved (this or another device changed a case): look again. */
export function onTeamPulse(): void {
  if (!active) return;
  nudgeTeam();
  void runAll();
}

/**
 * Start the engine for the signed-in dentist: a pass for every shared case now (app start), when the network comes back, when the pulse says a team case
 * changed (`onTeamPulse`), and 8 seconds after the dentist saved a shared case in the editor. Returns the stop function.
 */
export function startTeamEngine(userId: string, deps: EngineDeps = defaultDeps(), opts: { editDelayMs?: number } = {}): () => void {
  stopTeamEngine();
  active = { deps, userId };
  const delay = opts.editDelayMs ?? EDIT_DELAY_MS;
  void runAll();

  const onOnline = () => void runAll();
  if (typeof window !== 'undefined') window.addEventListener('online', onOnline);

  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastSaved = useEditor.getState().savedAt;
  const unsubscribe = useEditor.subscribe((s) => {
    // Only a SAVE of the case on screen counts (not each keystroke), and never one the engine itself made.
    if (s.savedAt === lastSaved) return;
    lastSaved = s.savedAt;
    const c = s.c;
    if (!c?.team || isQuiet() || !teamsEnabled()) return;
    const id = c.id;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void syncCase(id, deps);
    }, delay);
  });

  // The lead edits his normal ranges in My templates (or his templates only finished loading): the shared copies carry them, so every shared case is looked at once,
  // after a pause (he may be typing a few numbers). Nothing else about a template reaches a shared copy, so only a change of the ranges counts.
  const normsOf = () => JSON.stringify(useSpecialties.getState().custom.map((t) => [t.id, t.clinical?.tools.map((x) => [x.id, x.edits])]));
  let lastNorms = normsOf();
  let normsTimer: ReturnType<typeof setTimeout> | null = null;
  const unsubTemplates = useSpecialties.subscribe(() => {
    const now = normsOf();
    if (now === lastNorms) return;
    lastNorms = now;
    if (normsTimer) clearTimeout(normsTimer);
    normsTimer = setTimeout(() => {
      normsTimer = null;
      if (teamsEnabled()) void runAll();
    }, delay);
  });

  // The owner's switch (and the licence card) may arrive after the app started: the first pass then happens when the feature turns on.
  let wasOn = teamsEnabled();
  const recheck = () => {
    const on = teamsEnabled();
    if (on && !wasOn) void runAll();
    wasOn = on;
  };
  const unsubSession = useSession.subscribe(recheck);
  const unsubConfig = useAppConfig.subscribe(recheck);

  // A pass that was held back for pictures runs again once the device reads them: at once when it was stuck and is not any more, and ONCE after a check that
  // found it fine (a hiccup). A case that is held again after that waits for the normal triggers, so nothing here can loop.
  let wasStuck = deviceKnownStuck();
  let lastCheckAt = 0;
  const unsubHealth = watchHealth((s) => {
    const recovered = wasStuck && s.state === 'ok';
    const checked = s.lastCheckAt !== lastCheckAt;
    wasStuck = s.state === 'stuck';
    lastCheckAt = s.lastCheckAt;
    if (!heldForPictures.size || s.state === 'stuck') return;
    if (!recovered && !(checked && s.state === 'ok')) return;
    for (const id of [...heldForPictures]) {
      if (autoRetried.has(id) && !recovered) continue;
      autoRetried.add(id);
      void syncCase(id, deps);
    }
  });

  const stop = () => {
    if (timer) clearTimeout(timer);
    if (normsTimer) clearTimeout(normsTimer);
    unsubTemplates();
    unsubscribe();
    unsubSession();
    unsubConfig();
    unsubHealth();
    if (typeof window !== 'undefined') window.removeEventListener('online', onOnline);
    if (active?.deps === deps) active = null;
    stopRef = null;
  };
  stopRef = stop;
  return stop;
}

let stopRef: (() => void) | null = null;
export function stopTeamEngine(): void {
  stopRef?.();
}

/** Tests only: forget what is running. */
export function resetEngineForTests(): void {
  stopTeamEngine();
  running.clear();
  again.clear();
  held.clear();
  heldForPictures.clear();
  autoRetried.clear();
  resetTeamSync();
}
