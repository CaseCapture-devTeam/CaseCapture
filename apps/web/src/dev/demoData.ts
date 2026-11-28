/**
 * DEV ONLY: the local demo filler for THIS device. Loaded by `main.tsx` only when `import.meta.env.DEV` is true, so a production build never contains it.
 *
 *   window.__ccDemoFill()   make the made-up demo cases of `demoCatalog.json` (14 cases over the last 3 months, drawn pictures, steps ticked on their visit days), then their
 *                           patient pages, shared links and one team case through the app's own services (so the charges, keys and uploads are the real ones, on the LOCAL server)
 *   window.__ccDemoClear()  take every demo case off this device again (cases, photos, saved versions, link keys, deletion notes): nothing else is touched
 *
 * Every demo case has the id `demo` + 8 digits and the anonymous id `de000000-0000-4000-8000-<12 digits>`; the local server script (`apps/api/src/scripts/demoSeed.ts`) knows the same
 * catalogue and fills the server side (answers, visits, notifications, wallet, ...). The patients are made up; the pictures are the sample drawings.
 */
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import catalog from './demoCatalog.json';

interface DemoCase {
  n: number;
  specialty: string;
  name: string;
  age: string;
  gender: 'Male' | 'Female';
  status: CaseRecord['status'];
  created: number;
  visits: number[];
  exported?: number;
  page?: boolean;
  share?: boolean;
  team?: boolean;
  nextVisitIn?: number;
}

const DAY = 86_400_000;
const CASES = catalog.cases as DemoCase[];
export const demoCaseId = (n: number): string => `${catalog.idPrefix}${String(n).padStart(8, '0')}`;
export const demoSyncId = (n: number): string => `${catalog.syncPrefix}${String(n).padStart(12, '0')}`;
export const isDemoCaseId = (id: string): boolean => /^demo\d{8}$/.test(id);

/** Local noon of the day `daysAgo` days before today (a time that reads as a normal clinic day). */
function dayAt(daysAgo: number, hour = 12, minute = 0): number {
  const d = new Date();
  d.setHours(hour, minute, 0, 0);
  return d.getTime() - daysAgo * DAY;
}
const ymd = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

interface FillReport {
  cases: number;
  photos: number;
  pages: number;
  links: number;
  team: number;
  portfolioReady: number;
  problems: string[];
}

/** When a demo case was last touched: its last tick, or its export, never "now". */
function touchedAt(d: DemoCase): number {
  return Math.min(Date.now() - 60_000, Math.max(dayAt(d.created, 10, 15 + d.n), ...d.visits.map((v) => dayAt(v, 14)), d.exported !== undefined ? dayAt(d.exported, 20, 30) : 0));
}

