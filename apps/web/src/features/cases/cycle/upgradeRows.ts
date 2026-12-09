import type { CaseRecord } from '@/domain/types';
import { TEETH_TOOL, deriveDiagnosis } from './autoDiagnosis';
import { carryLinksOnDraft, contextOf, hasAutoMemory, readAuto, syncDiagnosis } from './sync';
import { forKeysOf } from '../journey';
import { heirsOf, rowRefsOf } from '../rowLinks';

/**
 * A case opened in the editor that was made before the tooth chart's rows existed (or on a device that does not know them) holds links and decisions under the old ROW of an option (the
 * option on all its teeth as one row). They are carried to the rows of today, IN MEMORY, the moment the case opens: the photos, the finding-or-problem choice and the whole-mouth treatments
 * of the old row go to the rows that hold its teeth (see rowLinks.ts), and the chip and the key finding the app wrote for it are replaced by the rows' own (see `syncDiagnosis`). Nothing is
 * saved by opening: the next change the dentist makes saves it, and a case he only looks at stays exactly as it was on disk and on his other devices.
 * Returns the upgraded copy, or null when there is nothing to move (the case itself is never changed).
 */
export function upgradeRows(c: CaseRecord): CaseRecord | null {
  const raw = c.widgets?.[TEETH_TOOL];
  if (!raw || typeof raw !== 'object') return null;
  const memory = readAuto(raw);
  const links = [...Object.keys(c.pointPhotos?.points ?? {}), ...Object.keys(c.pointKinds?.k ?? {}), ...Object.keys(c.problemPlans ?? {}), ...forKeysOf(c.journey)].some((k) => k.startsWith('i:teeth|'));
  if (!links && !Object.keys(memory).length) return null;

  const ctx = contextOf(c);
  const items = deriveDiagnosis(c, ctx.sp, ctx.tree, ctx.lang, { taught: ctx.taught });
  const rows = rowRefsOf(items);
  if (!rows.length) return null;
  const ids = new Set(rows.map((r) => r.id));
  const goneMemory = hasAutoMemory(c.widgets) && Object.keys(memory).some((id) => !ids.has(id) && heirsOf(id, rows).length > 0);
  if (!links && !goneMemory) return null;

  const d = structuredClone(c);
  const moved = carryLinksOnDraft(d);
  if (goneMemory) syncDiagnosis(d, ctx);
  return moved || goneMemory ? d : null;
}
