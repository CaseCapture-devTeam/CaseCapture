import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { syncEventSchema } from '@casecapture/shared';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { blankCase, deleteCasesForever, duplicateCase, trashCase } from '@/features/cases/repo';
import type { CaseRecord } from '@/domain/types';

/**
 * A sample is never a free ride and never pollutes anything: it stays on this device. These tests stand at each doorway that sends a case anywhere (Google Drive, the instant
 * mirror, usage events, deletion notes, the balance, a backup file) and check the sample does not go through; the last section keeps the first-load graph small.
 */

vi.mock('@/features/live/caseSignal', async (orig) => ({ ...(await orig<typeof import('@/features/live/caseSignal')>()), signalCase: vi.fn() }));
vi.mock('@/features/sync/onlineCharge', async (orig) => ({ ...(await orig<typeof import('@/features/sync/onlineCharge')>()), authoriseCharge: vi.fn(), authoriseExport: vi.fn() }));
vi.setConfig({ testTimeout: 30000 });

const SAMPLE = { v: 1 as const, at: 1_700_000_000_000, story: 'ortho' };
const ortho = BUILT_IN_SPECIALTIES.ortho!;
const mine = (): CaseRecord => ({ ...blankCase(ortho), patient: { name: 'Real Patient', age: '9', dob: '', gender: '', cc: '', fileNo: '' } });
const sample = (): CaseRecord => ({ ...blankCase(ortho), sample: SAMPLE, patient: { name: 'Sample Patient', age: '14', dob: '', gender: '', cc: '', fileNo: '' } });

let user = '';
let n = 0;
beforeEach(async () => {
  user = `sample-guards-${++n}`;
  await openUserDb(user);
  vi.clearAllMocks();
});
afterEach(async () => {
  closeUserDb();
  await deleteUserDb(user);
});

const queued = async () => (await db.outbox.toArray()).map((e) => ({ type: e.type, data: e.data as Record<string, unknown> }));

describe('usage events', () => {
  it('say nothing about a sample: not created, not deleted, not exported, no status change, no clinical record, no journey mark', async () => {
    const e = await import('@/features/sync/caseEvents');
    const s = sample();
    await db.cases.put(s);
    await e.trackCaseCreated(s);
    await e.trackCaseDeleted(s);
    await e.trackStatusChanged(s, 'active');
    await e.trackCaseExported(s, { formats: ['pptx'], slideCount: 12, photoCount: 6 });
    // events that know only the case's id read the saved copy
    await e.trackClinicalWidget({ id: s.id, specialty: 'ortho' }, 'ceph');
    await e.trackJourneyMark({ id: s.id, specialty: 'ortho' });
    await e.trackJourneyStepPhoto({ id: s.id, specialty: 'ortho' });
    expect(await queued()).toEqual([]);
  });

  it('still say it about a real case (the guard is not a switch-off)', async () => {
    const e = await import('@/features/sync/caseEvents');
    const c = mine();
    await db.cases.put(c);
    await e.trackCaseCreated(c);
    await e.trackClinicalWidget({ id: c.id, specialty: 'ortho' }, 'ceph');
    expect((await queued()).map((x) => x.type).sort()).toEqual(['case_created', 'feature_used']);
  });

  it('the sample has its own two events: the specialty only, no case, no text, and the shared schema accepts them', async () => {
    const { trackFeature } = await import('@/features/sync/caseEvents');
    await trackFeature('sample_case_open', 'endo');
    await trackFeature('sample_case_export', 'endo');
    const rows = await db.outbox.toArray();
    expect(rows.map((r) => (r.data as { feature: string }).feature).sort()).toEqual(['sample_case_export', 'sample_case_open']);
    for (const r of rows) {
      expect(r.data).toEqual({ feature: expect.stringMatching(/^sample_case_/), specialty: 'endo' });
      expect(syncEventSchema.safeParse({ id: r.id, type: r.type, at: r.at, data: r.data }).success).toBe(true);
    }
  });
});

describe('Google Drive backup', () => {
  it('a sample and its pictures never wait to be backed up; a real case does', async () => {
    const { readUnsent } = await import('@/features/drive/waiting');
    const a = mine();
    const s = sample();
    await db.cases.bulkPut([a, s]);
    const photo = (id: string, caseId: string) => ({ id, caseId, name: `${id}.jpg`, category: 'intraoral', order: 0, cover: false, w: 10, h: 10, blob: new Blob(['x']), thumb: new Blob(['x']), mime: 'image/jpeg', createdAt: 5, updatedAt: 5 });
    await db.photos.bulkPut([photo('pa', a.id), photo('ps', s.id)]);
    const waiting = await readUnsent(db, new Set());
    expect(waiting.caseIds).toEqual([a.id]);
    expect(waiting.photoIds).toEqual(['pa']);
  });
});

