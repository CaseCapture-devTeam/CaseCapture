import { z } from 'zod';
import { SPECIALTY_ID_RE } from './profile.js';

/**
 * TOOTH-CHART OPTION TREES. The two tooth charts of a case (what is in the mouth today = "findings", what the dentist plans = "plan")
 * pick from a tree of options: a root such as "Extraction" with sub-options ("surgical", then "with cyst"), at most three levels.
 * The console, the app and the server share this file, so it has NO web imports and no DOM.
 *
 * IDs: a root is a word (`extraction`, `postCore`, or `u_ab12cd34` for a dentist's own); a child is its parent's id plus a dot and one
 * more word (`extraction.surgical`, `extraction.surgical.cyst`). A tooth stores the LEAF id only. Roots are never renamed or deleted
 * (a built-in root can be `retired`, which only hides it from the picker; a tooth that holds it still shows it).
 *
 * LABEL SNAPSHOT: a saved chart carries `labels` for every option that is not part of the built-in tree, so a file opened on another
 * device, or after the option was deleted, still reads right. See `ToothOptionLabels`.
 */

// ---------------------------------------------------------------- constants

export const TOOTH_OPTION_TREE_VERSION = 1;
/** A root is one word; every child adds a dot and one more word. At most three words in all. */
export const TOOTH_OPTION_ID_RE = /^[A-Za-z][A-Za-z0-9_]{0,31}(\.[A-Za-z][A-Za-z0-9_]{0,31}){0,2}$/;
export const TOOTH_OPTION_MAX_DEPTH = 3;

export const TOOTH_OPTION_LIMITS = {
  /** Characters of a full name (in each language). */
  label: 60,
  /** Characters of a short name (summary table, legend, path). */
  short: 24,
  /** Letters of a badge mark. */
  badge: 3,
  /** Top-level options of one tree. */
  roots: 80,
  /** Sub-options of one option. */
  children: 16,
  /** Every option of one tree (findings and plan are counted apart). */
  perTree: 400,
  /** Label snapshots a chart keeps. */
  snapshotLabels: 200,
} as const;

/** The marks of the 13 built-in findings, by name. A findings option may reuse any of them. */
export const FINDING_SHAPES = ['missing', 'caries', 'restoration', 'rct', 'crown', 'abutment', 'pontic', 'implant', 'impacted', 'extraction', 'mobile', 'fractured', 'other'] as const;
/** The marks of the 21 built-in planned items, by name. A plan option may reuse any of them. */
export const PLAN_SHAPES = [
  'extraction',
  'restoration',
  'rct',
  'retreatment',
  'postCore',
  'crown',
  'onlay',
  'veneer',
  'bridgeAbutment',
  'bridgePontic',
  'implant',
  'scaling',
  'perioSurgery',
  'orthoMove',
  'whitening',
  'sealant',
  'pulpotomy',
  'ssc',
  'spaceMaintainer',
  'observe',
  'other',
] as const;
/** Eight plain shapes that mean nothing by themselves: for an option of the dentist's own. Both charts draw them. */
export const GENERIC_SHAPES = ['dot', 'ring', 'square', 'diamond', 'triangle', 'bar', 'hatch', 'star'] as const;

export type ToothOptionSide = 'findings' | 'plan';
export type FindingShape = (typeof FINDING_SHAPES)[number];
export type PlanShape = (typeof PLAN_SHAPES)[number];
export type GenericShape = (typeof GENERIC_SHAPES)[number];
export type MarkShape = FindingShape | PlanShape | GenericShape;

/** Every shape name (a name that sits in both lists, such as `crown`, is one entry: it means that side's own drawing). */
export const MARK_SHAPES: readonly MarkShape[] = [
  ...FINDING_SHAPES,
  'retreatment',
  'postCore',
  'onlay',
  'veneer',
  'bridgeAbutment',
  'bridgePontic',
  'scaling',
  'perioSurgery',
  'orthoMove',
  'whitening',
  'sealant',
  'pulpotomy',
  'ssc',
  'spaceMaintainer',
  'observe',
  ...GENERIC_SHAPES,
];

/** The shapes an option of this side may use. */
export const shapesFor = (side: ToothOptionSide): readonly MarkShape[] => [...(side === 'findings' ? FINDING_SHAPES : PLAN_SHAPES), ...GENERIC_SHAPES];

