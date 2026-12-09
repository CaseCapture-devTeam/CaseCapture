import type { ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord, PointPhotoRef } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import type { Lang } from '@/features/specialties/widgets/schema';
import { slotKey } from '@/features/templates/identity';
import { chipKey } from '@/lib/chipAlias';
import { deriveDiagnosis, diagnosisLang, type DiagnosisItem } from './cycle/autoDiagnosis';
import { kindResolver, type KindBy, type KindOf, type PointKind } from './cycle/pointKind';
import { parsePointPhotos, pointKeyOfChip, pointKeyOfItem } from './pointPhotos';
import { withRowLinks } from './rowLinks';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The diagnosis of a case as a list of points, with the photos linked to each (the links themselves: pointPhotos.ts). One reader for the Diagnose screen, the Photos album,
 * the tooth pop-up and every file.
 */

/** One point of the diagnosis, for every screen and every file. */
export interface DiagnosisPoint {
  /** `i:<tool>|<item id>` or `c:<chipKey(text)>` (see pointPhotos.ts). */
  key: string;
  /** The words of the point: the chip's text. */
  text: string;
  /** The teeth of the point (FDI, chart order): a tooth-chart finding's teeth; empty for a typed point and for a finding that is not about teeth. */
  teeth: string[];
  /** The point is a key finding (a key finding with these words exists). */
  isKey: boolean;
  /** The problem-list column it sits in (its label), when it has a problem chip. */
  column?: string;
  /** A FINDING (a normal or neutral state, waits for no treatment) or a PROBLEM. The dentist's flip (`kindBy: 'you'`) wins over the app's guess (`'app'`, see cycle/pointKind.ts). */
  kind: PointKind;
  kindBy: KindBy;
  /** Its photos that still exist and may be shown (when `photoIds` was given), in the order they were added. */
  photos: PointPhotoRef[];
}

export interface DiagnosisPointsOptions {
  /** The photos that exist and may be shown (ids). When given, a link to any other photo is not returned. Without it every stored link is returned. */
  photoIds?: ReadonlySet<string>;
  /** The diagnosis items when the caller already worked them out (`useCycleView().items`); else they are derived. */
  items?: readonly DiagnosisItem[];
  /** How a point's kind is decided; default: the case's own flips, else the app's guess (the team page reads the lead's result instead). */
  kindOf?: KindOf;
}

/** The `_auto` memory says the dentist took this record's chips out of his diagnosis (see cycle/sync.ts). Read here without importing the sync (it needs the stores). */
function takenOut(widgets: CaseRecord['widgets'] | undefined, tool: string, id: string, from?: string): boolean {
  const data = widgets?.[tool];
  // a row of an option that used to be ONE row follows what was decided for that one row until the rows have a memory of their own
  const memory = isObj(data) && isObj(data._auto) ? (data._auto[id] ?? (from ? data._auto[from] : undefined)) : undefined;
  return isObj(memory) && (memory.off === true || memory.key === 'off');
}

/**
 * The diagnosis of a case as an ordered list of points, one reader for the Diagnose screen, the Photos album, the pop-ups and every file:
 *  1. the records' items, in `deriveDiagnosis` order, except those the dentist took out of his diagnosis (the `_auto` memory says "off" and no chip says the same words);
 *  2. then the key findings he typed that no item wrote, in their order;
 *  3. then the problem chips he typed that no item wrote, column by column.
 * The same words in the key findings and in the problem list are ONE point. A link to a photo that is gone (or not in `photoIds`) is not returned. A point that no longer exists is
 * not listed, but its links stay stored: nothing is destroyed by a passing state (a record cleared and filled again, a chip deleted and typed again).
 */
export function diagnosisPoints(c0: CaseRecord, sp: Specialty, tree: ToothOptionTree, lang: Lang = diagnosisLang(c0), opts: DiagnosisPointsOptions = {}): DiagnosisPoint[] {
  const items = opts.items ?? deriveDiagnosis(c0, sp, tree, lang);
  // what is linked to a row that is no longer there (an option that used to be one row) is read as if it were already carried to the rows that hold its teeth
  const c = withRowLinks(c0, items);
  const pp = parsePointPhotos(c.pointPhotos);
  const kindOf = opts.kindOf ?? kindResolver(c, sp);
  const photosOf = (key: string): PointPhotoRef[] => (pp?.points[key] ?? []).filter((x) => !opts.photoIds || opts.photoIds.has(x.id)).map((x) => ({ ...x }));

  const chips: Array<{ text: string; column: string }> = [];
  sp.problem.forEach((col, i) => {
    if (!col.label.trim()) return;
    for (const tag of c.problem?.[slotKey(col, i)] ?? []) if (tag.text.trim()) chips.push({ text: tag.text, column: col.label });
  });
  const findings = (c.findings ?? []).filter((f) => f.text.trim());
  const columnOf = (text: string): string | undefined => chips.find((x) => chipKey(x.text) === chipKey(text))?.column;
  const isKeyText = (text: string) => findings.some((f) => chipKey(f.text) === chipKey(text));

  const out: DiagnosisPoint[] = [];
  const seen = new Set<string>();
  const words = new Set<string>();
  const push = (key: string, text: string, teeth: readonly string[], item?: DiagnosisItem) => {
    if (seen.has(key)) return;
    seen.add(key);
    words.add(chipKey(text));
    // a row of an option that used to be one row: the chip and the key finding of that one row (an older case, an older device) are the row's own until the sync rewrites them
    const before = item?.merged ?? [];
    for (const m of before) words.add(chipKey(m));
    const column = columnOf(text) ?? before.map(columnOf).find((x) => x !== undefined);
    const { kind, by } = kindOf({ key, text, ...(column ? { column } : {}), ...(item ? { item } : {}) });
    out.push({ key, text, teeth: [...teeth], isKey: isKeyText(text) || before.some(isKeyText), ...(column ? { column } : {}), kind, kindBy: by, photos: photosOf(key) });
  };

  for (const item of items) {
    const said = !!columnOf(item.text) || isKeyText(item.text) || (item.merged ?? []).some((m) => !!columnOf(m) || isKeyText(m));
    if (!said && takenOut(c.widgets, item.tool, item.id, item.from)) continue;
    push(pointKeyOfItem(item), item.text, item.teeth ?? [], item);
  }
  for (const f of findings) if (!words.has(chipKey(f.text))) push(pointKeyOfChip(f.text), f.text, []);
  for (const chip of chips) if (!words.has(chipKey(chip.text))) push(pointKeyOfChip(chip.text), chip.text, []);
  return out;
}

/** The point whose words are `text` (a chip of the key findings or the problem list), or undefined. */
export const pointOfText = (points: readonly DiagnosisPoint[], text: string): DiagnosisPoint | undefined => points.find((p) => chipKey(p.text) === chipKey(text));

/** The tooth a photo taken for this point is about: the point's only tooth, or none (several teeth, or none). */
export const soleTooth = (point: Pick<DiagnosisPoint, 'teeth'>): string | undefined => (point.teeth.length === 1 ? point.teeth[0] : undefined);
