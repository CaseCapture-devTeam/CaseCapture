import { wordingKey, type ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { diagnosisPoints, soleTooth, type DiagnosisPoint } from '@/features/cases/diagnosisPoints';
import type { PointKind } from '@/features/cases/cycle/pointKind';
import { hasPointPhotos } from '@/features/cases/pointPhotos';
import { optionOfKey } from '@/features/cases/toothRows';
import type { Specialty } from '@/features/specialties/catalog';
import { toothName, type Dentition } from '@/features/specialties/widgets/teeth/numbering';
import { groupIdOf, toothGroupOf } from '@/features/specialties/widgets/teeth/toothGroups';
import { currentChipText } from '@/lib/chipAlias';
import type { PageFindingPhoto, PageGroup, PageLang, PageLine, PageLinePhoto, PageTooth } from './content';

/**
 * DIAGNOSIS PHOTOS ON THE PATIENT'S PAGE. A photo the dentist linked to a diagnosis point (cases/pointPhotos.ts) is shown to the patient only when he ticked it, and then it is shown BESIDE
 * its finding, under "What we found":
 *   - UNDER THE FINDING'S LINE, always (`photosByLine`): every ticked photo of a point sits directly under the line that says that point, whatever kind of point it is (a tooth-chart finding,
 *     a finding on several scattered teeth, a typed problem, a typed key finding). A photo linked to two points shows under both lines (the same picture twice, no extra bytes). When a photo
 *     was taken for ONE tooth of a point that covers several, its caption is that tooth's name; a photo of a point about one tooth (or none) needs no caption, the line says it.
 *   - IN THE STORY (the sheet) of its tooth or group, as before (`placeInPanels`): a photo belongs to a TOOTH when it was taken for that tooth (`t` of its link), or, with no `t`, when its point is
 *     about exactly that one tooth; a photo with no tooth whose point is about exactly a GROUP (full mouth, an arch, a quarter) belongs to that group. A tooth is listed only by the rules of
 *     `teethOf` (a diagnosis photo never makes a tooth appear), so a photo whose tooth or group has no sheet has no sheet to open: the line's photo is then not a link.
 * In a sheet a photo shows at most once, and not again in the sheet of a tooth whose own step photos already hold it. Its caption there is only ever words the page already prints: the finding
 * line it belongs to (and only when the sheet has several lines, else the line above says it).
 */

/** One ticked photo of one point, with the tooth it was taken for (the link's own, else the point's only tooth). */
export interface FindingRef {
  id: string;
  point: DiagnosisPoint;
  tooth?: string;
}

/** The key a chip of the problem list has as a line of the page (`f:<key>`): the same words always give the same key. */
export const chipOf = (text: string): string => wordingKey(currentChipText(text));

/**
 * Every (point, ticked photo) of the case, points in the order of the diagnosis, photos in the order they were added. Nothing at all when no photo is ticked or none is linked.
 */
export function findingRefs(c: CaseRecord, sp: Specialty, tree: ToothOptionTree, ticked: ReadonlySet<string>): FindingRef[] {
  if (!ticked.size || !hasPointPhotos(c)) return [];
  const out: FindingRef[] = [];
  for (const point of diagnosisPoints(c, sp, tree, undefined, { photoIds: ticked })) {
    for (const ph of point.photos) {
      const tooth = ph.t ?? soleTooth(point);
      out.push({ id: ph.id, point, ...(tooth ? { tooth } : {}) });
    }
  }
  return out;
}

/** The option a tooth-chart point is about (`i:teeth|caries.deep` and the row `i:teeth|caries.deep@16` are "caries.deep"), or null for any other point. */
const optionOf = (point: DiagnosisPoint): string | null => optionOfKey(point.key);

/** The caption in a place that holds `lines`: the line that is this point's, but only when there is more than one line (a single line above the picture already says it). */
function captionIn(lines: readonly PageLine[], key: string | null): string | undefined {
  if (lines.length < 2 || !key) return undefined;
  return lines.find((l) => l.key === key)?.text;
}

const withPhoto = (list: readonly PageFindingPhoto[] | undefined, p: PageFindingPhoto): PageFindingPhoto[] => [...(list ?? []), p];

/**
 * Put the photos in the sheets of the listed teeth and groups, and say which sheet each ref has (`sheets`: the id of the sheet without the copy's prefix, `t47` or `g-upper`). A ref whose tooth
 * or group has no sheet has no entry. A photo that is already one of the sheet's own step photos is not repeated in the sheet's "What we found", but its sheet is still the one it opens.
 */
export function placeInPanels(refs: readonly FindingRef[], items: readonly PageTooth[], groups: readonly PageGroup[], dentition: Dentition): { items: PageTooth[]; groups: PageGroup[]; sheets: Map<FindingRef, string> } {
  const items2 = items.map((t) => ({ ...t }));
  const groups2 = groups.map((g) => ({ ...g }));
  const sheets = new Map<FindingRef, string>();
  // Where each photo's finding line stands in its sheet, to put the photos in the order of the lines (the diagnosis lists the findings in its own order).
  const at = new Map<object, Map<string, number>>();
  const add = (panel: PageTooth | PageGroup, lineKey: string | null, id: string, caption: string | undefined) => {
    const line = lineKey ? panel.found.findIndex((l) => l.key === lineKey) : -1;
    panel.foundPhotos = withPhoto(panel.foundPhotos, { id, role: 'other', ...(caption ? { caption } : {}) });
    at.set(panel, (at.get(panel) ?? new Map()).set(id, line >= 0 ? line : panel.found.length));
  };
  const has = (list: readonly { id: string }[] | undefined, id: string) => !!list?.some((x) => x.id === id);

  for (const r of refs) {
    const option = optionOf(r.point);
    if (r.tooth) {
      const t = items2.find((x) => x.fdi === r.tooth);
      if (!t) continue;
      sheets.set(r, `t${t.fdi}`);
      if (has(t.photos, r.id) || has(t.foundPhotos, r.id)) continue;
      const key = option ? `tooth:${t.fdi}:f:${option}` : null;
      add(t, key, r.id, captionIn(t.found, key));
      continue;
    }
    const group = toothGroupOf(r.point.teeth, dentition);
    const g = group ? groups2.find((x) => x.id === groupIdOf(group)) : undefined;
    if (!g) continue;
    sheets.set(r, `g-${g.id}`);
    if (has(g.photos, r.id) || has(g.foundPhotos, r.id)) continue;
    const key = option ? `group:${g.id}:f:${option}` : null;
    add(g, key, r.id, captionIn(g.found, key));
  }
  for (const panel of [...items2, ...groups2]) {
    const order = at.get(panel);
    if (order && panel.foundPhotos) panel.foundPhotos = panel.foundPhotos.map((p, i) => ({ p, i })).sort((a, b) => order.get(a.p.id)! - order.get(b.p.id)! || a.i - b.i).map((x) => x.p);
  }
  return { items: items2, groups: groups2, sheets };
}

/** The photos that belong under ONE line of "What we found", with the words of the point the line is about (to make the line when the page has none). */
export interface LinePhotos {
  /** The key of the line: `f:<chip>`. */
  key: string;
  /** The words of the point (the chip's text), to word a line that the problem list does not print. */
  text: string;
  /** Whether the point is a problem or a finding (a finding is listed under "Also noted", never worded as a problem). A point on two lines of one key: the problem wins. */
  kind: PointKind;
  photos: PageLinePhoto[];
}

/**
 * Every ticked photo under the line of its point, in the order of the diagnosis and, within a line, in the order the photos were linked. Each photo is once per line, however it was linked;
 * a photo of two points is under both lines. `sheets` (from `placeInPanels`) says which photos open a tooth's or a group's sheet.
 * The caption is the name of the tooth the photo was taken for, only when its point is not about exactly that tooth (a point on several teeth, or a typed one).
 */
export function photosByLine(refs: readonly FindingRef[], sheets: ReadonlyMap<FindingRef, string>, lang: PageLang): LinePhotos[] {
  const out = new Map<string, LinePhotos>();
  for (const r of refs) {
    const key = `f:${chipOf(r.point.text)}`;
    const entry = out.get(key) ?? { key, text: r.point.text, kind: r.point.kind, photos: [] };
    out.set(key, entry);
    if (r.point.kind === 'problem') entry.kind = 'problem';
    if (entry.photos.some((p) => p.id === r.id)) continue;
    const named = r.tooth && !(r.point.teeth.length === 1 && r.point.teeth[0] === r.tooth) ? toothName(r.tooth, lang) : '';
    const sheet = sheets.get(r);
    entry.photos.push({ id: r.id, role: 'other', ...(named ? { caption: named } : {}), ...(sheet ? { sheet } : {}) });
  }
  return [...out.values()];
}