/** The ids of the built-in roots (a built-in root can be retired, never removed). */
export const BUILTIN_ROOT_IDS: Readonly<Record<ToothOptionSide, readonly string[]>> = { findings: FINDING_SHAPES, plan: PLAN_SHAPES };

export interface MarkColor {
  id: string;
  /** Print colour (hex without the #), the same in every theme: the exported picture never uses theme tokens. */
  print: string;
  /** The theme token the on-screen chart uses (light and dark follow it). */
  token: string;
}

/** The colours a mark can have. The first ten are the colours of the 13 built-in findings (so a built-in mark can be written as data). */
export const MARK_COLORS: readonly MarkColor[] = [
  { id: 'red', print: 'B91C1C', token: '--danger' },
  { id: 'coral', print: 'D4372C', token: '--danger' },
  { id: 'cyan', print: '0780A6', token: '--accent' },
  { id: 'sky', print: '0896C0', token: '--brand-cyan' },
  { id: 'violet', print: '6D5BD0', token: '--chart-2' },
  { id: 'amber', print: 'B7791F', token: '--warn' },
  { id: 'green', print: '047857', token: '--ok' },
  { id: 'slate', print: '475569', token: '--text-2' },
  { id: 'grey', print: '64748B', token: '--text-3' },
  { id: 'steel', print: '5C6879', token: '--text-3' },
  { id: 'ink', print: '16191F', token: '--text' },
];
export type MarkColorId = (typeof MARK_COLORS)[number]['id'];
export const isColorId = (x: unknown): boolean => MARK_COLORS.some((c) => c.id === x);
export const markColorOf = (id: string | undefined): MarkColor | undefined => MARK_COLORS.find((c) => c.id === id);

// ---------------------------------------------------------------- types

export interface OptionL10n {
  en: string;
  ar: string;
}

/** A shape from the lists above, or one to three letters on a small pill; the colour is optional (it then follows the parent's, then the default). */
export type ToothMark = { shape: MarkShape; color?: MarkColorId } | { badge: string; color?: MarkColorId };

/**
 * Where an option is meant to be used. `tooth` (the default when missing): on teeth. `mouth`: for the whole mouth, no teeth asked. `both`: either (scaling, whitening ...).
 * An OPTIONAL field: a tree published before it existed reads exactly as before, and it is never part of the published tree (the app puts its whole-mouth options in by code),
 * so an older app never meets it. A sub-option follows its parent when it says nothing.
 */
export type OptionScope = 'tooth' | 'mouth' | 'both';
export const OPTION_SCOPES: readonly OptionScope[] = ['tooth', 'mouth', 'both'];

export interface ToothOption {
  id: string;
  label: OptionL10n;
  /** Short name for tables, the legend and the path ("surgical"). Falls back to the label. */
  short?: OptionL10n;
  /**
   * What a dentist would call it when it stands alone, in a problem chip or a row ("Calculus", "Stains"), where the path ("Pocket · calculus", "Discoloured · surface stain")
   * reads oddly. Display only: ids, labels, paths and what a saved chart holds never change. See `plainOptionLabel`.
   */
  plain?: OptionL10n;
  mark?: ToothMark;
  children?: ToothOption[];
  /** Hidden from the picker unless a tooth holds it. */
  retired?: boolean;
  /** Where it is used (see `OptionScope`). Missing = `tooth`. */
  scope?: OptionScope;
}

export interface ToothOptionTree {
  v: 1;
  findings: ToothOption[];
  plan: ToothOption[];
  /** Per specialty, the root ids the picker shows first (the rest sit behind "More"). */
  firstBySpecialty: Record<string, { findings?: string[]; plan?: string[] }>;
}

/** The names of the options a chart holds that are not in the built-in tree: `{ [id]: { en, ar, mark? } }`. */
export type ToothOptionLabels = Record<string, { en: string; ar: string; mark?: ToothMark }>;

export type OptionLang = 'en' | 'ar';

// ---------------------------------------------------------------- schema

const E = {
  invalid: 'tooth_options_invalid',
  long: 'tooth_options_too_long',
  many: 'tooth_options_too_many',
  id: 'tooth_options_id_invalid',
  duplicate: 'tooth_options_duplicate',
  depth: 'tooth_options_too_deep',
  child: 'tooth_options_child_id',
  shape: 'tooth_options_shape_invalid',
  builtin: 'tooth_options_builtin_missing',
  first: 'tooth_options_first_unknown',
} as const;