describe('the backup file', () => {
  it('leaves the sample out (cases, saved versions, pictures)', async () => {
    const { exportBackup } = await import('@/storage/backup');
    const a = mine();
    const s = sample();
    await db.cases.bulkPut([a, s]);
    // (the test database keeps pictures as plain bytes)
    const bytes = (...n: number[]) => new Uint8Array(n) as unknown as Blob;
    const photo = (id: string, caseId: string) => ({ id, caseId, name: `${id}.jpg`, category: 'intraoral', order: 0, cover: false, w: 10, h: 10, blob: bytes(1, 2, 3), thumb: bytes(9), mime: 'image/jpeg', createdAt: 5, updatedAt: 5 });
    await db.photos.bulkPut([photo('pa', a.id), photo('ps', s.id)]);
    const { default: JSZip } = await import('jszip');
    const blob = await exportBackup({});
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const cases = JSON.parse(await zip.file('cases.json')!.async('string')) as CaseRecord[];
    expect(cases.map((c) => c.id)).toEqual([a.id]);
    expect(Object.keys(zip.files).filter((f) => f.startsWith('photos/ps'))).toEqual([]);
    expect(Object.keys(zip.files).some((f) => f.startsWith('photos/pa'))).toBe(true);
  });
});

describe('deleting, trashing and copying', () => {
  it('trashing and deleting a sample tell no other device and leave no deletion note', async () => {
    const { signalCase } = await import('@/features/live/caseSignal');
    const s = sample();
    const a = mine();
    await db.cases.bulkPut([s, a]);
    await trashCase(s.id);
    expect((await db.cases.get(s.id))?.deletedAt).toBeTruthy();
    await deleteCasesForever([s.id]);
    expect(await db.cases.get(s.id)).toBeUndefined();
    expect(await db.tombstones.count()).toBe(0);
    expect(signalCase).not.toHaveBeenCalled();
    expect(await queued()).toEqual([]);
    // a real case does tell them
    await deleteCasesForever([a.id]);
    expect(signalCase).toHaveBeenCalledTimes(1);
    expect(await db.tombstones.count()).toBeGreaterThan(0);
  });

  it('a copy of a sample is a sample: it keeps the mark, and costs and announces nothing', async () => {
    const { duplicateGated } = await import('@/features/sync/gate');
    const { authoriseCharge } = await import('@/features/sync/onlineCharge');
    const s = sample();
    await db.cases.put(s);
    const id = await duplicateGated(s.id, false);
    expect(id).toBeTruthy();
    const copy = (await db.cases.get(id!))!;
    expect(copy.sample).toEqual(SAMPLE);
    expect(copy.countedAt ?? null).toBeNull();
    expect(authoriseCharge).not.toHaveBeenCalled();
    expect(await queued()).toEqual([]);
    // "use as template" keeps the mark too
    const t = await duplicateCase(s.id, true);
    expect((await db.cases.get(t!))?.sample).toEqual(SAMPLE);
  });
});

/* ------------------------------ the first-load graph, and the list of doorways ------------------------------ */

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.(test|testkit|try\.test)\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}
const root = join(__dirname, '..', '..'); // apps/web/src
const files = sources(root);
const rel = (f: string) => relative(root, f).replace(/\\/g, '/');
const read = (f: string) => readFileSync(join(root, f), 'utf8');

