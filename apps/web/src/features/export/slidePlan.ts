import { deckPhotoCats } from '@/features/specialties/catalog';
import { readProtoCalm } from '@/app/diagnoseProto';
import { justifyKey } from '@/domain/types';
import type { DeckContext } from './context';
import { catPhotos, galleryPhotos } from './context';
import { presetAr } from './labels';
import { hasJourneySlide, planJourney, stepsPageCount } from './journeyPlan';
import { hasTeamSlide, planTeam } from './teamPlan';
import { hasJourneyPhotos, planJourneyPhotos, planStepGallery } from './journeyPhotoPlan';
import { hasFindingPhotos, planFindingPhotos } from './findingPhotoPlan';
import { widgetSlides } from '@/features/specialties/widgets/slides';
import { isPlanStepWidget } from '@casecapture/shared';

type SlideKind = 'cover' | 'notes' | 'photos' | 'problem' | 'plan' | 'justify' | 'steps' | 'journey' | 'team' | 'journeyPhotos' | 'findingPhotos' | 'record' | 'widget' | 'before' | 'after' | 'references';

export interface SlideEntry {
  id: string;
  kind: SlideKind;
  /** Title shown on the slide (user override or default). */
  title: string;
  defaultTitle: string;
  hidden: boolean;
  /** Photo category (photos/record) or widget id. */
  ref?: string;
  /** Number of physical slides this entry produces (notes can span several). */
  pages: number;
  /** Short description for the review list. */
  note?: string;
  /** PROTOTYPE (smart slide list): the slide has nothing to show yet, so it is left out unless the dentist put it back (`+<id>` in `slides.hidden`). */
  auto?: true;
}

function hasRationale(ctx: DeckContext) {
  return ctx.c.plan.some((r) => r.values.some((v) => (ctx.c.justify[justifyKey(r.label, v)] || '').trim()));
}

/**
 * Default slide order for the case, before the user's reordering: cover, notes (when included), one slide per photo category,
 * the clinical records (one entry per widget with data), problem list, the findings that have photos ("Findings in pictures", only then), plan, the plan-step charts (the treatment plan chart: right after
 * the plan), rationale (when there is one), treatment steps, the treatment journey (only once the dentist has started it: a step marked
 * or a stage added), the treatment team (only for a shared case with a colleague), then the photos in the order the treatment happened: the "during" record (in a cosmetic case this is "Before"),
 * the photos put on steps, the gallery of step photos no step holds, and last the "final" record (the "After" of a cosmetic case).
 */
