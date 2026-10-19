// @vitest-environment node
import { afterEach, beforeEach, describe, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { justifyKey, type CaseRecord, type PhotoRecord } from '@/domain/types';
import { markKey, putMark, writeJourney, deriveJourney, phaseId } from '@/features/cases/journey';
import { makeChipLog } from '@/features/cases/chipLog';
import { buildSampleCase } from '@/features/sample/build';
import { loadRecipe, SAMPLE_SPECIALTY_IDS } from '@/features/sample/recipes';
import type { SampleRecipe } from '@/features/sample/recipe';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { chipKey } from '@/lib/chipAlias';
import { CaseCaptureDB } from '@/storage/db';
import { MIRROR_GAP_MS, createMirror, createMirrorStore } from '@/features/live/mirror';
import { makeAccountKey, makeClock, makeLine } from '@/features/live/mirrorRig';
import { mergeCaseFields } from '@/storage/mergeFields';
import { caseBackupFile } from './serialize';
import { makePhoto } from './fakeDrive';

/**
 * MEASUREMENT ONLY (docs/change-notes-sync-plan.md). Skipped unless CC_MEASURE=1:
 *   CC_MEASURE=1 CC_MEASURE_OUT=<file.json> npx vitest run src/features/drive/syncNotes.sizes.measure.test.ts
 *
 * It builds real cases with the app's own sample builder (all 15 specialties, English and Arabic), measures the case file as Drive and the instant mirror get it, and
 * measures what the same edits would weigh as FIELD-LEVEL CHANGE NOTES, using a small prototype of the note maker below (a plain JSON differ with keyed sets). The prototype
 * is NOT product code: it only exists to put honest numbers on the design.
 */

const ON = process.env.CC_MEASURE === '1';
vi.setConfig({ testTimeout: 120_000 });

/* ------------------------------ the prototype note maker ------------------------------ */

export interface Note {
  /** path */
  p: string;
  /** new value (absent for a removal) */
  v?: unknown;
  /** removal */
  x?: 1;
}
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const SKIP = new Set(['case.updatedAt', 'case.chipLog', 'case.dirty', 'savedAt']);

function keyOfItem(x: unknown): string | null {
  if (typeof x === 'string' || typeof x === 'number') return String(x);
  if (isObj(x) && typeof x.id === 'string') return x.id;
  if (isObj(x) && typeof x.text === 'string') return chipKey(x.text);
  return null;
}
/** An array whose items all have a key is a keyed set (add / remove one item); any other array is one value. */
function keyed(a: unknown[], b: unknown[]): boolean {
  const all = [...a, ...b];
  if (all.length === 0) return false;
  const keys = all.map(keyOfItem);
  return keys.every((k) => k !== null);
}
export function diffNotes(path: string, a: unknown, b: unknown, out: Note[] = []): Note[] {
  if (SKIP.has(path) || same(a, b)) return out;
  if (a === undefined) return out.push({ p: path, v: b }), out;
  if (b === undefined) return out.push({ p: path, x: 1 }), out;
  if (isObj(a) && isObj(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diffNotes(path ? `${path}.${k}` : k, a[k], b[k], out);
    return out;
  }
  if (Array.isArray(a) && Array.isArray(b) && keyed(a, b)) {
    const am = new Map(a.map((x) => [keyOfItem(x)!, x]));
    const bm = new Map(b.map((x) => [keyOfItem(x)!, x]));
    for (const [k, x] of bm) {
      const was = am.get(k);
      if (was === undefined) out.push({ p: `${path}[${k}]`, v: x });
      else if (!same(was, x)) diffNotes(`${path}[${k}]`, was, x, out);
    }
    for (const k of am.keys()) if (!bm.has(k)) out.push({ p: `${path}[${k}]`, x: 1 });
    return out;
  }
  out.push({ p: path, v: b });
  return out;
}

/** The thing that is diffed: exactly what a Drive case file holds. */
const fileOf = (c: CaseRecord, photos: PhotoRecord[]) => {
  const f = caseBackupFile(c, photos, 0) as unknown as Record<string, unknown>;
  return { case: f.case, photos: f.photos };
};

/* ------------------------------ sizes ------------------------------ */

const bytes = (s: string): number => Buffer.byteLength(s, 'utf8');
const gz = (s: string): number => gzipSync(Buffer.from(s, 'utf8')).length;
/** What one locked mirror message weighs on the line, in characters: the account box (342) + the locked frame (4 magic + 12 iv + 16 tag + 1 mark byte + the packed text) in base64url. */
const RSA_BOX = 342;
const lockedChars = (packedBytes: number): number => RSA_BOX + Math.ceil(((packedBytes + 1 + 4 + 12 + 16) * 4) / 3);
/** A packed text is gzip when that is smaller (as `pack` in mirror.ts). */
const packed = (s: string): number => Math.min(bytes(s), gz(s));

const photoMeta = (caseId: string, i: number, over: Partial<PhotoRecord> = {}): PhotoRecord =>
  makePhoto(caseId, i, {
    name: `IMG_${20260101 + i}_${1000 + i}.jpg`,
    category: ['extraoral', 'intraoral', 'radiograph', 'preop'][i % 4]!,
    autoCategory: 'intraoral',
    features: [0.4182736451, 2.1182736, 0.1827364, 0.0182736, 0.2918273, 0.3182736, 0.0918273, 0.2876543],
    w: 2560,
    h: 1920,
    mime: 'image/jpeg',
    hash: `a${i}`.padEnd(16, 'f'),
    driveSig: `${400_000 + i}:${30_000 + i}:2560x1920:image/jpeg`,
    ...over,
  });

interface Built {
  id: string;
  lang: 'en' | 'ar';
  c: CaseRecord;
  photos: PhotoRecord[];
  recipe: SampleRecipe;
}

async function buildAll(): Promise<Built[]> {
  const out: Built[] = [];
  const now = Date.UTC(2026, 9, 14);
  for (const id of SAMPLE_SPECIALTY_IDS) {
    const recipe = (await loadRecipe(id))!;
    for (const lang of ['en', 'ar'] as const) {
      const c = await buildSampleCase(recipe, { lang, now, untitled: (n) => `Stage ${n}` });
      c.id = `case-${id}`;
      c.syncId = '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e';
      delete c.sample; // a real case: the sample mark is not part of what is measured
      const photos = recipe.photos.map((p, i) => photoMeta(c.id, i, { name: p.name, category: p.cat, cover: !!p.cover }));
      out.push({ id, lang, c, photos, recipe });
    }
  }
  return out;
}

const q = (xs: number[], p: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
};

/** A deliberately heavy case built on the biggest sample: many photos (a third edited), extra stages with steps, the chip memory at its cap, many reasons. */
function makeLarge(base: Built): { c: CaseRecord; photos: PhotoRecord[] } {
  const c = structuredClone(base.c);
  const photos: PhotoRecord[] = [];
  for (let i = 0; i < 60; i++) {
    photos.push(
      photoMeta(c.id, i, i % 3 === 0 ? { orig: { size: 900_000 } as Blob, edit: { v: 1, rotate90: 1, flipH: false, straighten: 1.5, crop: { x: 0.05, y: 0.04, w: 0.9, h: 0.9 }, brightness: 8, contrast: 5, annotations: [{ kind: 'arrow', x1: 0.3, y1: 0.4, x2: 0.5, y2: 0.55, color: '#ff3b30' }] } as never } : {}),
    );
  }
  const j = (c.journey ??= { v: 1 }) as NonNullable<CaseRecord['journey']>;
  j.added = [];
  for (let s = 0; s < 4; s++) {
    j.added.push({ id: `x:st${s}`, specialty: 'ortho', title: `Added stage ${s + 1}`, steps: Array.from({ length: 8 }, (_, k) => ({ text: `Step ${s + 1}.${k + 1} with a realistic length wording`, hl: false })) } as never);
  }
  j.marks = {};
  for (const a of j.added) for (const t of a.steps.slice(0, 5)) j.marks[markKey(a.id, t.text)] = { s: 'done', at: Date.UTC(2026, 8, 1 + (a.steps.indexOf(t) % 20)) } as never;
  const born: Record<string, number> = {};
  const gone: Record<string, number> = {};
  for (let i = 0; i < 300; i++) {
    born[`s:0|step number ${i} of the long plan`] = Date.UTC(2026, 8, 1) + i * 1000;
    gone[`s:1|removed step ${i} of the long plan`] = Date.UTC(2026, 8, 2) + i * 1000;
  }
  const log = makeChipLog(born, gone);
  if (log) c.chipLog = log;
  for (let i = 0; i < 25; i++) c.justify[justifyKey('Treatment', `Value ${i}`)] = 'A reason for this treatment, written by the dentist in one or two sentences so it looks like real use.';
  c.beforeIds = photos.slice(0, 6).map((p) => p.id);
  c.afterIds = photos.slice(6, 12).map((p) => p.id);
  return { c, photos };
}

/* ------------------------------ edits ------------------------------ */

type Edit = { name: string; make: (b: Built) => { c: CaseRecord; photos: PhotoRecord[] } | null };

function firstStep(b: Built): { stageId: string; text: string } | null {
  const view = deriveJourney(b.c, BUILT_IN_SPECIALTIES[b.id]!);
  // the first step that is NOT done yet (a tick that really changes something)
  for (const stage of view.stages) for (const s of stage.steps) if (!b.c.journey?.marks?.[markKey(stage.id, s.text)]) return { stageId: stage.id, text: s.text };
  return null;
}

const EDITS: Edit[] = [
  {
    name: 'tick one step done',
    make: (b) => {
      const s = firstStep(b);
      if (!s) return null;
      const c = structuredClone(b.c);
      writeJourney(c, putMark(c.journey, markKey(s.stageId, s.text), { s: 'done', at: 1_800_000_000_000 }, 1_800_000_000_000));
      return { c, photos: b.photos };
    },
  },
  {
    name: 'type a chief complaint (45 characters)',
    make: (b) => {
      const c = structuredClone(b.c);
      c.patient = { ...c.patient, cc: 'Pain on chewing on the lower right side for a week' };
      return { c, photos: b.photos };
    },
  },
  {
    name: 'add one step chip + its memory',
    make: (b) => {
      const c = structuredClone(b.c);
      const slot = Object.keys(c.steps)[0] ?? '0';
      c.steps[slot] = [...(c.steps[slot] ?? []), { text: 'Review visit after two weeks', hl: false }];
      return { c, photos: b.photos };
    },
  },
  {
    name: 'remove one step (with its tick)',
    make: (b) => {
      const c = structuredClone(b.c);
      const slot = Object.keys(c.steps).find((k) => (c.steps[k] ?? []).length > 0);
      if (!slot) return null;
      const gone = c.steps[slot]![0]!;
      c.steps[slot] = c.steps[slot]!.slice(1);
      if (c.journey?.marks) delete c.journey.marks[markKey(phaseId(slot), gone.text)];
      return { c, photos: b.photos };
    },
  },
  {
    name: 'add one photo (details only; the picture travels the normal way)',
    make: (b) => {
      const photos = [...b.photos, photoMeta(b.c.id, 99)];
      const c = structuredClone(b.c);
      c.beforeIds = [...c.beforeIds, photos[photos.length - 1]!.id];
      return { c, photos };
    },
  },
  {
    name: 'choose a treatment at a tooth (plan line + step + reason + chart, the real chooser)',
    make: () => null, // filled in below, needs async
  },
  {
    name: 'move the case to the trash',
    make: (b) => {
      const c = structuredClone(b.c);
      c.deletedAt = 1_800_000_000_000;
      c.trashAct = { at: 1_800_000_000_000, on: true };
      return { c, photos: b.photos };
    },
  },
];

async function chooseTreatment(b: Built): Promise<{ c: CaseRecord; photos: PhotoRecord[] } | null> {
  const r = structuredClone(b.recipe);
  if (!r.treatments?.length) return null;
  const last = r.treatments[r.treatments.length - 1]!;
  r.treatments = r.treatments.slice(0, -1);
  r.done = (r.done ?? []).filter((d) => d.of !== last.item);
  try {
    const before = await buildSampleCase(r, { lang: b.lang, now: Date.UTC(2026, 9, 14), untitled: (n) => `Stage ${n}` });
    const full = await buildSampleCase(b.recipe, { lang: b.lang, now: Date.UTC(2026, 9, 14), untitled: (n) => `Stage ${n}` });
    // the "before" is the case without the last decision; the "after" is the case the recipe makes
    delete before.sample;
    delete full.sample;
    before.id = full.id = b.c.id;
    before.syncId = full.syncId = b.c.syncId;
    return { c: before, photos: b.photos, after: full } as never;
  } catch {
    return null;
  }
}

/* ------------------------------ the run ------------------------------ */

let dbs: CaseCaptureDB[] = [];
beforeEach(() => void vi.stubGlobal('crypto', webcrypto));
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const d of dbs) {
    d.close();
    await d.delete();
  }
  dbs = [];
});