export const BADGE_RE = /^[\p{L}\p{N}+\-#%]{1,3}$/u;

/** Checks of one side: unique ids, a child's id is its parent's plus one word, depth, the mark's shape, the total, the built-in roots. */
function checkSide(side: ToothOptionSide, nodes: readonly ToothOption[], ctx: z.RefinementCtx, path: (string | number)[]): Set<string> {
  const seen = new Set<string>();
  const allowed = new Set<string>(shapesFor(side));
  let total = 0;
  const walk = (list: readonly ToothOption[], parent: string | undefined, depth: number, at: (string | number)[]) => {
    list.forEach((n, i) => {
      const here = [...at, i];
      total += 1;
      if (seen.has(n.id)) ctx.addIssue({ code: 'custom', path: [...here, 'id'], message: E.duplicate });
      seen.add(n.id);
      const segments = n.id.split('.').length;
      if (segments !== depth) ctx.addIssue({ code: 'custom', path: [...here, 'id'], message: depth > TOOTH_OPTION_MAX_DEPTH ? E.depth : E.child });
      else if (parent !== undefined && (!n.id.startsWith(`${parent}.`) || n.id.slice(parent.length + 1).includes('.'))) ctx.addIssue({ code: 'custom', path: [...here, 'id'], message: E.child });
      if (n.mark && 'shape' in n.mark && !allowed.has(n.mark.shape)) ctx.addIssue({ code: 'custom', path: [...here, 'mark', 'shape'], message: E.shape });
      if (n.children?.length) {
        if (depth >= TOOTH_OPTION_MAX_DEPTH) ctx.addIssue({ code: 'custom', path: [...here, 'children'], message: E.depth });
        else walk(n.children, n.id, depth + 1, [...here, 'children']);
      }
    });
  };
  walk(nodes, undefined, 1, path);
  if (total > TOOTH_OPTION_LIMITS.perTree) ctx.addIssue({ code: 'custom', path, message: E.many });
  for (const id of BUILTIN_ROOT_IDS[side]) if (!nodes.some((n) => n.id === id)) ctx.addIssue({ code: 'custom', path, message: E.builtin });
  return seen;
}

/**
 * The Zod schemas, built on first use: the app reads and writes option trees without them (the tolerant parser below), so a bundler can
 * keep the schema objects out of the part of the app that loads first. `toothOptionTreeSchema` and `toothOptionLabelsSchema` are lazy
 * Zod types: `.safeParse` and `.parse` work as on any schema.
 */
let built: { tree: z.ZodType<ToothOptionTree>; labels: z.ZodType<ToothOptionLabels> } | undefined;
function schemas() {
  if (built) return built;
  const text = (max: number) => z.string(E.invalid).trim().min(1, E.invalid).max(max, E.long);
  const l10n = (max: number) => z.strictObject({ en: text(max), ar: text(max) }, E.invalid);
  const color = z.enum(MARK_COLORS.map((c) => c.id) as [string, ...string[]], E.invalid);

  const markSchema = z.union([
    z.strictObject({ shape: z.enum(MARK_SHAPES as [MarkShape, ...MarkShape[]], E.shape), color: color.optional() }, E.invalid),
    z.strictObject({ badge: z.string(E.invalid).regex(BADGE_RE, E.invalid).max(TOOTH_OPTION_LIMITS.badge, E.long), color: color.optional() }, E.invalid),
  ]);

  const optionSchema: z.ZodType<ToothOption> = z.lazy(() =>
    z.strictObject(
      {
        id: z.string(E.id).regex(TOOTH_OPTION_ID_RE, E.id),
        label: l10n(TOOTH_OPTION_LIMITS.label),
        short: l10n(TOOTH_OPTION_LIMITS.short).optional(),
        plain: l10n(TOOTH_OPTION_LIMITS.label).optional(),
        mark: markSchema.optional(),
        children: z.array(optionSchema, E.invalid).max(TOOTH_OPTION_LIMITS.children, E.many).optional(),
        retired: z.boolean(E.invalid).optional(),
        scope: z.enum(OPTION_SCOPES as [OptionScope, ...OptionScope[]], E.invalid).optional(),
      },
      E.invalid,
    ),
  ) as z.ZodType<ToothOption>;

  const sideList = z.array(optionSchema, E.invalid).max(TOOTH_OPTION_LIMITS.roots, E.many);
  const idList = z.array(z.string(E.id).regex(TOOTH_OPTION_ID_RE, E.id), E.invalid).max(TOOTH_OPTION_LIMITS.roots, E.many);


  const tree = z
    .strictObject(
      {
        v: z.literal(TOOTH_OPTION_TREE_VERSION, E.invalid),
        findings: sideList,
        plan: sideList,
        firstBySpecialty: z.record(z.string(E.invalid).regex(SPECIALTY_ID_RE, E.invalid), z.strictObject({ findings: idList.optional(), plan: idList.optional() }, E.invalid), E.invalid),
      },
      E.invalid,
    )
    .superRefine((tree, ctx) => {
      const roots = { findings: new Set(tree.findings.map((n) => n.id)), plan: new Set(tree.plan.map((n) => n.id)) };
      checkSide('findings', tree.findings, ctx, ['findings']);
      checkSide('plan', tree.plan, ctx, ['plan']);
      for (const [sp, first] of Object.entries(tree.firstBySpecialty)) {
        for (const side of ['findings', 'plan'] as const) {
          (first[side] ?? []).forEach((id, i) => {
            if (!roots[side].has(id)) ctx.addIssue({ code: 'custom', path: ['firstBySpecialty', sp, side, i], message: E.first });
          });
        }
      }
    });

  const labels = z
    .record(z.string(E.id).regex(TOOTH_OPTION_ID_RE, E.id), z.strictObject({ en: text(TOOTH_OPTION_LIMITS.label), ar: text(TOOTH_OPTION_LIMITS.label), mark: markSchema.optional() }, E.invalid), E.invalid)
    .refine((r) => Object.keys(r).length <= TOOTH_OPTION_LIMITS.snapshotLabels, E.many);


  built = { tree: tree as unknown as z.ZodType<ToothOptionTree>, labels: labels as unknown as z.ZodType<ToothOptionLabels> };
  return built;
}

/** A whole option tree: strict, with the structure checks (ids, depth, marks, limits, the built-in roots, the first-shown lists). */
export const toothOptionTreeSchema: z.ZodType<ToothOptionTree> = /* @__PURE__ */ z.lazy(() => schemas().tree);
/** The label snapshot a chart carries. */
export const toothOptionLabelsSchema: z.ZodType<ToothOptionLabels> = /* @__PURE__ */ z.lazy(() => schemas().labels);

// ---------------------------------------------------------------- tolerant reading

export const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

export const cleanText = (x: unknown, max: number): string | undefined => {
  if (typeof x !== 'string') return undefined;
  const t = x.trim().slice(0, max);
  return t || undefined;
};
export function cleanL10n(x: unknown, max: number): OptionL10n | undefined {
  if (!isRecord(x)) return undefined;
  const en = cleanText(x.en, max);
  const ar = cleanText(x.ar, max);
  if (!en && !ar) return undefined;
  return { en: en ?? ar!, ar: ar ?? en! };
}

/** A mark that is valid for this side, or undefined (a bad mark is dropped, the option stays). */
export function cleanMark(x: unknown, side?: ToothOptionSide): ToothMark | undefined {
  if (!isRecord(x)) return undefined;
  const colorId = typeof x.color === 'string' && isColorId(x.color) ? x.color : undefined;
  if (typeof x.shape === 'string') {
    const ok = side ? shapesFor(side).includes(x.shape as MarkShape) : MARK_SHAPES.includes(x.shape as MarkShape);
    return ok ? { shape: x.shape as MarkShape, ...(colorId ? { color: colorId } : {}) } : undefined;
  }
  if (typeof x.badge === 'string' && BADGE_RE.test(x.badge.trim())) return { badge: x.badge.trim(), ...(colorId ? { color: colorId } : {}) };
  return undefined;
}

/** Read one side of a stored tree: a bad option is dropped WITH its sub-options, nothing else; limits are applied, duplicates keep the first. */
function parseSide(raw: unknown, side: ToothOptionSide): ToothOption[] {
  const seen = new Set<string>();
  let total = 0;
  const read = (list: unknown, parent: string | undefined, depth: number, max: number): ToothOption[] => {
    if (!Array.isArray(list)) return [];
    const out: ToothOption[] = [];
    for (const r of list) {
      if (out.length >= max || total >= TOOTH_OPTION_LIMITS.perTree) break;
      if (!isRecord(r) || typeof r.id !== 'string' || !TOOTH_OPTION_ID_RE.test(r.id) || seen.has(r.id)) continue;
      if (r.id.split('.').length !== depth) continue;
      if (parent !== undefined && (!r.id.startsWith(`${parent}.`) || r.id.slice(parent.length + 1).includes('.'))) continue;
      const label = cleanL10n(r.label, TOOTH_OPTION_LIMITS.label);
      if (!label) continue;
      seen.add(r.id);
      total += 1;
      const short = cleanL10n(r.short, TOOTH_OPTION_LIMITS.short);
      const plain = cleanL10n(r.plain, TOOTH_OPTION_LIMITS.label);
      const mark = cleanMark(r.mark, side);
      const children = depth < TOOTH_OPTION_MAX_DEPTH ? read(r.children, r.id, depth + 1, TOOTH_OPTION_LIMITS.children) : [];
      out.push({
        id: r.id,
        label,
        ...(short ? { short } : {}),
        ...(plain ? { plain } : {}),
        ...(mark ? { mark } : {}),
        ...(children.length ? { children } : {}),
        ...(r.retired === true ? { retired: true } : {}),
        ...(typeof r.scope === 'string' && (OPTION_SCOPES as readonly string[]).includes(r.scope) ? { scope: r.scope as OptionScope } : {}),
      });
    }
    return out;
  };
  return read(raw, undefined, 1, TOOTH_OPTION_LIMITS.roots);
}

/** Whatever is stored (nothing, an old shape, garbage) → a tree that never throws. A bad option is dropped with its sub-options only. */
export function parseToothOptionTree(raw: unknown): ToothOptionTree {
  const rec = isRecord(raw) ? raw : {};
  const findings = parseSide(rec.findings, 'findings');
  const plan = parseSide(rec.plan, 'plan');
  const rootIds = { findings: new Set(findings.map((n) => n.id)), plan: new Set(plan.map((n) => n.id)) };
  const firstBySpecialty: ToothOptionTree['firstBySpecialty'] = {};
  if (isRecord(rec.firstBySpecialty)) {
    for (const [sp, v] of Object.entries(rec.firstBySpecialty)) {
      if (!SPECIALTY_ID_RE.test(sp) || !isRecord(v)) continue;
      const entry: { findings?: string[]; plan?: string[] } = {};
      for (const side of ['findings', 'plan'] as const) {
        const list = v[side];
        if (!Array.isArray(list)) continue;
        entry[side] = [...new Set(list.filter((x): x is string => typeof x === 'string' && rootIds[side].has(x)))];
      }
      if (entry.findings || entry.plan) firstBySpecialty[sp] = entry;
    }
  }
  return { v: 1, findings, plan, firstBySpecialty };
}

/** The label snapshot of a chart, read tolerantly: bad entries are dropped, at most 200 are kept. With `keep`, only those ids stay. */
export function parseToothLabels(raw: unknown, keep?: ReadonlySet<string>): ToothOptionLabels {
  const out: ToothOptionLabels = {};
  if (!isRecord(raw)) return out;
  for (const [id, v] of Object.entries(raw)) {
    if (Object.keys(out).length >= TOOTH_OPTION_LIMITS.snapshotLabels) break;
    if (!TOOTH_OPTION_ID_RE.test(id) || (keep && !keep.has(id)) || !isRecord(v)) continue;
    const l = cleanL10n(v, TOOTH_OPTION_LIMITS.label);
    if (!l) continue;
    const mark = cleanMark(v.mark);
    out[id] = { ...l, ...(mark ? { mark } : {}) };
  }
  return out;
}

// ---------------------------------------------------------------- reading a tree

export interface FlatOption {
  id: string;
  node: ToothOption;
  /** 1 = a root. */
  depth: number;
  parentId?: string;
  rootId: string;
}

/** Every option in pre-order (a root, then its sub-options, then the next root). */
export function flattenTree(nodes: readonly ToothOption[]): FlatOption[] {
  const out: FlatOption[] = [];
  const walk = (list: readonly ToothOption[], depth: number, parentId: string | undefined, rootId: string | undefined) => {
    for (const node of list) {
      const root = rootId ?? node.id;
      out.push({ id: node.id, node, depth, ...(parentId ? { parentId } : {}), rootId: root });
      if (node.children?.length) walk(node.children, depth + 1, node.id, root);
    }
  };
  walk(nodes, 1, undefined, undefined);
  return out;
}

/** The ids in pre-order: the rank of an option (what a chart sorts by). */
export const walkOrder = (nodes: readonly ToothOption[]): string[] => flattenTree(nodes).map((f) => f.id);

/** The root of an id: its first word. Works for ids the tree does not know (a deleted option, another device's own option). */
export const rootOf = (id: string): string => id.split('.')[0];
/** The id one level up, or undefined for a root. */
export function parentOf(id: string): string | undefined {
  const at = id.lastIndexOf('.');
  return at < 0 ? undefined : id.slice(0, at);
}
export const depthOf = (id: string): number => id.split('.').length;
/** The ids from the root down to this one (`a.b.c` → `a`, `a.b`, `a.b.c`). */
export const ancestorsOf = (id: string): string[] => {
  const parts = id.split('.');
  return parts.map((_, i) => parts.slice(0, i + 1).join('.'));
};
/** Where an option is used: its own `scope`, else the nearest parent's, else `tooth`. An id the tree lacks reads as `tooth`. */
export function optionScope(nodes: readonly ToothOption[], id: string): OptionScope {
  let scope: OptionScope = 'tooth';
  let list: readonly ToothOption[] = nodes;
  for (const a of ancestorsOf(id)) {
    const n = list.find((x) => x.id === a);
    if (!n) break;
    if (n.scope) scope = n.scope;
    list = n.children ?? [];
  }
  return scope;
}
/** True when `a` is `b` or one of its ancestors or descendants (they are the same branch of one tooth). */
export const isRelated = (a: string, b: string): boolean => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);

