import { userTimeZone } from '@/lib/dates';
import { isRealTime, localDay } from '@casecapture/shared';
import { rootOf, plainToothOption } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { deriveJourney } from '@/features/cases/journey';
import { planTreatments } from '@/features/cases/planTreatments';
import { toothJourney } from '@/features/cases/toothJourney';
import { findingRefs } from '@/features/patientPage/findingPhotos';
import { PRINT_PALETTE } from '@/features/specialties/widgets/teeth/art';
import { markOf, type MarkContext } from '@/features/specialties/widgets/teeth/marks';
import { parseToothChart } from '@/features/specialties/widgets/teeth/model';
import { compareFdi, toothText, type NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import { toothFootprint } from '@/features/specialties/widgets/teeth/mouthMap';
import { occlusalPrims, type OccPrim } from '@/features/specialties/widgets/teeth/occlusalArt';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import { PLAN_PRINT } from '@/features/specialties/widgets/teeth/planArt';
import { groupWords, toothGroupOf } from '@/features/specialties/widgets/teeth/toothGroups';
import { clip } from './storyboard';
import type { StoryChart, StoryTooth, StoryToothPhoto, StoryToothProblem, ToothPhotoRole } from './types';
import { VIDEO_WORDS } from './words';

/**
 * THE TOOTH CHAPTERS of the "whole story" film: one chapter for every tooth that was treated (or watched, when it has pictures), or for the teeth the dentist treated together as a
 * group (a bridge, "teeth 14 to 16"). A chapter is the problem in plain words with its colour, what is done, the dentist's reasons, and ALL the pictures of the tooth: the ones taken when
 * it was examined, then those of every step done on it (before, during, after) with the day of the step. Built from the case's own readers (`toothJourney`, `planTreatments`,
 * `findingRefs`), so the film agrees with the Plan page, the Track page and the patient page. Every line is passed through the identity guard (`safe`) first.
 *
 * Pure: it reads the case only; no picture is read.
 */

export interface ToothStoryEnv {
  c: CaseRecord;
  sp: Specialty;
  lang: 'en' | 'ar';
  /** The identity guard: the text, or '' when it would say the patient. */
  safe: (text: string) => string;
  /** The pictures the film may show. */
  usable: ReadonlySet<string>;
  /** The journey as derived for this case (with the photos that exist). */
  view: ReturnType<typeof deriveJourney>;
  /** The plain words of a done step (`''` when it has none, or the words would say the patient). */
  stepWords: (stageId: string, stepKey: string) => string;
  /** When a picture was added to the case (ms), and its place in the case's order. */
  created: (photoId: string) => number | undefined;
  order: (photoId: string) => number;
  /** "29 Aug" for a moment; the year is added by `withYear`. */
  dateOf: (ms: number, withYear: boolean) => string;
}

export interface ToothStories {
  teeth: StoryTooth[];
  chart: StoryChart | null;
  /** `<stage id>|<step key>` of a done step to the chapter that tells it. */
  unitOfStep: Map<string, string>;
  /** Every picture a chapter shows. */
  taken: Set<string>;
}

const ROLE_RANK: Record<ToothPhotoRole, number> = { before: 0, during: 1, after: 2 };
const SEP = ' · ';
export const MAX_REASONS = 2;

const keyOf = (fdis: readonly string[]): string => [...fdis].sort(compareFdi).join(',');

/** The label of a chapter: "Tooth 16", "Teeth 14 to 16", "Upper arch". */
export function toothLabel(fdis: readonly string[], system: NumberingSystem, dentition: Parameters<typeof toothGroupOf>[1], lang: 'en' | 'ar'): string {
  const W = VIDEO_WORDS[lang];
  // in the chart's order, but the teeth of one quarter are read upwards ("14, 15, 16"), the way a dentist says them
  const sameQuarter = fdis.every((f) => f[0] === fdis[0]![0]);
  const sorted = sameQuarter ? [...fdis].sort((a, b) => Number(a) - Number(b)) : [...fdis].sort(compareFdi);
  if (sorted.length === 1) return `${W.tooth} ${toothText(sorted[0]!, system)}`;
  const group = toothGroupOf(sorted, dentition);
  if (group) return groupWords(group, lang);
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const run = sorted.length >= 3 && sorted.every((f, i) => i === 0 || (f[0] === sorted[i - 1]![0] && Number(f[1]) - Number(sorted[i - 1]![1]) === 1));
  if (run) return `${W.teeth} ${toothText(first, system)} ${W.to} ${toothText(last, system)}`;
  if (sorted.length <= 4) return `${W.teeth} ${sorted.map((f) => toothText(f, system)).join(', ')}`;
  // many teeth that are no group: how many, in the plural the language uses for that number
  const n = sorted.length;
  return lang === 'ar' ? (n > 10 ? `${n} سنًّا` : `${n} أسنان`) : `${n} teeth`;
}

interface Unit {
  key: string;
  fdis: string[];
  treatments: { name: string; reasons: string[] }[];
  steps: { stageId: string; stepKey: string; name: string; at: number | null; photos: { id: string; role: ToothPhotoRole }[] }[];
  /** Findings by tooth. */
  findings: Map<string, { id: string; path: { en: string; ar: string }; note?: string }[]>;
  found: { id: string; point: string; at: number }[];
}

export function toothStoriesOf(env: ToothStoryEnv): ToothStories {
  const { c, sp, lang, safe, usable, view } = env;
  const empty: ToothStories = { teeth: [], chart: null, unitOfStep: new Map(), taken: new Set() };
  const tree = treeFor(c);
  const tj = toothJourney(c, view, tree);
  if (!tj.teeth.length) return empty;
  const { system, dentition } = tj;
  const ctx: MarkContext = { tree, labels: parseToothChart(c.widgets?.teeth, tree).labels };

  // ---- the chart: the marks of every finding, drawn in print colours
  const marks: Record<string, OccPrim[]> = {};
  for (const t of tj.teeth) {
    if (!t.findings.length) continue;
    const prims = occlusalPrims('findings', t.findings.map((e) => e.id), ctx, PRINT_PALETTE, toothFootprint(t.fdi)).flatMap((p): OccPrim[] => {
      if (p.t === 'text') return safe(p.text) ? [p] : [];
      if (p.t === 'badge') return safe(p.text) ? [p] : [];
      return [p];
    });
    if (prims.length) marks[t.fdi] = prims;
  }
  const chart: StoryChart = { system, dentition, marks };

  // ---- the units: the teeth a treatment was given to together, the teeth a step is about, the teeth that have pictures
  const units = new Map<string, Unit>();
  const unit = (fdis: readonly string[]): Unit => {
    const key = keyOf(fdis);
    let u = units.get(key);
    if (!u) {
      u = { key, fdis: [...fdis].sort(compareFdi), treatments: [], steps: [], findings: new Map(), found: [] };
      units.set(key, u);
    }
    return u;
  };
  /** The unit that tells a set of teeth: the one with exactly these teeth, else the smallest that holds them all. */
  const holder = (fdis: readonly string[]): Unit | undefined => {
    const exact = units.get(keyOf(fdis));
    if (exact) return exact;
    return [...units.values()].filter((u) => fdis.every((f) => u.fdis.includes(f))).sort((a, b) => a.fdis.length - b.fdis.length)[0];
  };

  for (const t of planTreatments(c, sp, tree, { lang, system })) {
    const groups = t.groups.length ? t.groups : [{ teeth: t.teeth, reasons: [] as string[] }];
    for (const g of groups) {
      if (!g.teeth.length) continue;
      unit(g.teeth).treatments.push({ name: t.name, reasons: g.reasons });
    }
  }

  const unitOfStep = new Map<string, string>();
  const stepEntries: { stageId: string; stepKey: string; teeth: string[]; step: Unit['steps'][number] }[] = [];
  for (const stage of view.stages) {
    for (const x of stage.steps) {
      if (x.status !== 'done' || !x.teeth.length) continue;
      const name = env.stepWords(stage.id, x.key);
      if (!name) continue;
      stepEntries.push({
        stageId: stage.id,
        stepKey: x.key,
        teeth: x.teeth,
        step: { stageId: stage.id, stepKey: x.key, name, at: x.doneAt, photos: x.photos.filter((p) => usable.has(p.id)).map((p) => ({ id: p.id, role: p.role })) },
      });
    }
  }
  for (const e of stepEntries) (holder(e.teeth) ?? unit(e.teeth)).steps.push(e.step);

  // the diagnosis photos: each belongs to the tooth it was taken for (or to the group its point is about)
  for (const r of findingRefs(c, sp, tree, usable)) {
    const text = safe(r.point.text);
    if (r.tooth) {
      (holder([r.tooth]) ?? unit([r.tooth])).found.push({ id: r.id, point: text, at: env.created(r.id) ?? 0 });
    } else if (r.point.teeth.length) {
      const h = holder(r.point.teeth);
      if (h) h.found.push({ id: r.id, point: text, at: env.created(r.id) ?? 0 });
    }
  }

  // what was found on each tooth goes to the unit that tells the tooth
  for (const t of tj.teeth) {
    if (!t.findings.length) continue;
    const h = holder([t.fdi]);
    if (h) h.findings.set(t.fdi, t.findings);
  }

  // ---- the chapters
  const taken = new Set<string>();
  const ordered = [...units.values()].sort((a, b) => compareFdi(a.fdis[0]!, b.fdis[0]!) || a.fdis.length - b.fdis.length);
  interface Draft {
    u: Unit;
    problems: StoryToothProblem[];
    treatment: string;
    reasons: string[];
    shots: { id: string; role: ToothPhotoRole; caption: string; at: number | null; ord: number }[];
  }
  const drafts: Draft[] = [];
  for (const u of ordered) {
    const problems: StoryToothProblem[] = [];
    const seen = new Set<string>();
    for (const fdi of u.fdis) {
      for (const e of u.findings.get(fdi) ?? []) {
        const dedup = `${e.id}\u0000${e.note ?? ''}`;
        if (seen.has(dedup)) continue;
        seen.add(dedup);
        const path = e.path[lang] || e.path.en;
        const tag = safe(clip(`${path.split(SEP).join(', ')}${e.note ? `: ${e.note}` : ''}`, 40));
        if (!tag) continue;
        const twin = u.fdis.length === 1 ? plainToothOption('findings', rootOf(e.id), lang) : null;
        const branch = path.split(SEP).slice(1).join(SEP);
        const sentence = e.note ? `${twin ?? path}: ${e.note}` : twin ? (branch ? `${twin}${SEP}${branch}` : twin) : path;
        const m = markOf('findings', e.id, ctx);
        const color = (m.color && PRINT_PALETTE.mark[m.color]) || PRINT_PALETTE.status[rootOf(e.id)] || PRINT_PALETTE.status.other || PLAN_PRINT.plan;
        problems.push({ id: e.id, tag, text: safe(clip(sentence, 90)) || tag, color });
      }
    }
    const names = [...new Set(u.treatments.map((t) => safe(t.name)).filter(Boolean))];
    const reasons = [...new Set(u.treatments.flatMap((t) => t.reasons.map((r) => safe(clip(r, 90))).filter(Boolean)))].slice(0, MAX_REASONS);

    const shots: Draft['shots'] = [];
    const have = new Set<string>();
    const add = (id: string, role: ToothPhotoRole, caption: string, at: number | null) => {
      if (have.has(id) || taken.has(id)) return;
      have.add(id);
      shots.push({ id, role, caption, at, ord: env.order(id) });
    };
    for (const f of u.found) add(f.id, 'before', f.point, f.at || null);
    for (const s of u.steps) for (const p of s.photos) add(p.id, p.role, s.name, s.at ?? env.created(p.id) ?? null);
    const doesSomething = names.length > 0 || u.steps.length > 0;
    if (!doesSomething && !shots.length) continue;
    for (const s of shots) taken.add(s.id);
    drafts.push({ u, problems, treatment: names.join(', '), reasons, shots });
  }

  // the year is shown only when the story spans years
  const years = new Set(drafts.flatMap((d) => d.shots.map((s) => (isRealTime(s.at) ? localDay(s.at, userTimeZone()).slice(0, 4) : '')).filter(Boolean)));
  const withYear = years.size > 1;
  const teeth: StoryTooth[] = drafts.map((d, i): StoryTooth => {
    const photos: StoryToothPhoto[] = d.shots
      .slice()
      .sort((a, b) => ROLE_RANK[a.role] - ROLE_RANK[b.role] || (a.at ?? Infinity) - (b.at ?? Infinity) || a.ord - b.ord)
      .map((s) => ({ id: s.id, role: s.role, caption: s.caption, date: s.at ? env.dateOf(s.at, withYear) : '' }));
    return {
      id: `u${i + 1}`,
      fdis: d.u.fdis,
      label: toothLabel(d.u.fdis, system, dentition, lang),
      problems: d.problems,
      treatment: d.treatment,
      reasons: d.reasons,
      photos,
      watched: !d.treatment && d.u.steps.length === 0,
    };
  });
  teeth.forEach((t, i) => {
    for (const s of drafts[i]!.u.steps) unitOfStep.set(`${s.stageId}|${s.stepKey}`, t.id);
  });
  return { teeth, chart, unitOfStep, taken };
}
