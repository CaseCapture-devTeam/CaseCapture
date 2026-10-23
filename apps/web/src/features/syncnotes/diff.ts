import { ORDER_SEG, fieldSeg, isObj, keyOf, keysOf, memberSeg, sameJson, type Seg } from './model';

/**
 * From "the case before" and "the case after" to the points that changed (docs/change-notes-sync-plan.md, 3.2 and 3.3). The unit of a note is NOT a guess: it follows five rules,
 * each of which was a real failure of the proof run.
 *
 *  1. A new plain object is never one note: it is written field by field, or a field another device added to it at the same moment would be wiped.
 *  2. A list whose members all have a distinct key (a chip's text, a plan row's id, a plain value) is a set of members: adding a member is a note, removing one is a note, and the
 *     ORDER of the list is a note of its own (the member keys in order, under the address of the list followed by `#`).
 *  3. A member that is an object with an `id` (a plan row) is opened up: a change inside it is a note about the point inside it.
 *  4. A few objects are records and always travel whole: a tick `{s, at}`, (`ATOMIC`).
 *  5. Anything else (a typed text, a number, a list without keys, a type change) is one note about the point.
 *
 * The fields that are not part of what the dentist edits in the editor (device bookkeeping, the trash, charges, sharing, the patient link, ...) are `EXCLUDED`: they never become notes and
 * keep travelling the whole-case way. A change to one of them is reported as `uncovered`, so the whole-case copy is still sent for it.
 */

/** The top-level fields of a case that notes never carry. */
export const EXCLUDED_FIELDS: ReadonlySet<string> = new Set([
  'id',
  'createdAt',
  'updatedAt',
  'editedAt',
  'autoAt',
  'deletedAt',
  'trashAct',
  'revivedAt',
  'chipLog',
  'driveFolderId',
  'driveSyncedAt',
  'dirty',
  'syncId',
  'countedAt',
  'charge',
  'exportedAt',
  'sharedAt',
  'shareAuto',
  'previewPhoto',
  'patientPage',
  'patientPageCharge',
  'team',
  'teamCharge',
  'videoCharge',
  'videoCleanCharge',
  'videoStudio',
  'sample',
  // Fields the whole-case merge treats in a way of its own (links and choices only ever grow, a removal needs the other copy's memory, rows are carried between keys, ...): they travel the
  // whole-case way, which is what knows those rules (storage/mergeFields.ts). A note that said "this link is gone" would win against that rule and lose data.
  'pointPhotos',
  'pointKinds',
  'problemPlans',
  'orthoGrowth',
]);

/**
 * Parts INSIDE a field that the whole-case merge also treats in a way of its own: the tooth charts (`widgets.teeth` with its groups of teeth chosen together, `widgets.teethPlan`): teeth that only the
 * other copy has come in, and the rows read from them carry photo links. Like the fields above they never become notes.
 */
export const EXCLUDED_WIDGETS: ReadonlySet<string> = new Set(['teeth', 'teethPlan']);

/** Is this point (or a part of it) one that notes never carry? */
export function isExcludedPath(p: readonly Seg[]): boolean {
  const first = p[0];
  if (first === undefined) return false;
  if (EXCLUDED_FIELDS.has(first.slice(1))) return true;
  return first === '.widgets' && p.length > 1 && EXCLUDED_WIDGETS.has(p[1]!.slice(1));
}

/** Records that are written whole (never half from one device and half from another). A `*` matches one part. */
const ATOMIC: ReadonlyArray<readonly string[]> = [
  ['.journey', '.marks', '*'],
];

export function isAtomicPath(p: readonly Seg[]): boolean {
  return ATOMIC.some((pattern) => pattern.length === p.length && pattern.every((s, i) => s === '*' || s === p[i]));
}

/** What one point's change is: the address, and either a new value or its removal. */
export interface RawOp {
  p: Seg[];
  v?: unknown;
  x?: 1;
}

const isMember = (p: readonly Seg[]): boolean => p.length > 0 && p[p.length - 1]!.startsWith('[');

