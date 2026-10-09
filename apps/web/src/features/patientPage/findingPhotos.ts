import { wordingKey, type ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { diagnosisPoints, soleTooth, type DiagnosisPoint } from '@/features/cases/diagnosisPoints';
import { hasPointPhotos } from '@/features/cases/pointPhotos';
import type { Specialty } from '@/features/specialties/catalog';
import { toothName, type Dentition } from '@/features/specialties/widgets/teeth/numbering';
import { groupIdOf, toothGroupOf } from '@/features/specialties/widgets/teeth/toothGroups';
import { currentChipText } from '@/lib/chipAlias';
import type { PageFindingPhoto, PageGroup, PageLang, PageLine, PageTooth } from './content';

/**
 * DIAGNOSIS PHOTOS ON THE PATIENT'S PAGE. A photo the dentist linked to a diagnosis point (cases/pointPhotos.ts) is shown to the patient only when he ticked it, and then it
 * sits in the story of its finding, under "What we found":
 *   - a photo belongs to a TOOTH when it was taken for that tooth (`t` of its link), or, with no `t`, when its point is about exactly that one tooth: it goes in that tooth's panel;
 *   - a photo with no tooth whose point is about exactly a GROUP (full mouth, an arch, a quarter) goes in that group's panel;
 *   - everything else goes in the general "What we found" at the top of the page: a photo of a point with several scattered teeth, of a typed finding (no teeth at all), and
 *     a photo whose tooth or group has no panel (a tooth is listed only by the rules of `teethOf`: a diagnosis photo never makes a tooth appear), or when the mouth map is off.
 * A photo shows at most once in a panel, and not again in the panel of a tooth whose own step photos already hold it. Its caption is only ever words the page already prints:
 * the finding line it belongs to (and only when the place has several lines, else the line above says it), or, for the tooth of a photo that has no line to name, the tooth's name.
 * The cover and the before / after photos are never placed here: they keep their own place in "Your situation" (the dialog does not list them under "By finding" either),
 * and any other photo that has a finding is NOT repeated in "Your situation".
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
 * `home`: the photos that have a place of their own (the cover, the before and the after): they are left out.
 */
export function findingRefs(c: CaseRecord, sp: Specialty, tree: ToothOptionTree, ticked: ReadonlySet<string>, home: ReadonlySet<string> = new Set()): FindingRef[] {
  if (!ticked.size || !hasPointPhotos(c)) return [];
  const out: FindingRef[] = [];
  for (const point of diagnosisPoints(c, sp, tree, undefined, { photoIds: ticked })) {
    for (const ph of point.photos) {
      if (home.has(ph.id)) continue;
      const tooth = ph.t ?? soleTooth(point);
      out.push({ id: ph.id, point, ...(tooth ? { tooth } : {}) });
    }
  }
  return out;
}

/** The photos that belong to a finding only: linked to a point (and so placed), not under a step of the page. They are not shown in "Your situation". */
export function findingOnlyIds(refs: readonly FindingRef[], onSteps: ReadonlySet<string>): Set<string> {
  return new Set(refs.map((r) => r.id).filter((id) => !onSteps.has(id)));
}

/** The option a tooth-chart point is about (`i:teeth|caries.deep` is "caries.deep"), or null for any other point. */
const optionOf = (point: DiagnosisPoint): string | null => (point.key.startsWith('i:teeth|') ? point.key.slice('i:teeth|'.length) : null);

/** The caption in a place that holds `lines`: the line that is this point's, but only when there is more than one line (a single line above the picture already says it). */
function captionIn(lines: readonly PageLine[], key: string | null): string | undefined {
  if (lines.length < 2 || !key) return undefined;
  return lines.find((l) => l.key === key)?.text;
}

const withPhoto = (list: readonly PageFindingPhoto[] | undefined, p: PageFindingPhoto): PageFindingPhoto[] => [...(list ?? []), p];

/**
 * Put the photos in the panels of the listed teeth and groups; what has no panel is handed back as `left` (it goes to the general "What we found").
 * A photo that is already one of the panel's own step photos is not repeated in it.
 */
export function placeInPanels(refs: readonly FindingRef[], items: readonly PageTooth[], groups: readonly PageGroup[], dentition: Dentition): { items: PageTooth[]; groups: PageGroup[]; left: FindingRef[] } {
  const items2 = items.map((t) => ({ ...t }));
  const groups2 = groups.map((g) => ({ ...g }));
  const left: FindingRef[] = [];
  // Where each photo's finding line stands in its panel, to put the photos in the order of the lines (the diagnosis lists the findings in its own order).
  const at = new Map<object, Map<string, number>>();
  const add = (panel: PageTooth | PageGroup, lineKey: string | null, id: string, caption: string | undefined) => {
    const line = lineKey ? panel.found.findIndex((l) => l.key === lineKey) : -1;
    // `line`: the finding line of the panel this photo belongs to, so "What we found" can show the photo beside that line.
    panel.foundPhotos = withPhoto(panel.foundPhotos, { id, role: 'other', ...(caption ? { caption } : {}), ...(line >= 0 ? { line: lineKey! } : {}) });
    at.set(panel, (at.get(panel) ?? new Map()).set(id, line >= 0 ? line : panel.found.length));
  };
  const has = (list: readonly { id: string }[] | undefined, id: string) => !!list?.some((x) => x.id === id);

  for (const r of refs) {
    const option = optionOf(r.point);
    if (r.tooth) {
      const t = items2.find((x) => x.fdi === r.tooth);
      if (!t) {
        left.push(r);
        continue;
      }
      if (has(t.photos, r.id) || has(t.foundPhotos, r.id)) continue;
      const key = option ? `tooth:${t.fdi}:f:${option}` : null;
      add(t, key, r.id, captionIn(t.found, key));
      continue;
    }
    const group = toothGroupOf(r.point.teeth, dentition);
    const g = group ? groups2.find((x) => x.id === groupIdOf(group)) : undefined;
    if (!g) {
      left.push(r);
      continue;
    }
    if (has(g.photos, r.id) || has(g.foundPhotos, r.id)) continue;
    const key = option ? `group:${g.id}:f:${option}` : null;
    add(g, key, r.id, captionIn(g.found, key));
  }
  for (const panel of [...items2, ...groups2]) {
    const order = at.get(panel);
    if (order && panel.foundPhotos) panel.foundPhotos = panel.foundPhotos.map((p, i) => ({ p, i })).sort((a, b) => order.get(a.p.id)! - order.get(b.p.id)! || a.i - b.i).map((x) => x.p);
  }
  return { items: items2, groups: groups2, left };
}

/** The photos of the general "What we found": each once, in the order of the lines they belong to (the line's words are the caption when there are several lines); a photo of no printed line comes after them. */
export function generalFindingPhotos(left: readonly FindingRef[], found: readonly PageLine[], lang: PageLang): PageFindingPhoto[] {
  const rows: Array<{ at: number; photo: PageFindingPhoto }> = [];
  for (const r of left) {
    if (rows.some((x) => x.photo.id === r.id)) continue;
    const at = found.findIndex((l) => l.key === `f:${chipOf(r.point.text)}`);
    const caption = at >= 0 ? (found.length > 1 ? found[at]!.text : undefined) : r.tooth ? toothName(r.tooth, lang) : undefined;
    rows.push({ at: at >= 0 ? at : found.length, photo: { id: r.id, role: 'other', ...(caption ? { caption } : {}) } });
  }
  return rows.map((x, i) => ({ x, i })).sort((a, b) => a.x.at - b.x.at || a.i - b.i).map((r) => r.x.photo);
}