const byId = (nodes: readonly ToothOption[]): Map<string, ToothOption> => new Map(flattenTree(nodes).map((f) => [f.id, f.node]));

const nameIn = (l: OptionL10n, lang: OptionLang): string => l[lang] || l.en || l.ar;
const lastWord = (id: string): string => id.split('.').pop() ?? id;

/**
 * The full name of an option as two languages: the tree's label, else the chart's snapshot, else (the option is gone and nothing was
 * kept) the root's label plus the raw last word. Never empty.
 */
export function optionLabel(nodes: readonly ToothOption[], labels: ToothOptionLabels | undefined, id: string): OptionL10n {
  const node = byId(nodes).get(id);
  if (node) return node.label;
  const snap = labels?.[id];
  if (snap) return { en: snap.en, ar: snap.ar };
  const root = byId(nodes).get(rootOf(id));
  const rest = lastWord(id);
  if (root && rootOf(id) !== id) return { en: `${root.label.en} · ${rest}`, ar: `${root.label.ar} · ${rest}` };
  return { en: rest, ar: rest };
}

/** The short name of one word of a path (the node's `short`, else its label, else the snapshot, else the raw word). */
function segmentName(index: Map<string, ToothOption>, labels: ToothOptionLabels | undefined, id: string): OptionL10n {
  const node = index.get(id);
  if (node) return node.short ?? node.label;
  const snap = labels?.[id];
  if (snap) return { en: snap.en, ar: snap.ar };
  const w = lastWord(id);
  return { en: w, ar: w };
}