async function buildOne(d: DemoCase, report: FillReport): Promise<CaseRecord | null> {
  const [{ db }, { loadRecipe }, build, repo, journey, stores, session, content, access, catalogMod, photos, phases, art, render, artInput, text, i18n] = await Promise.all([
    import('@/storage/db'),
    import('@/features/sample/recipes'),
    import('@/features/sample/build'),
    import('@/features/cases/repo'),
    import('@/features/cases/journey'),
    import('@/app/stores'),
    import('@/features/auth/session'),
    import('@/features/content/store'),
    import('@/features/content/access'),
    import('@/features/specialties/catalog'),
    import('@/features/photos/service'),
    import('@/features/photos/phase/phases'),
    import('@/features/sample/art'),
    import('@/features/sample/art/render'),
    import('@/features/sample/artInput'),
    import('@/lib/text'),
    import('@/i18n'),
  ]);
  const base = await loadRecipe(d.specialty);
  if (!base) {
    report.problems.push(`no recipe for ${d.specialty}`);
    return null;
  }
  const recipe = { ...base, patient: { ...base.patient, name: { en: d.name, ar: d.name }, age: d.age, gender: d.gender } };
  const createdAt = dayAt(d.created, 10, 15 + d.n);
  const lang = 'en' as const;
  const output = { ...repo.DEFAULT_OUTPUT, ...access.newCaseOutput(content.useContent.getState().doc, access.planCodeOf(session.useSession.getState().licence)) };
  const c = await build.buildSampleCase(recipe, {
    lang,
    now: createdAt,
    doctor: text.pickDoctorName(stores.useSettings.getState().doctor, session.useSession.getState().user?.name),
    output,
    untitled: (n: number) => i18n.default.t('journey.untitled', { n, lng: lang }),
  });
  delete c.sample;
  c.id = demoCaseId(d.n);
  c.syncId = demoSyncId(d.n);
  c.status = d.status;
  c.createdAt = createdAt;
  c.output = { ...c.output, formats: ['pptx', 'pdf', 'html'] };

  // The progress: every step of a finished case done on its visit days; part of the steps of a case under way; nothing on a draft.
  const sp = build.standardSpecialty(d.specialty);
  const j = { ...(c.journey ?? { v: 1 as const }) };
  delete j.marks;
  delete j.cleared;
  delete j.nextVisit;
  journey.writeJourney(c, j);
  const steps = journey.deriveJourney(c, sp).stages.flatMap((s) => s.steps.map((st) => ({ stageId: s.id, text: st.text })));
  const visits = [...d.visits].sort((a, b) => b - a);
  const share = d.status === 'completed' ? 1 : d.status === 'draft' ? 0 : d.status === 'archived' ? 0.25 : Math.min(0.7, visits.length / (visits.length + 2));
  const doneCount = visits.length ? Math.round(steps.length * share) : 0;
  for (let i = 0; i < doneCount; i++) {
    const v = visits[Math.min(visits.length - 1, Math.floor((i * visits.length) / Math.max(1, doneCount)))]!;
    const at = dayAt(v, 11 + (i % 5), 10 * (i % 6));
    journey.writeJourney(c, journey.putMark(c.journey, journey.markKey(steps[i]!.stageId, steps[i]!.text), { s: 'done', at }, at));
  }
  if (d.nextVisitIn !== undefined) journey.writeJourney(c, journey.setNextVisit(c.journey, ymd(dayAt(-d.nextVisitIn))));

  if (d.exported !== undefined) {
    const at = dayAt(d.exported, 20, 30);
    c.exportedAt = at;
    c.countedAt = at;
    c.sharedAt = at;
    c.charge = { cycle: 1, chargedAt: at, photoHashes: [] };
  } else {
    c.exportedAt = null;
    c.countedAt = null;
  }
  await repo.saveCase(c);

  // The pictures: the sample drawings, through the normal photo pipeline, placed at the start, a visit, or the final records.
  const cats = catalogMod.photoCategoriesFor(sp);
  const made: Array<{ spec: (typeof recipe.photos)[number]; photo: Pick<PhotoRecord, 'id' | 'category'> }> = [];
  const firstVisit = visits[0] ?? d.created;
  const midVisit = visits[Math.floor(visits.length / 2)] ?? firstVisit;
  const lastVisit = visits[visits.length - 1] ?? firstVisit;
  for (const spec of recipe.photos) {
    // a case under way has no final pictures yet; a draft has only its first records
    if (spec.phase === 'after' && d.status !== 'completed') continue;
    if (spec.phase !== 'before' && d.status === 'draft') continue;
    const blob = await render.rasterize(art.drawing(spec.kind, spec.phase, artInput.artInputOfRecipe(recipe, spec), lang), { type: 'image/jpeg', quality: 0.88 });
    const [rec] = await photos.addPhotos(c.id, c.specialty, cats, [new File([blob], spec.name, { type: 'image/jpeg' })], undefined, { category: spec.cat });
    if (!rec) continue;
    const takenAt = spec.phase === 'before' ? dayAt(firstVisit, 10, 40) : spec.phase === 'after' ? dayAt(lastVisit, 13, 5) : dayAt(midVisit, 12, 20);
    const place = spec.phase === 'before' ? { phase: 's' as const } : spec.phase === 'after' ? { phase: 'f' as const } : { phase: 'd' as const, visit: phases.visitIdOfDay(phases.dayKey(takenAt)) };
    await photos.placePhotos([{ id: rec.id, place }]);
    if (spec.cover) await photos.setPhotoCover(rec.id, true);
    await db.photos.update(rec.id, { takenAt, createdAt: takenAt });
    made.push({ spec, photo: { id: rec.id, category: rec.category } });
    report.photos++;
  }
  const saved = (await db.cases.get(c.id)) ?? c;
  await repo.saveCase(build.linkSamplePhotos(saved, made));
  // When the case was last touched: its last tick, or its export, never "now".
  await db.cases.update(c.id, { updatedAt: touchedAt(d) });
  report.cases++;
  return (await db.cases.get(c.id)) ?? null;
}

