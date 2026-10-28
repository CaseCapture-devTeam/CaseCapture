import { webcrypto } from 'node:crypto';
import { vi } from 'vitest';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { saveCase } from '@/features/cases/repo';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { FakeTeamServer, recordingApi, type RecordedCall } from './fakeServer';
import { ensureAccountLock } from './accountLock';
import { ensureDeviceLock, loadDeviceLock, registerDevice, setLockStoreForTests, type DeviceLock } from './device';
import { forgetImportedKeys } from './keys';
import { resetEngineForTests, whenEngineIdle } from './lead/engine';
import type { ImageTools } from './lead/publish';
import type { ShareDeps, TeamChargeFn } from './lead/share';
import { ServerTeamStore } from './serverStore';
import type { Author } from './journal';

/** Helpers for the team tests (never imported by the app). */

export const NAME_MARKER = 'Zainab Q. PatientMarker';
export const PHOTO_MARKER = 'PHOTOBYTESMARKER';

/** Pictures without a canvas: the bytes are kept as they are (a test can then look for a marker inside them), and the previews are tiny constants. */
export const fakeImages: ImageTools = {
  shrink: async (blob) => ({ blob, w: 1200, h: 800 }),
  thumbUrl: async () => 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ',
  tinyUrl: async () => 'data:image/jpeg;base64,/9j/4AAQ',
};

/** What `ensureTeamCharged` does on the real server, without a server: the case's `team_case` charge row is recorded (once) and the proof handle is returned. */
export function fakeCharge(server: FakeTeamServer, userId: string, calls: Array<{ id: string; force?: boolean }> = []): TeamChargeFn {
  return async (c, opts) => {
    calls.push({ id: c.id, ...(opts?.force ? { force: true } : {}) });
    const syncId = c.syncId ?? crypto.randomUUID();
    if (c.teamCharge?.chargedAt && !opts?.force) return { ok: true, syncId, charge: null };
    server.markPaid(userId, syncId);
    return { ok: true, syncId, charge: { chargedAt: server.clock, alreadyCharged: false, source: 'free_team' } };
  };
}

export interface Person extends Author {
  /** The name of this device's database (the server identity is `userId`; a second device of the same person has another `dbId`). */
  dbId: string;
  /** The `TeamApi` calls this person's device made (what left the device). */
  calls: RecordedCall[];
  store: ServerTeamStore;
  /** What this person's engine and sharing use (pass it to `syncNow`). */
  deps: ShareDeps;
  chargeCalls: Array<{ id: string; force?: boolean }>;
  /** The password of the account (the same on every device of the person). */
  password: string;
  /** This device's lock once it was enrolled (`World.enroll`). */
  lock?: DeviceLock;
}

const worldCounter = { n: (globalThis as unknown as { __ccWorldCounter?: number }).__ccWorldCounter ?? 0 };
(globalThis as unknown as { __ccWorldCounter?: number }).__ccWorldCounter = worldCounter.n;

export class World {
  readonly server = new FakeTeamServer();
  readonly people = new Map<string, Person>();
  private n = 0;
  private readonly prefix: string;

  constructor() {
    this.prefix = String(++worldCounter.n).padStart(6, '0');
    (globalThis as unknown as { __ccWorldCounter?: number }).__ccWorldCounter = worldCounter.n;
    vi.stubGlobal('crypto', webcrypto);
    // A node test has no localStorage (the invite stash lives there): a small stand-in.
    if (typeof localStorage === 'undefined') {
      const rows = new Map<string, string>();
      vi.stubGlobal('localStorage', { getItem: (k: string) => rows.get(k) ?? null, setItem: (k: string, v: string) => void rows.set(k, String(v)), removeItem: (k: string) => void rows.delete(k), clear: () => rows.clear() });
    }
    forgetImportedKeys();
    setLockStoreForTests(null);
    resetEngineForTests();
  }

  /** A person with a device: their own database (switched to by `as`), their own request log and store. */
  person(name: string, specialty: string | null = null): Person {
    // Account ids are UUIDs on the server.
    const id = `1a2b3c4d-0000-4000-8000-${String(++this.n).padStart(12, '0')}`;
    const password = `Pw-${name.replace(/\W+/g, '')}-${this.n}!`;
    this.server.addUser(id, name, specialty, password);
    return this.deviceOf(id, name, `${this.prefix}-${id}`, password);
  }