/** "Extraction · surgical · with cyst": the short names from the root down to this option, in both languages. */
export function pathLabels(nodes: readonly ToothOption[], labels: ToothOptionLabels | undefined, id: string, sep = ' · '): OptionL10n {
  const index = byId(nodes);
  const parts = ancestorsOf(id).map((a) => segmentName(index, labels, a));
  return { en: parts.map((p) => nameIn(p, 'en')).join(sep), ar: parts.map((p) => nameIn(p, 'ar')).join(sep) };
}

/** The short name of ONE option (not its path) in one language: the tree's short name, else its label, else the snapshot, else the raw word. */
export const segmentLabel = (nodes: readonly ToothOption[], labels: ToothOptionLabels | undefined, id: string, lang: OptionLang): string => nameIn(segmentName(byId(nodes), labels, id), lang);

/** `pathLabels` in one language. */
export const pathLabel = (nodes: readonly ToothOption[], labels: ToothOptionLabels | undefined, id: string, lang: OptionLang, sep = ' · '): string => nameIn(pathLabels(nodes, labels, id, sep), lang);

const WORD_RE = /[\p{L}\p{N}]+/gu;
/** The words of a name worth comparing (3 letters or more, lower case, a plural "s" dropped). */
const wordsOf = (s: string): string[] => (s.toLocaleLowerCase('en').match(WORD_RE) ?? []).filter((w) => w.length >= 3).map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w));
const withoutNote = (s: string): string => s.replace(/\s*\([^)]*\)\s*$/, '').trim() || s;