async function checkPortfolio(c: CaseRecord): Promise<string | null> {
  const [{ portfolioEligibility }, { getSpecialty }, { BUILTIN_TREE }, { db }] = await Promise.all([
    import('@/features/portfolio/eligibility'),
    import('@/app/stores'),
    import('@/features/specialties/widgets/teeth/builtinTree'),
    import('@/storage/db'),
  ]);
  const photos = await db.photos.where('caseId').equals(c.id).toArray();
  const e = portfolioEligibility(c, getSpecialty(c.specialty), BUILTIN_TREE, photos);
  return e.ready ? null : e.reason.kind;
}

async function makePage(c: CaseRecord, d: DemoCase): Promise<void> {
  const [{ createOrUpdate, loadPagePhotos }, { selectablePhotos, pairOf }, { db }, { getSpecialty }] = await Promise.all([
    import('@/features/patientPage/service'),
    import('@/features/patientPage/photos'),
    import('@/storage/db'),
    import('@/app/stores'),
  ]);
  const all = await db.photos.where('caseId').equals(c.id).toArray();
  const pair = pairOf(c, getSpecialty(c.specialty), all);
  const picked = [...new Set([pair.before, pair.after, ...selectablePhotos(c, all).filter((p) => p.cover).map((p) => p.id)].filter((x): x is string => !!x))].slice(0, 6);
  const photos = await loadPagePhotos(c.id, all.map((p) => p.id));
  await createOrUpdate(c, { photoIds: picked, showName: true, say: { en: {}, ar: {} }, photos });
  // The page was made on the case's first visit (the server row is dated by the server script).
  const now = await db.cases.get(c.id);
  if (now?.patientPage) {
    const at = dayAt([...d.visits].sort((a, b) => b - a)[0] ?? d.created, 15, 0);
    await db.cases.update(c.id, { patientPage: { ...now.patientPage, createdAt: at } });
  }
}

async function makeShare(c: CaseRecord): Promise<void> {
  const [build, crypto, known, charge, api, store, extras, signature, { listPhotos }, { getSpecialty }] = await Promise.all([
    import('@/features/share/build'),
    import('@/features/share/crypto'),
    import('@/features/share/known'),
    import('@/features/share/charge'),
    import('@/features/share/api'),
    import('@/features/share/store'),
    import('@/features/share/buildExtras'),
    import('@/features/share/signature'),
    import('@/features/cases/repo'),
    import('@/app/stores'),
  ]);
  const sp = getSpecialty(c.specialty);
  const photos = await listPhotos(c.id);
  const builtAt = Date.now();
  const built = await build.buildShareHtml(c, sp, photos, { hidePatient: true, scope: 'full', ...extras.shareBuildExtras('en', true) });
  const { key, keyB64 } = await crypto.generateKey();
  const bytes = await crypto.encryptHtml(built.html, key);
  const { caseRef, keyBox } = await known.caseAndBox(c, keyB64);
  const paid = await charge.ensureShareCharged(c, photos);
  if (!paid.ok) throw new Error(`share charge: ${paid.why}`);
  const dto = await api.createShare(bytes, { caseRef, keyBox, scope: 'full', hidePatient: true, replace: true });
  await store.rememberShare({ shareId: dto.id, caseId: c.id, key: keyB64, hidePatient: true, scope: 'full', createdAt: dto.createdAt, diesAt: dto.diesAt, sharedAt: builtAt, sharedSig: signature.caseSignature(c, photos), ...(built.card ? { card: true as const } : {}) });
}