  /** Another device of the same person: the same server account, its own database and its own request log. */
  device(of: Person): Person {
    return this.deviceOf(of.userId, of.name, `${this.prefix}-${of.userId}-b${++this.n}`, of.password);
  }

  private deviceOf(id: string, name: string, dbId: string, password: string): Person {
    const rec = recordingApi(this.server.as(id));
    const chargeCalls: Person['chargeCalls'] = [];
    const deps: ShareDeps = { api: rec.api, charge: fakeCharge(this.server, id, chargeCalls), images: fakeImages, ensureFull: async () => undefined, now: () => this.server.clock };
    const store = new ServerTeamStore({ viewer: { userId: id, name }, api: rec.api, now: () => this.server.clock, origin: () => 'https://app.example', deps });
    const p: Person = { userId: id, dbId, name, password, calls: rec.calls, store, deps, chargeCalls };
    this.people.set(dbId, p);
    return p;
  }

  /** Be this person (their on-device database is the open one) while `fn` runs, and let the engine finish whatever it started. */
  async as<T>(p: Person, fn: () => Promise<T>): Promise<T> {
    await openUserDb(p.dbId);
    // A lock made earlier on this device is known again at once (the app reads it back at its start).
    await loadDeviceLock();
    try {
      return await fn();
    } finally {
      await whenEngineIdle();
    }
  }

  /**
   * Give this person's device its lock and tell the server about it (what the app does at start): from now on its requests name the device. Returns the lock.
   * The key pair is a real RSA-OAEP one (Node's Web Crypto), kept in this device's own database like the app keeps it.
   */
  async enroll(p: Person): Promise<DeviceLock> {
    return this.as(p, async () => {
      const lock = await ensureDeviceLock();
      if (!lock) throw new Error('no_device_lock');
      await registerDevice(p.deps.api);
      p.lock = lock;
      return lock;
    });
  }

  /**
   * What the app does right after a sign-in with a password on this device: the account lock is made or opened with the typed password (`password` defaults to the
   * person's own). Resolves whether this device holds the account lock afterwards.
   */
  signIn(p: Person, password: string = p.password): Promise<boolean> {
    return this.as(p, () => ensureAccountLock(password, p.deps.api));
  }

  async cleanup(): Promise<void> {
    resetEngineForTests();
    closeUserDb();
    for (const dbId of this.people.keys()) await deleteUserDb(dbId);
    vi.unstubAllGlobals();
    try {
      localStorage?.clear?.();
    } catch {
      /* no storage */
    }
  }
}

/** A believable lead case (endodontics, three phases, two pictures) saved in the open database. */
export async function makeLeadCase(over?: (c: CaseRecord) => void): Promise<{ c: CaseRecord; photos: PhotoRecord[] }> {
  const { c, photos } = fixtureCase('endo', { photoCount: 2 });
  c.patient = { ...c.patient, name: NAME_MARKER };
  over?.(c);
  const withBytes = photos.map((p, i) => ({ ...p, caseId: c.id, blob: new Blob([`JPEG-${PHOTO_MARKER}-${i}`], { type: 'image/jpeg' }), thumb: new Blob([`THUMB-${i}`], { type: 'image/jpeg' }), updatedAt: p.createdAt }));
  await saveCase(c);
  await db.photos.bulkPut(withBytes);
  return { c: (await db.cases.get(c.id))!, photos: withBytes };
}

/** Everything a request carried, searched for `needle` in every spelling a key or a marker could take. */
export function carriedAnywhere(calls: readonly RecordedCall[], needle: string): boolean {
  const variants = new Set<string>([needle]);
  return calls.some((c) => [...variants].some((v) => c.text.includes(v)));
}

/** The spellings a 32-byte key can take: raw bytes (as text), base64, base64url and hex. */
export function keySpellings(keyB64Url: string): string[] {
  const std = keyB64Url.replace(/-/g, '+').replace(/_/g, '/') + '=';
  const raw = Buffer.from(keyB64Url, 'base64url');
  return [keyB64Url, std, std.replace(/=+$/, ''), raw.toString('hex'), raw.toString('latin1')];
}