function diffValue(p: Seg[], a: unknown, b: unknown, out: RawOp[]): void {
  if (sameJson(a, b) || isExcludedPath(p)) return;
  const element = isMember(p);
  if (a === undefined) {
    // A new plain object (or a new list of keyed members) is not one write: what is inside it is written point by point.
    if (isObj(b) && !isAtomicPath(p) && !element) {
      for (const k of Object.keys(b)) diffValue([...p, fieldSeg(k)], undefined, b[k], out);
      return;
    }
    if (Array.isArray(b) && !element && b.length > 0) {
      const keys = keysOf(b);
      if (keys) {
        for (let i = 0; i < b.length; i++) out.push({ p: [...p, memberSeg(keys[i]!)], v: b[i] });
        out.push({ p: [...p, ORDER_SEG], v: keys });
        return;
      }
    }
    out.push({ p, v: b });
    return;
  }
  if (b === undefined) {
    // A removed plain object is not one removal (that would also remove what another device put inside it): its points are removed one by one.
    if (isObj(a) && !isAtomicPath(p) && !element) {
      for (const k of Object.keys(a)) diffValue([...p, fieldSeg(k)], a[k], undefined, out);
      return;
    }
    out.push({ p, x: 1 });
    return;
  }
  if (isObj(a) && isObj(b) && !isAtomicPath(p)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) diffValue([...p, fieldSeg(k)], a[k], b[k], out);
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const ak = keysOf(a);
    const bk = keysOf(b);
    if (ak && bk) {
      const was = new Map(a.map((x, i) => [ak[i]!, x]));
      const now = new Map(b.map((x, i) => [bk[i]!, x]));
      let touched = false;
      for (const [k, x] of now) {
        const before = was.get(k);
        if (before === undefined) {
          out.push({ p: [...p, memberSeg(k)], v: x });
          touched = true;
        } else if (!sameJson(before, x)) {
          // A member with an id (a plan row) is opened up; a chip or a plain value is one point.
          if (isObj(before) && isObj(x) && typeof x.id === 'string' && typeof before.id === 'string') diffValue([...p, memberSeg(k)], before, x, out);
          else {
            out.push({ p: [...p, memberSeg(k)], v: x });
            touched = true;
          }
        }
      }
      for (const k of was.keys()) {
        if (!now.has(k)) {
          out.push({ p: [...p, memberSeg(k)], x: 1 });
          touched = true;
        }
      }
      // The order is its own note whenever a member was written (added, changed, removed) or the order changed: a member that has a note of its own is then always named by an order note
      // (see apply.ts), so it keeps its place.
      if (touched || ak.some((k, i) => k !== bk[i])) out.push({ p: [...p, ORDER_SEG], v: bk });
      return;
    }
  }
  out.push({ p, v: b });
}

/** The points of the case that changed from `before` to `after`, as raw notes (no clock yet). Fields that notes never carry are left out. */
export function diffCase(before: unknown, after: unknown): RawOp[] {
  const out: RawOp[] = [];
  const a = isObj(before) ? before : {};
  const b = isObj(after) ? after : {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (EXCLUDED_FIELDS.has(k)) continue;
    diffValue([fieldSeg(k)], a[k], b[k], out);
  }
  return out;
}

/** Did a field that notes never carry change? Then the whole-case copy must still be sent for this save. */
export function excludedChanged(before: unknown, after: unknown): boolean {
  const a = isObj(before) ? before : {};
  const b = isObj(after) ? after : {};
  for (const k of EXCLUDED_FIELDS) {
    // (The anonymous id, the bookkeeping and the clock fields are not edits: they never count as a change the other devices must be told.)
    if (k === 'updatedAt' || k === 'editedAt' || k === 'autoAt' || k === 'chipLog' || k === 'driveFolderId' || k === 'driveSyncedAt' || k === 'dirty') continue;
    if (!sameJson(a[k], b[k])) return true;
  }
  const wa = isObj(a.widgets) ? a.widgets : {};
  const wb = isObj(b.widgets) ? b.widgets : {};
  for (const k of EXCLUDED_WIDGETS) if (!sameJson(wa[k], wb[k])) return true;
  return false;
}

export { keyOf };