/**
 * How a dentist says an option when it stands alone ("Calculus", "Stains", "Pocket · grade 1"), in both languages: the option's own `plain` name; else, for a sub-option that already
 * carries a word of its main option ("Root caries" under Caries, "Fibre post" under Post & core), its own label without a note (the path would say the word twice); else the path.
 * Display only: never stored, so a saved chart reads the same whatever the names become. Never empty.
 */
export function plainOptionLabels(nodes: readonly ToothOption[], labels: ToothOptionLabels | undefined, id: string): OptionL10n {
  const index = byId(nodes);
  const node = index.get(id);
  const path = pathLabels(nodes, labels, id);
  if (!node) return path;
  if (node.plain) return { en: node.plain.en || path.en, ar: node.plain.ar || path.ar };
  const root = index.get(rootOf(id));
  if (!root || depthOf(id) !== 2 || node.children?.length) return path;
  const pick = (lang: OptionLang): string => {
    const own = withoutNote(node.label[lang] || '');
    if (!own) return path[lang];
    const rootWords = new Set([...wordsOf(root.label[lang] || ''), ...wordsOf(root.short?.[lang] || '')]);
    return wordsOf(own).some((w) => rootWords.has(w)) ? own : path[lang];
  };
  return { en: pick('en'), ar: pick('ar') };
}

