/**
 * What a dentist can change about the tooth-chart options (My templates > Tooth chart): their own options, the standard options they hid,
 * and what each specialty shows first. It is ONE set per dentist, shared by all their specialties, kept in the device database under
 * `toothOptions.mine`; it travels in the Google Drive library, the .ccbackup and the account's library file like every other setting.
 *
 * This file is read by the main bundle (the stores, the library sync, the backup merge): it holds only types, limits and small pure helpers,
 * and must not import the built-in option tree (that big table loads with the tooth chart). The Zod schema and the tolerant reader live in
 * `packages/shared/src/myToothOptions.ts` because the library file needs them too.
 */
import {
  MY_TOOTH_OPTIONS_KEY,
  MY_TOOTH_OPTION_LIMITS,
  TOOTH_OPTION_LIMITS,
  TOOTH_OPTION_MAX_DEPTH,
  depthOf,
  emptyMyToothOptions,
  hiddenKey,
  isMyToothOptionsEmpty,
  isOwnOptionId,
  myToothOptionsSchema,
  parentOf,
  parseMyToothOptions,
  readHiddenKey,
  type MyToothOptions,
  type OwnToothOption,
  type OwnWholeOption,
  type ToothMark,
  type ToothOptionOverlay,
  type ToothOptionPatch,
  type ToothOptionSide,
} from '@casecapture/shared';
import type { NodeChange } from '@/features/toothOptions/types';

export { MY_TOOTH_OPTIONS_KEY, MY_TOOTH_OPTION_LIMITS, emptyMyToothOptions, hiddenKey, isMyToothOptionsEmpty, parseMyToothOptions };
export type { MyToothOptions, OwnToothOption, OwnWholeOption };

type Side = ToothOptionSide;

/** Did the dentist ever save anything (even "nothing", after a reset)? Such a value is what the library carries and what the newer copy wins by. */
export const hasMyToothOptions = (m: MyToothOptions | null | undefined): m is MyToothOptions => !!m && m.updatedAt > 0;

// ---------------------------------------------------------------- checking

export interface MyOptionsIssue {
  /** Path in the stored value (`plan.3.label.en`); the editor uses it as the field's path. */
  path: string;
  /** One of the console's problem codes (the same sentences are shown). */
  code: 'required' | 'too_long' | 'too_many' | 'duplicate' | 'invalid_format' | 'invalid_value' | 'unknown_key' | 'invalid_type';
}

const CODES: Record<string, MyOptionsIssue['code']> = {
  my_tooth_options_too_long: 'too_long',
  my_tooth_options_too_many: 'too_many',
  my_tooth_options_id_invalid: 'invalid_format',
  my_tooth_options_duplicate: 'duplicate',
  my_tooth_options_too_deep: 'invalid_value',
  my_tooth_options_shape_invalid: 'invalid_value',
  my_tooth_options_not_own: 'invalid_value',
  my_tooth_options_invalid: 'invalid_value',
};

/** Every rule the value breaks (the strict schema the library file also uses). An empty list means it can be saved. */
export function validateMyToothOptions(m: MyToothOptions): MyOptionsIssue[] {
  const r = myToothOptionsSchema.safeParse(m);
  if (r.success) return [];
  const out: MyOptionsIssue[] = [];
  const seen = new Set<string>();
  for (const issue of r.error.issues) {
    const keys = issue.code === 'unrecognized_keys' ? issue.keys.map((k) => [...issue.path, k]) : [issue.path];
    for (const p of keys) {
      const path = p.map(String).join('.');
      const code: MyOptionsIssue['code'] =
        issue.code === 'unrecognized_keys'
          ? 'unknown_key'
          : issue.code === 'too_small'
            ? 'required'
            : issue.code === 'too_big'
              ? issue.origin === 'array' ? 'too_many' : 'too_long'
              : issue.code === 'invalid_type'
                ? 'invalid_type'
                : (CODES[issue.message] ?? 'invalid_value');
      if (seen.has(`${path}|${code}`)) continue;
      seen.add(`${path}|${code}`);
      out.push({ path, code });
    }
  }
  return out;
}

/** The first problem per path (what the editor's fields read). */
export const issueMapOf = (issues: readonly MyOptionsIssue[]): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const i of issues) if (!(i.path in out)) out[i.path] = i.code;
  return out;
};