async function makeTeam(c: CaseRecord): Promise<void> {
  const { share } = await import('@/features/team/lead/share');
  await share(c.id, { showPatient: false, allowExport: true });
}

async function step(label: string, report: FillReport, run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return true;
  } catch (e) {
    report.problems.push(`${label}: ${e instanceof Error ? e.message || e.name : String(e)}`);
    return false;
  }
}

/** Fill this device with the demo cases (refuses when demo cases are already here: clear first). */
export async function demoFill(opts: { pages?: boolean; links?: boolean; team?: boolean } = {}): Promise<FillReport> {
  const { db } = await import('@/storage/db');
  const have = await db.cases.filter((c) => isDemoCaseId(c.id)).count();
  if (have > 0) throw new Error(`${have} demo cases are already on this device: run __ccDemoClear() first`);
  const report: FillReport = { cases: 0, photos: 0, pages: 0, links: 0, team: 0, portfolioReady: 0, problems: [] };
  const built: Array<{ d: DemoCase; c: CaseRecord }> = [];
  for (const d of CASES) {
    const ok = await step(`case ${d.n} (${d.specialty})`, report, async () => {
      const c = await buildOne(d, report);
      if (c) built.push({ d, c });
    });
    if (!ok) continue;
  }
  for (const { d, c } of built) {
    if (d.status !== 'completed') continue;
    const why = await checkPortfolio(c);
    if (why) report.problems.push(`case ${d.n} not ready for the portfolio: ${why}`);
    else report.portfolioReady++;
  }
  for (const { d, c } of built) {
    const fresh = () => db.cases.get(c.id).then((x) => x ?? c);
    if (d.page && opts.pages !== false && (await step(`page ${d.n}`, report, async () => makePage(await fresh(), d)))) report.pages++;
    if (d.share && opts.links !== false && (await step(`link ${d.n}`, report, async () => makeShare(await fresh())))) report.links++;
    if (d.team && opts.team !== false && (await step(`team ${d.n}`, report, async () => makeTeam(await fresh())))) report.team++;
    // making the page, the link or the team copy saved the case: it keeps the date it was really last worked on
    await db.cases.update(c.id, { updatedAt: touchedAt(d) });
  }
  return report;
}

/** Take every demo case off this device (and only those). Server rows are cleared by `npm run demo:clear -w @casecapture/api`. */
export async function demoClear(): Promise<{ cases: number; photos: number }> {
  const [{ db }, { dropTiny }, { dropKept }, store] = await Promise.all([import('@/storage/db'), import('@/features/photos/tinyStore'), import('@/features/export/kept'), import('@/features/share/store')]);
  const ids = (await db.cases.filter((c) => isDemoCaseId(c.id)).primaryKeys()) as string[];
  const photoIds = ids.length ? ((await db.photos.where('caseId').anyOf(ids).primaryKeys()) as string[]) : [];
  const shares = (await store.allLocalShares()).filter((s) => isDemoCaseId(s.caseId));
  for (const s of shares) await store.forgetShare(s.caseId, s.shareId).catch(() => undefined);
  await db.transaction('rw', db.cases, db.photos, db.snapshots, db.tombstones, async () => {
    if (ids.length) {
      await db.photos.where('caseId').anyOf(ids).delete();
      await db.snapshots.where('caseId').anyOf(ids).delete();
      await db.cases.bulkDelete(ids);
    }
    await db.tombstones.filter((t) => isDemoCaseId(t.caseId)).delete();
  });
  await dropTiny(photoIds).catch(() => undefined);
  await Promise.all(ids.map((id) => dropKept(id).catch(() => undefined)));
  return { cases: ids.length, photos: photoIds.length };
}

declare global {
  interface Window {
    __ccDemoFill?: typeof demoFill;
    __ccDemoClear?: typeof demoClear;
  }
}

if (import.meta.env.DEV && typeof window !== 'undefined') {
  window.__ccDemoFill = demoFill;
  window.__ccDemoClear = demoClear;
}