export function defaultSlides(ctx: DeckContext): Omit<SlideEntry, 'title' | 'hidden'>[] {
  const { c, sp, L } = ctx;
  const out: Omit<SlideEntry, 'title' | 'hidden'>[] = [];
  if (ctx.look?.patient) return patientSlides(ctx);
  out.push({ id: 'cover', kind: 'cover', defaultTitle: c.patient.name || 'Case overview', pages: 1, note: 'Patient · findings · photos · problem list · steps' });
  if (c.notes.include) {
    const pages = Math.ceil(Math.max(4, Math.min(60, c.notes.rows || 12)) / 6);
    out.push({ id: 'notes', kind: 'notes', defaultTitle: L.notesTitle, pages, note: `${pages} × 6 rows` });
  }
  deckPhotoCats(ctx.cats).forEach((cat) => {
    // the "Diagnosis photos" bucket keeps only what no finding holds (the rest is in "Findings in pictures"): see galleryPhotos
    const n = galleryPhotos(ctx, cat.id).length;
    if (n) out.push({ id: `photos:${cat.id}`, kind: 'photos', ref: cat.id, defaultTitle: cat.label, pages: 1, note: `${n} photo${n > 1 ? 's' : ''}` });
  });
  // Clinical records (tooth chart, cephalometric table...) come right after the case photos and before the problem list, the same
  // order as the editor steps: clinical records, findings, problem list, plan. (The key findings have no slide of their own: they sit on the cover, so nothing here moves.)
  const widgets = widgetSlides(ctx);
  widgets.filter((w) => !isPlanStepWidget(w.id)).forEach((w) => out.push({ id: `widget:${w.id}`, kind: 'widget', ref: w.id, defaultTitle: w.title, pages: w.pages }));
  out.push({ id: 'problem', kind: 'problem', defaultTitle: presetAr(sp.titles.problem || 'Problem list', c.output.lang), pages: 1 });
  // The findings that have photos, each with its pictures beside it: right after the problem list, before the plan (only when some finding has a picture in the file).
  if (hasFindingPhotos(ctx)) out.push({ id: 'findingPhotos', kind: 'findingPhotos', defaultTitle: L.findingPhotosTitle, pages: planFindingPhotos(ctx).length });
  out.push({ id: 'plan', kind: 'plan', defaultTitle: presetAr(sp.titles.plan || 'Treatment plan', c.output.lang), pages: 1 });
  // The charts that belong to the treatment plan (the planning tooth chart) follow it directly, apart from the clinical records.
  widgets.filter((w) => isPlanStepWidget(w.id)).forEach((w) => out.push({ id: `widget:${w.id}`, kind: 'widget', ref: w.id, defaultTitle: w.title, pages: w.pages }));
  if (hasRationale(ctx)) out.push({ id: 'justify', kind: 'justify', defaultTitle: L.rationaleTitle, pages: 1 });
  out.push({ id: 'steps', kind: 'steps', defaultTitle: presetAr(sp.titles.steps || 'Treatment steps', c.output.lang), pages: stepsPageCount(ctx) });
  if (hasJourneySlide(ctx)) out.push({ id: 'journey', kind: 'journey', defaultTitle: L.journeyTitle, pages: planJourney(ctx).length });
  // The treatment team: only for a shared case that has a colleague (the dentist can still untick it like any slide), right after the journey.
  if (hasTeamSlide(ctx)) out.push({ id: 'team', kind: 'team', defaultTitle: L.teamTitle, pages: planTeam(ctx).length });
  // The photos run in the order the treatment happened: the "during" record first (a cosmetic case calls it "Before"), then the photos the dentist
  // put on steps, step by step, then the step photos no step claimed (a gallery of all of them), and the "final" record (the "After") last.
  const dCat = ctx.cats.find((x) => x.kind === 'during');
  const fCat = ctx.cats.find((x) => x.kind === 'final');
  if (dCat) out.push({ id: 'record:during', kind: 'record', ref: dCat.id, defaultTitle: dCat.label, pages: 1, note: catPhotos(ctx, dCat.id).length ? undefined : 'Click-to-add frames' });
  if (hasJourneyPhotos(ctx)) out.push({ id: 'journeyPhotos', kind: 'journeyPhotos', defaultTitle: L.journeyPhotosTitle, pages: planJourneyPhotos(ctx).length });
  const gallery = planStepGallery(ctx.stepBucket);
  if (gallery.length) out.push({ id: 'photos:steps', kind: 'photos', ref: 'steps', defaultTitle: L.stepPhotosTitle, pages: gallery.length, note: `${ctx.stepBucket.length} photo${ctx.stepBucket.length > 1 ? 's' : ''}` });
  if (fCat) out.push({ id: 'record:final', kind: 'record', ref: fCat.id, defaultTitle: fCat.label, pages: 1, note: catPhotos(ctx, fCat.id).length ? undefined : 'Click-to-add frames' });
  // The journal style closes with a References slide (the lines are the dentist's own, kept on the case).
  if (ctx.look?.journal) out.push({ id: 'references', kind: 'references', defaultTitle: L.references, pages: 1, note: 'Editable lines' });
  return out;
}

/**
 * The patient-friendly deck: a cover, then Before, What we did, the journey (once started), After. Nothing clinical: no notes, photo tables, clinical records,
 * problem list, plan or rationale. (The dentist can still reorder, hide and rename these slides like any others.)
 */