// ---------------------------------------------------------------- the dentist's own treatments for problems not on a tooth ("whole mouth")

/** Their own whole-mouth treatments, in the order they were made (retired ones included). */
export const wholeOf = (m: MyToothOptions | null | undefined): readonly OwnWholeOption[] => m?.whole ?? [];

/** Can another whole-mouth treatment be made? */
export const canAddWhole = (m: MyToothOptions): boolean => wholeOf(m).length < MY_TOOTH_OPTION_LIMITS.perTree && wholeOf(m).filter((n) => !n.retired).length < MY_TOOTH_OPTION_LIMITS.active;

/** Add (or, with an id it has, replace) one whole-mouth treatment. The time still moves forward, so the other devices take it. */
export function setWhole(m: MyToothOptions, entry: OwnWholeOption, at: number): MyToothOptions {
  const list = wholeOf(m);
  const next = list.some((n) => n.id === entry.id) ? list.map((n) => (n.id === entry.id ? entry : n)) : [...list, entry];
  return touch({ ...m, whole: next }, at);
}

/** Stop offering one (or bring it back). Nothing is ever deleted: a case may hold its words. */
export function retireWhole(m: MyToothOptions, id: string, retired: boolean, at: number): MyToothOptions {
  return touch({ ...m, whole: wholeOf(m).map((n) => (n.id === id ? (retired ? { ...n, retired: true as const } : (({ retired: _r, ...rest }) => rest)(n)) : n)) }, at);
}

// ---------------------------------------------------------------- reading

/** Is the option named (a new one has no name until the dentist types it)? */
export const isNamed = (n: Pick<OwnToothOption, 'label'>): boolean => n.label.en.trim() !== '' || n.label.ar.trim() !== '';

/** Own options that are not retired, in one chart. */
export const activeCount = (m: MyToothOptions, side: Side): number => m[side].filter((n) => !n.retired).length;

/** Can another own option be made in this chart? (`parentId` = the parent; its depth is looked at too. The parent's current number of sub-options is the caller's to know.) */
export function canAddOwn(m: MyToothOptions, side: Side, parentId?: string): boolean {
  if (m[side].length >= MY_TOOTH_OPTION_LIMITS.perTree || activeCount(m, side) >= MY_TOOTH_OPTION_LIMITS.active) return false;
  return !parentId || depthOf(parentId) < TOOTH_OPTION_MAX_DEPTH;
}

/** The maximum of sub-options one option holds (built-in, published and own together). */
export const MAX_CHILDREN = TOOTH_OPTION_LIMITS.children;

/**
 * The dentist's changes as an overlay for `mergeTrees`: their own options (a sub-option of a standard option sits under a bare patch of its
 * parent) and the standard options they hid (`retired`). An own option without a name yet is left out, with everything under it, so the charts never show an
 * empty chip (`includeUnnamed`: the editor's own view, which must show it so the name can be typed). The order of each level is the order the options were made in.
 */
export function overlayOf(m: MyToothOptions | null | undefined, opts: { includeUnnamed?: boolean } = {}): ToothOptionOverlay | undefined {
  if (!m || isMyToothOptionsEmpty(m)) return undefined;
  const build = (side: Side): ToothOptionPatch[] => {
    const nodes = new Map<string, ToothOptionPatch>();
    const roots: ToothOptionPatch[] = [];
    const ensure = (id: string): ToothOptionPatch => {
      let n = nodes.get(id);
      if (n) return n;
      n = { id };
      nodes.set(id, n);
      const parent = parentOf(id);
      if (parent) {
        const p = ensure(parent);
        (p.children ??= []).push(n);
      } else roots.push(n);
      return n;
    };
    const unnamed = new Set(opts.includeUnnamed ? [] : m[side].filter((o) => !isNamed(o)).map((o) => o.id));
    for (const o of m[side]) {
      // an unnamed option, and anything under it, is not offered yet
      if ([...unnamed].some((u) => o.id === u || o.id.startsWith(`${u}.`))) continue;
      const n = ensure(o.id);
      n.label = o.label;
      if (o.short) n.short = o.short;
      if (o.mark) n.mark = o.mark;
      if (o.retired) n.retired = true;
    }
    for (const key of m.hidden) {
      const h = readHiddenKey(key);
      if (h?.side === side) ensure(h.id).retired = true; // an id the tree lacks (an option the owner no longer lists) changes nothing
    }
    return roots;
  };
  return { findings: build('findings'), plan: build('plan'), firstBySpecialty: m.firstBySpecialty };
}