/** `plainOptionLabels` in one language. */
export const plainOptionLabel = (nodes: readonly ToothOption[], labels: ToothOptionLabels | undefined, id: string, lang: OptionLang): string => nameIn(plainOptionLabels(nodes, labels, id), lang);

// ---------------------------------------------------------------- merging

/** A change to one option: only the fields given replace the base's; `children` are merged by id. A new option needs its `label`. */
export interface ToothOptionPatch {
  id: string;
  label?: OptionL10n;
  short?: OptionL10n;
  plain?: OptionL10n;
  mark?: ToothMark;
  retired?: boolean;
  children?: ToothOptionPatch[];
}
export interface ToothOptionOverlay {
  findings?: ToothOptionPatch[];
  plan?: ToothOptionPatch[];
  firstBySpecialty?: ToothOptionTree['firstBySpecialty'];
}

function mergeList(base: readonly ToothOption[] | undefined, patches: readonly ToothOptionPatch[] | undefined, parent: string | undefined): ToothOption[] {
  const list = (base ?? []).map((n) => ({ ...n }));
  for (const p of patches ?? []) {
    const at = list.findIndex((n) => n.id === p.id);
    if (at >= 0) {
      const cur = list[at];
      const children = p.children ? mergeList(cur.children, p.children, cur.id) : cur.children;
      list[at] = {
        ...cur,
        ...(p.label ? { label: p.label } : {}),
        ...(p.short ? { short: p.short } : {}),
        ...(p.plain ? { plain: p.plain } : {}),
        ...(p.mark ? { mark: p.mark } : {}),
        ...(p.retired !== undefined ? { retired: p.retired } : {}),
        ...(children?.length ? { children } : {}),
      };
      if (list[at].retired !== true) delete list[at].retired;
      continue;
    }
    // a new option: it needs a name, and a child's id must be its parent's plus one word
    if (!p.label || !TOOTH_OPTION_ID_RE.test(p.id)) continue;
    if (parent !== undefined && (!p.id.startsWith(`${parent}.`) || p.id.slice(parent.length + 1).includes('.'))) continue;
    if (parent === undefined && p.id.includes('.')) continue;
    const children = p.children ? mergeList(undefined, p.children, p.id) : undefined;
    list.push({
      id: p.id,
      label: p.label,
      ...(p.short ? { short: p.short } : {}),
      ...(p.plain ? { plain: p.plain } : {}),
      ...(p.mark ? { mark: p.mark } : {}),
      ...(children?.length ? { children } : {}),
      ...(p.retired ? { retired: true } : {}),
    });
  }
  // A list of patches that DEFINES every option of the base (each one carries its name: the owner's whole published tree) also sets their
  // order; a partial list, or one that only hides or adds (a dentist's changes), keeps the base order and appends the new ones.
  if (base?.length && patches?.length) {
    const order = new Map(patches.filter((p) => p.label).map((p, i) => [p.id, i]));
    if (base.every((n) => order.has(n.id))) list.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  }
  return list;
}