function patientSlides(ctx: DeckContext): Omit<SlideEntry, 'title' | 'hidden'>[] {
  const { c, L } = ctx;
  const out: Omit<SlideEntry, 'title' | 'hidden'>[] = [];
  out.push({ id: 'cover', kind: 'cover', defaultTitle: c.patient.name || L.yourSmile, pages: 1 });
  out.push({ id: 'before', kind: 'before', defaultTitle: L.before, pages: 1 });
  if (ctx.phases.some((p) => p.items.length)) out.push({ id: 'steps', kind: 'steps', defaultTitle: L.whatWeDid, pages: 1 });
  // Patients like to see how far along they are: the journey follows "What we did", in plainer words.
  if (hasJourneySlide(ctx)) out.push({ id: 'journey', kind: 'journey', defaultTitle: L.yourJourney, pages: planJourney(ctx).length });
  if (hasJourneyPhotos(ctx)) out.push({ id: 'journeyPhotos', kind: 'journeyPhotos', defaultTitle: L.yourJourneyPhotos, pages: planJourneyPhotos(ctx).length });
  out.push({ id: 'after', kind: 'after', defaultTitle: L.after, pages: 1 });
  return out;
}

/** A clinical-records slide. The charts of the Treatment plan step (`widget:teethPlan`) are not: they belong after the plan, not among the records. */
const isWidget = (id: string) => id.startsWith('widget:') && !isPlanStepWidget(id.slice('widget:'.length));

/**
 * Where a clinical slide that is missing from a saved order goes so the clinical records stay together: right after the nearest
 * earlier clinical slide the order already holds, else right before the nearest later one. -1 when the order holds no clinical
 * slide at all (the caller then uses the ordinary rule).
 */
function besideClinicalSibling(defaults: string[], i: number, result: string[]): number {
  for (let j = i - 1; j >= 0; j--) {
    const k = isWidget(defaults[j]) ? result.indexOf(defaults[j]) : -1;
    if (k >= 0) return k + 1;
  }
  for (let j = i + 1; j < defaults.length; j++) {
    const k = isWidget(defaults[j]) ? result.indexOf(defaults[j]) : -1;
    if (k >= 0) return k;
  }
  return -1;
}

/**
 * Apply the user's order: known ids in their order, exactly as the dentist left them (a saved order is never rearranged: undoing a drag
 * would look like the drag did not work). A new id slots in after its default predecessor, except a clinical slide,
 * which slots in next to a clinical slide the saved order already holds (so the records filled in later never split up); with no
 * clinical slide in the saved order it follows its default predecessor, which puts it after the photos and before the problem list.
 * The treatment plan chart is not a clinical record: it follows its default predecessor, the plan, wherever the dentist moved the plan.
 */
export function orderIds(defaults: string[], user: string[]): string[] {
  const known = new Set(defaults);
  const result = user.filter((id) => known.has(id));
  const placed = new Set(result);
  defaults.forEach((id, i) => {
    if (placed.has(id)) return;
    let at = isWidget(id) ? besideClinicalSibling(defaults, i, result) : -1;
    if (at < 0) {
      at = 0;
      for (let j = i - 1; j >= 0; j--) {
        const k = result.indexOf(defaults[j]);
        if (k >= 0) {
          at = k + 1;
          break;
        }
      }
    }
    result.splice(at, 0, id);
    placed.add(id);
  });
  // The cover always stays first.
  const ci = result.indexOf('cover');
  if (ci > 0) {
    result.splice(ci, 1);
    result.unshift('cover');
  }
  return result;
}

export function slidePlan(ctx: DeckContext): SlideEntry[] {
  const defs = defaultSlides(ctx);
  const byId = new Map(defs.map((d) => [d.id, d]));
  const order = orderIds(defs.map((d) => d.id), ctx.c.slides.order);
  const hidden = new Set(ctx.c.slides.hidden);
  const calm = readProtoCalm();
  const noPlan = !ctx.c.plan.some((r) => r.values.length > 0);
  const noSteps = !ctx.phases.some((p) => p.items.length > 0);
  return order.map((id) => {
    const d = byId.get(id)!;
    const custom = ctx.c.slides.titles[id]?.trim();
    // PROTOTYPE (smart slide list): an empty slide (blank photo frames, a plan or steps slide with nothing written) is left out, and the list says so; a tap puts it back
    const empty = calm && id !== 'cover' && (d.note === 'Click-to-add frames' || (id === 'plan' && noPlan) || (id === 'steps' && noSteps));
    const left = empty && !hidden.has(`+${id}`);
    return { ...d, title: custom || d.defaultTitle, hidden: id !== 'cover' && (hidden.has(id) || left), ...(empty ? { auto: true as const } : {}) };
  });
}