// ---------------------------------------------------------------- changing (pure: every function returns a new value)

const touch = (m: MyToothOptions, at: number): MyToothOptions => ({ ...m, updatedAt: Math.max(at, m.updatedAt + 1) });

/** Add an own option (its id made by the caller with `newOptionId`): at the end of the list; a root starts with a plain dot, a sub-option inherits. The name is typed next. */
export function addOwn(m: MyToothOptions, side: Side, id: string, at: number): MyToothOptions {
  const fresh: OwnToothOption = { id, label: { en: '', ar: '' }, ...(parentOf(id) ? {} : { mark: { shape: 'dot' } as ToothMark }) };
  return touch({ ...m, [side]: [...m[side], fresh] }, at);
}

export function changeOwn(m: MyToothOptions, side: Side, id: string, change: NodeChange, at: number): MyToothOptions {
  return touch(
    {
      ...m,
      [side]: m[side].map((n) => {
        if (n.id !== id) return n;
        const next: OwnToothOption = { ...n };
        if (change.label) next.label = change.label;
        if (change.short === null) delete next.short;
        else if (change.short) next.short = change.short;
        if (change.mark === null) delete next.mark;
        else if (change.mark) next.mark = change.mark;
        return next;
      }),
    },
    at,
  );
}

/** Retire an own option (or bring it back). Nothing is ever deleted: a case may hold it. */
export function retireOwn(m: MyToothOptions, side: Side, id: string, retired: boolean, at: number): MyToothOptions {
  return touch(
    {
      ...m,
      [side]: m[side].map((n) => {
        if (n.id !== id) return n;
        const { retired: _old, ...rest } = n;
        return retired ? { ...rest, retired: true } : rest;
      }),
    },
    at,
  );
}

/** Hide a standard option from the picker (or show it again). */
export function setHidden(m: MyToothOptions, side: Side, id: string, hidden: boolean, at: number): MyToothOptions {
  const key = hiddenKey(side, id);
  const has = m.hidden.includes(key);
  if (hidden === has) return m;
  return touch({ ...m, hidden: hidden ? [...m.hidden, key] : m.hidden.filter((h) => h !== key) }, at);
}

/** Is this standard option hidden by the dentist? */
export const isHidden = (m: MyToothOptions, side: Side, id: string): boolean => m.hidden.includes(hiddenKey(side, id));

/** What a specialty shows first, for one chart. */
export function setFirst(m: MyToothOptions, specialty: string, side: Side, ids: readonly string[], at: number): MyToothOptions {
  const entry = { ...m.firstBySpecialty[specialty], [side]: [...new Set(ids)] };
  return touch({ ...m, firstBySpecialty: { ...m.firstBySpecialty, [specialty]: entry } }, at);
}

/** Back to the standard order of one specialty and chart. */
export function resetFirst(m: MyToothOptions, specialty: string, side: Side, at: number): MyToothOptions {
  const entry = { ...m.firstBySpecialty[specialty] };
  delete entry[side];
  const first = { ...m.firstBySpecialty };
  if (entry.findings || entry.plan) first[specialty] = entry;
  else delete first[specialty];
  return touch({ ...m, firstBySpecialty: first }, at);
}

/** Forget every change (the standard options only). The time still moves forward, so the other devices take the reset too. */
export const resetAll = (m: MyToothOptions, at: number): MyToothOptions => touch({ ...emptyMyToothOptions(), updatedAt: m.updatedAt }, at);

/** The newer of two copies, as a whole (a tie keeps the first). */
export const newerOf = (a: MyToothOptions | null | undefined, b: MyToothOptions | null | undefined): MyToothOptions | null => (hasMyToothOptions(a) && hasMyToothOptions(b) ? (b.updatedAt > a.updatedAt ? b : a) : hasMyToothOptions(a) ? a : hasMyToothOptions(b) ? b : null);

export { isOwnOptionId };
