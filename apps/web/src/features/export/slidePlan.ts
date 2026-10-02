import { deckPhotoCats } from '@/features/specialties/catalog';
import { justifyKey } from '@/domain/types';
import type { DeckContext } from './context';
import { catPhotos } from './context';
import { widgetSlides } from '@/features/specialties/widgets/slides';

export type SlideKind = 'cover' | 'notes' | 'photos' | 'problem' | 'plan' | 'justify' | 'steps' | 'record' | 'widget';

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
}

export function hasRationale(ctx: DeckContext) {
  return ctx.c.plan.some((r) => r.values.some((v) => (ctx.c.justify[justifyKey(r.label, v)] || '').trim()));
}

/** Default slide order for the case, before the user's reordering. */
export function defaultSlides(ctx: DeckContext): Omit<SlideEntry, 'title' | 'hidden'>[] {
  const { c, sp, L } = ctx;
  const out: Omit<SlideEntry, 'title' | 'hidden'>[] = [];
  out.push({ id: 'cover', kind: 'cover', defaultTitle: c.patient.name || 'Case overview', pages: 1, note: 'Patient · findings · photos · problem list · steps' });
  if (c.notes.include) {
    const pages = Math.ceil(Math.max(4, Math.min(60, c.notes.rows || 12)) / 6);
    out.push({ id: 'notes', kind: 'notes', defaultTitle: L.notesTitle, pages, note: `${pages} × 6 rows` });
  }
  deckPhotoCats(ctx.cats).forEach((cat) => {
    const n = catPhotos(ctx, cat.id).length;
    if (n) out.push({ id: `photos:${cat.id}`, kind: 'photos', ref: cat.id, defaultTitle: cat.label, pages: 1, note: `${n} photo${n > 1 ? 's' : ''}` });
  });
  out.push({ id: 'problem', kind: 'problem', defaultTitle: sp.titles.problem || 'Problem list', pages: 1 });
  out.push({ id: 'plan', kind: 'plan', defaultTitle: sp.titles.plan || 'Treatment plan', pages: 1 });
  if (hasRationale(ctx)) out.push({ id: 'justify', kind: 'justify', defaultTitle: L.rationaleTitle, pages: 1 });
  out.push({ id: 'steps', kind: 'steps', defaultTitle: sp.titles.steps || 'Treatment steps', pages: 1 });
  widgetSlides(ctx).forEach((w) => out.push({ id: `widget:${w.id}`, kind: 'widget', ref: w.id, defaultTitle: w.title, pages: w.pages }));
  const dCat = ctx.cats.find((x) => x.kind === 'during');
  const fCat = ctx.cats.find((x) => x.kind === 'final');
  if (dCat) out.push({ id: 'record:during', kind: 'record', ref: dCat.id, defaultTitle: dCat.label, pages: 1, note: catPhotos(ctx, dCat.id).length ? undefined : 'Click-to-add frames' });
  if (fCat) out.push({ id: 'record:final', kind: 'record', ref: fCat.id, defaultTitle: fCat.label, pages: 1, note: catPhotos(ctx, fCat.id).length ? undefined : 'Click-to-add frames' });
  return out;
}

/** Apply the user's order: known ids in their order; new ids slot in after their default predecessor. */
export function orderIds(defaults: string[], user: string[]): string[] {
  const known = new Set(defaults);
  const result = user.filter((id) => known.has(id));
  const placed = new Set(result);
  defaults.forEach((id, i) => {
    if (placed.has(id)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = result.indexOf(defaults[j]);
      if (k >= 0) {
        at = k + 1;
        break;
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
  return order.map((id) => {
    const d = byId.get(id)!;
    const custom = ctx.c.slides.titles[id]?.trim();
    return { ...d, title: custom || d.defaultTitle, hidden: id !== 'cover' && hidden.has(id) };
  });
}