describe.skipIf(!ON)('MEASURE: case file, mirror and change-note sizes', () => {
  it('measures', async () => {
    const result: Record<string, unknown> = {};
    const built = await buildAll();

    // 1. Size of a case file (what Drive gets, what the mirror locks)
    const rows = built.map((b) => {
      const json = JSON.stringify(caseBackupFile(b.c, b.photos, 0));
      const own = JSON.stringify(b.c);
      return { id: b.id, lang: b.lang, photos: b.photos.length, caseJsonBytes: bytes(own), fileBytes: bytes(json), fileGz: gz(json), lockedChars: lockedChars(packed(json)), photosBytes: bytes(JSON.stringify(caseBackupFile(b.c, b.photos, 0).photos)) };
    });
    const fileBytes = rows.map((r) => r.fileBytes);
    const fileGz = rows.map((r) => r.fileGz);
    const locked = rows.map((r) => r.lockedChars);
    result.sampleCases = {
      count: rows.length,
      fileBytes: { min: Math.min(...fileBytes), median: q(fileBytes, 0.5), p90: q(fileBytes, 0.9), max: Math.max(...fileBytes) },
      fileGz: { min: Math.min(...fileGz), median: q(fileGz, 0.5), p90: q(fileGz, 0.9), max: Math.max(...fileGz) },
      lockedMirrorChars: { min: Math.min(...locked), median: q(locked, 0.5), p90: q(locked, 0.9), max: Math.max(...locked) },
      perSpecialty: rows.map((r) => `${r.id}/${r.lang}: photos ${r.photos}, file ${r.fileBytes} B, gzip ${r.fileGz} B, mirror ${r.lockedChars} chars`),
    };

    // 2. A typical and a large case, in detail
    const typical = built.find((b) => b.id === 'ortho' && b.lang === 'en') ?? built[0]!;
    const biggest = [...built].sort((a, b) => bytes(JSON.stringify(caseBackupFile(b.c, b.photos, 0))) - bytes(JSON.stringify(caseBackupFile(a.c, a.photos, 0))))[0]!;
    const large = makeLarge(biggest);
    const largeJson = JSON.stringify(caseBackupFile(large.c, large.photos, 0));
    result.large = {
      builtOn: biggest.id,
      photos: large.photos.length,
      fileBytes: bytes(largeJson),
      fileGz: gz(largeJson),
      lockedChars: lockedChars(packed(largeJson)),
      chunks: Math.ceil(lockedChars(packed(largeJson)) / 240_000),
      chipLogBytes: bytes(JSON.stringify(large.c.chipLog ?? {})),
      photosBytes: bytes(JSON.stringify(caseBackupFile(large.c, large.photos, 0).photos)),
    };
    // sections of a typical file
    const tj = caseBackupFile(typical.c, typical.photos, 0) as unknown as { case: Record<string, unknown>; photos: unknown[] };
    result.typicalSections = {
      id: typical.id,
      total: bytes(JSON.stringify(tj)),
      bySection: Object.fromEntries(Object.entries(tj.case).map(([k, v]) => [k, bytes(JSON.stringify(v))]).sort((a, b) => (b[1] as number) - (a[1] as number)).slice(0, 12)),
      photos: bytes(JSON.stringify(tj.photos)),
    };

    // 3. Edits as field-level notes
    const editRows: unknown[] = [];
    for (const target of [{ label: 'typical (ortho sample)', b: typical, big: false }, { label: 'large (60 photos, memory at cap)', b: { ...biggest, c: large.c, photos: large.photos }, big: true }]) {
      for (const e of EDITS) {
        // (the treatment chooser is rebuilt from the recipe, so it is measured on the sample-sized case only)
        if (e.name.startsWith('choose a treatment') && target.big) continue;
        let before = { c: target.b.c, photos: target.b.photos };
        let after: { c: CaseRecord; photos: PhotoRecord[] } | null;
        if (e.name.startsWith('choose a treatment')) {
          const r = (await chooseTreatment(target.b)) as unknown as { c: CaseRecord; photos: PhotoRecord[]; after: CaseRecord } | null;
          if (!r) continue;
          before = { c: r.c, photos: r.photos };
          after = { c: r.after, photos: r.photos };
        } else {
          after = e.make(target.b);
        }
        if (!after) continue;
        const notes = diffNotes('', fileOf(before.c, before.photos), fileOf(after.c, after.photos));
        const withClock = (n: Note) => ({ ...n, t: [1_800_000_000_000, 1] });
        const body = JSON.stringify({ c: target.b.c.syncId, d: 'devA0000001', n: notes.map(withClock) });
        const compact = JSON.stringify(notes);
        const fullBefore = JSON.stringify(caseBackupFile(before.c, before.photos, 0));
        const fullAfter = JSON.stringify(caseBackupFile(after.c, after.photos, 0));
        editRows.push({
          case: target.label,
          edit: e.name,
          notes: notes.length,
          noteBytesCompact: bytes(compact),
          noteBytesWithClockAndHeader: bytes(body),
          noteGz: gz(body),
          lockedChars: lockedChars(packed(body)),
          fullFileBytes: bytes(fullAfter),
          mirrorLockedCharsToday: lockedChars(packed(fullAfter)),
          ratioBytes: Math.round((bytes(fullAfter) / bytes(body)) * 10) / 10,
          ratioWire: Math.round((lockedChars(packed(fullAfter)) / lockedChars(packed(body))) * 10) / 10,
          samplePaths: notes.slice(0, 6).map((n) => n.p),
        });
        void fullBefore;
      }
    }
    result.edits = editRows;

    // 4. A burst: ten ticks in five seconds as one batch vs ten whole-case messages
    {
      let cur = structuredClone(typical.c);
      const all: Note[] = [];
      const view = deriveJourney(cur, BUILT_IN_SPECIALTIES[typical.id]!);
      const steps = view.stages.flatMap((s) => s.steps.map((x) => ({ stageId: s.id, text: x.text }))).slice(0, 10);
      for (const s of steps) {
        const next = structuredClone(cur);
        writeJourney(next, putMark(next.journey, markKey(s.stageId, s.text), { s: 'done', at: 1_800_000_000_000 }, 1_800_000_000_000));
        all.push(...diffNotes('', fileOf(cur, typical.photos), fileOf(next, typical.photos)));
        cur = next;
      }
      const body = JSON.stringify({ c: typical.c.syncId, d: 'devA0000001', n: all.map((n) => ({ ...n, t: [1_800_000_000_000, 1] })) });
      result.burst10 = { ticks: steps.length, notes: all.length, batchBytes: bytes(body), batchLockedChars: lockedChars(packed(body)), tenWholeCaseMirrorsChars: 10 * lockedChars(packed(JSON.stringify(caseBackupFile(cur, typical.photos, 0)))) };
    }

    // 5. A note's id and clock
    result.clock = {
      hlcStringExample: '1800000000000-0001-devA0000001',
      hlcStringChars: '1800000000000-0001-devA0000001'.length,
      hlcPairExample: '[1800000000000,1]',
      rsaBoxChars: RSA_BOX,
      note: 'every mirror message pays the 342-character account box once; a batch of notes pays it once',
    };

    // 6. VERIFY the locked size with the real mirror (real RSA + AES + gzip) for the typical case and the large one
    const clock = makeClock();
    const line = makeLine();
    const key = await makeAccountKey();
    const mk = async (id: string) => {
      const db = new CaseCaptureDB(`sizes-measure-${id}-${Date.now()}`);
      await db.open();
      dbs.push(db);
      const mirror = createMirror({
        getDb: () => db,
        now: clock.now,
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
        deviceId: async () => id,
        ...key,
        sendFrame: (frame) => line.send(id, frame),
        apply: async (file) => ({ result: 'applied' as const, savedAt: file.case.updatedAt }),
        askDrive: () => undefined,
        store: createMirrorStore(),
      });
      line.join({ id, receive: (m) => mirror.receive(m), idle: () => mirror.idle() });
      mirror.setLine(true, true);
      return { db, mirror };
    };
    const a = await mk('devA0000001');
    await mk('devB0000001');
    const verify: Record<string, unknown> = {};
    for (const [label, tgt] of [['typical', { c: typical.c, photos: typical.photos }], ['large', large]] as const) {
      line.frames.length = 0;
      const tStart = performance.now();
      const c = { ...structuredClone(tgt.c), id: `v-${label}`, updatedAt: 3_000, driveSyncedAt: 1_000 };
      await a.db.cases.put(c);
      for (const p of tgt.photos.slice(0, 60)) await a.db.photos.put({ ...p, id: `v-${label}-${p.id}`, caseId: c.id });
      await clock.advance(MIRROR_GAP_MS + 1);
      a.mirror.afterSave(c.id);
      await clock.advance(0);
      await line.idle();
      const wallMs = Math.round(performance.now() - tStart);
      verify[label] = { wallMsSendLockRelayOpenApply: wallMs, frames: line.frames.length, frameChars: line.frames.map((f) => f.length), boxChars: line.frames.map((f) => (JSON.parse(f) as { box: string }).box.length), predictedChars: lockedChars(packed(JSON.stringify({ ...caseBackupFile(c, (await a.db.photos.where('caseId').equals(c.id).toArray()), 0), mirrorBase: 1000 }))) };
    }
    result.mirrorVerified = verify;

    // 7. CPU cost on THIS machine (a desktop; a tablet is several times slower): the whole-case merge, and the work of reading / writing a whole case file
    const timeIt = (fn: () => void, n: number): number => {
      const t0 = performance.now();
      for (let i = 0; i < n; i++) fn();
      return Math.round(((performance.now() - t0) / n) * 1000) / 1000;
    };
    const cpu: Record<string, unknown> = {};
    for (const [label, tgt] of [['typical', { c: typical.c, photos: typical.photos }], ['large', large]] as const) {
      const other = structuredClone(tgt.c);
      other.patient = { ...other.patient, cc: 'changed elsewhere' };
      other.updatedAt = tgt.c.updatedAt + 5;
      const json = JSON.stringify(caseBackupFile(tgt.c, tgt.photos, 0));
      cpu[label] = {
        mergeCaseFieldsMs: timeIt(() => void mergeCaseFields(other, tgt.c), 100),
        jsonStringifyMs: timeIt(() => void JSON.stringify(caseBackupFile(tgt.c, tgt.photos, 0)), 100),
        jsonParseMs: timeIt(() => void JSON.parse(json), 100),
        gzipMs: timeIt(() => void gzipSync(Buffer.from(json)), 100),
        applyOneNoteMs: timeIt(() => {
          const c = structuredClone(tgt.c);
          c.patient.cc = 'x';
        }, 100),
      };
    }
    result.cpuThisMachine = cpu;

    const out = JSON.stringify(result, null, 2);
    if (process.env.CC_MEASURE_OUT) writeFileSync(process.env.CC_MEASURE_OUT, out);
    console.log(out);
  });
});