/**
 * A tree published BEFORE the app gained new built-in options lacks them. `mergeTrees` would still add them, but a list that does not name every
 * built-in option no longer decides the ORDER (it reads as a partial list), so the owner's own order and his own options would fall behind the new
 * ones. This hands the missing built-ins to the merge as part of the tree: a missing root goes just before "other" (the last root), a missing
 * sub-option at the end of its parent's list, each exactly as the app ships it. Returns the same tree when nothing is missing. Never throws.
 */
function fillList(list: readonly ToothOption[], builtin: readonly ToothOption[], root: boolean): ToothOption[] {
  if (!Array.isArray(list)) return [...builtin];
  const have = new Set(list.map((n) => n?.id));
  const out = list.map((n) => {
    const b = builtin.find((x) => x.id === n?.id);
    return b?.children && Array.isArray(n.children) ? { ...n, children: fillList(n.children, b.children, false) } : n;
  });
  const missing = builtin.filter((b) => !have.has(b.id));
  if (!missing.length) return out;
  const other = root ? out.findIndex((n) => n?.id === 'other') : -1;
  return other >= 0 ? [...out.slice(0, other), ...missing, ...out.slice(other)] : [...out, ...missing];
}
export function withBuiltinsFilled(tree: ToothOptionTree, builtin: ToothOptionTree, legacyFirst?: LegacyFirst): ToothOptionTree {
  const first = legacyFirst && isRecord(tree.firstBySpecialty) ? withoutUntouchedFirst(tree.firstBySpecialty, legacyFirst) : tree.firstBySpecialty;
  return { ...tree, findings: fillList(tree.findings, builtin.findings, true), plan: fillList(tree.plan, builtin.plan, true), firstBySpecialty: first };
}

export type FirstLists = ToothOptionTree['firstBySpecialty'];
export type LegacyFirst = Readonly<Record<string, { findings?: readonly string[]; plan?: readonly string[] }>>;

/**
 * The "shown first" lists of a published tree (or of a dentist's own options) without the ones nobody changed: a list for a specialty and side
 * that is IDENTICAL (same ids, same order) to the built-in list the app shipped before (`legacy`) was never customised, so it is left out and the
 * current built-in list shows instead. Any other list is a choice and stays; so does every list of a specialty `legacy` does not know.
 */
export function withoutUntouchedFirst(first: FirstLists, legacy: LegacyFirst): FirstLists {
  const out: FirstLists = {};
  for (const [sp, entry] of Object.entries(first)) {
    const old = Object.hasOwn(legacy, sp) ? legacy[sp] : undefined;
    const kept: { findings?: string[]; plan?: string[] } = {};
    for (const side of ['findings', 'plan'] as const) {
      const list = entry?.[side];
      if (!list) continue;
      const was = old?.[side];
      const same = !!was && was.length === list.length && was.every((id, i) => id === list[i]);
      if (!same) kept[side] = list;
    }
    if (kept.findings || kept.plan) out[sp] = kept;
  }
  return out;
}

/**
 * The base tree with an overlay on top: an option with the same id is replaced field by field (its sub-options merge the same way),
 * a new one is appended, `retired: true` hides one. Nothing is ever removed, so ids a saved chart holds stay readable.
 * `firstBySpecialty` of the overlay wins per specialty and per side. A level whose patches define (name) every option of the base (the owner's
 * whole published tree) also decides the order of that level.
 */
export function mergeTrees(base: ToothOptionTree, overlay?: ToothOptionOverlay): ToothOptionTree {
  if (!overlay) return base;
  const first: ToothOptionTree['firstBySpecialty'] = { ...base.firstBySpecialty };
  for (const [sp, v] of Object.entries(overlay.firstBySpecialty ?? {})) first[sp] = { ...(first[sp] ?? {}), ...v };
  return {
    v: 1,
    findings: mergeList(base.findings, overlay.findings, undefined),
    plan: mergeList(base.plan, overlay.plan, undefined),
    firstBySpecialty: first,
  };
}