describe('the first-load graph', () => {
  /** What the rest of the app may import from the sample, statically: small pieces only (the flag, the words, the card, the banner, the notes). */
  const LIGHT = ['flag', 'i18n', 'SampleCard', 'homeRules', 'SampleBanner', 'bannerRules', 'cue', 'SampleNote', 'SampleBlocked', 'SampleLink', 'recipes'];
  const HEAVY = ['build', 'install', 'preview', 'art', 'artInput', 'recipe'];

  it('the rest of the app imports only the light pieces of the sample statically; the recipes, the drawing kit and the builder are loaded on demand', () => {
    const offenders: string[] = [];
    for (const f of files) {
      if (rel(f).startsWith('features/sample/')) continue;
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s*['"]@\/features\/sample\/([A-Za-z0-9/]+)['"]/g)) {
        const piece = m[1]!.split('/')[0]!;
        if (!LIGHT.includes(piece)) offenders.push(`${rel(f)} imports ${m[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the light pieces themselves never import the heavy ones statically (a lazy import() is how they are reached)', () => {
    const offenders: string[] = [];
    for (const piece of LIGHT) {
      const file = piece === 'recipes' ? 'features/sample/recipes/index.ts' : files.map(rel).find((f) => f === `features/sample/${piece}.ts` || f === `features/sample/${piece}.tsx`);
      expect(file, piece).toBeTruthy();
      const text = read(file!);
      for (const m of text.matchAll(/^\s*import\s(?!type\b)[^;]*?from\s*['"]((?:\.\.?\/)[^'"]*)['"]/gm)) {
        const target = m[1]!.replace(/^\.\.?\//, '').split('/')[0]!;
        if (HEAVY.includes(target)) offenders.push(`${file} imports ${m[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the Home card and the New case list reach the builder through import() only', () => {
    expect(read('features/sample/SampleCard.tsx')).toMatch(/import\('\.\/install'\)/);
    expect(read('features/sample/SampleCard.tsx')).toMatch(/import\('\.\/preview'\)/);
    expect(read('features/cases/newCase.tsx')).toMatch(/import\('@\/features\/sample\/install'\)/);
    expect(read('features/cases/editor/CaseMenu.tsx')).toMatch(/import\('@\/features\/sample\/install'\)/);
  });
});

describe('every doorway that sends a case anywhere asks whether it is the sample', () => {
  /** file -> what it guards. A new file that reads every case and sends it somewhere belongs here (or has a reason not to). */
  const DOORWAYS: Record<string, string> = {
    'features/drive/waiting.ts': 'Google Drive: what is waiting to be backed up',
    'features/drive/engine.ts': 'Google Drive: the upload of one case',
    'features/live/mirror.ts': 'the instant mirror: sending a case to the dentist’s other devices',
    'app/stores.ts': 'the editor’s save tells the mirror',
    'features/cases/repo.ts': 'trash and deletion signals, deletion notes, announcements of a copy',
    'features/sync/caseEvents.ts': 'every usage event about a case',
    'features/sync/gate.ts': 'a copy costs no case',
    'storage/backup.ts': 'the backup file',
    'features/cases/editor/ExportStep.tsx': 'the export: no charge, no counters, no Drive, marked files',
    'features/caseVideo/studio/useVideoStudio.ts': 'the case video: free for a sample, no charge, no event, marked SAMPLE',
    'features/export/generate.ts': 'every file made for a sample is marked and named Sample',
    'features/export/pptx/deck.ts': 'the SAMPLE mark on every slide',
    'features/export/html/index.ts': 'the SAMPLE mark on every page',
    'features/team/InviteDialog.tsx': 'inviting a colleague',
    'features/patientPage/ui.tsx': 'the patient page',
    'features/cases/editor/CaseMenu.tsx': 'share, reset, no Drive items',
    'features/dashboard/Dashboard.tsx': 'Home: no counter, list or "continue" line counts it',
    'features/subscription/TrackCards.tsx': 'the plan advice counts real cases only',
    'features/templates/usage.ts': 'what a template learns from cases',
    'features/specialties/widgets/teeth/usage.ts': 'what the tooth chart learns from cases',
    'features/cases/newCase.tsx': 'the "last case" suggestions and the last look used',
  };
  for (const [file, why] of Object.entries(DOORWAYS)) {
    it(`${file}: ${why}`, () => {
      expect(read(file), file).toMatch(/\bisSample(Id)?\b|\bsampleMark\b/);
    });
  }

  it('the real export path never runs for a sample: its own short path comes before the credit check', () => {
    const text = read('features/cases/editor/ExportStep.tsx');
    const sampleAt = text.indexOf('await exportSample(exportPhotos)');
    const chargeAt = text.indexOf('await evaluateExport(');
    expect(sampleAt).toBeGreaterThan(0);
    expect(chargeAt).toBeGreaterThan(sampleAt);
    // the sample's path counts nothing: no charge, no export mark, no celebration, no Drive, no learning
    const body = text.slice(text.indexOf('const exportSample'), text.indexOf('const handleGenerate'));
    for (const word of ['authoriseExport', 'evaluateExport', 'trackCaseExported', 'celebrateExport', 'driveExport', 'exportedAt', 'learnCase', 'snapshot(']) expect(body, word).not.toContain(word);
    expect(body).toContain("trackFeature('sample_case_export'");
  });
});
