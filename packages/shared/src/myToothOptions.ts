import { z } from 'zod';
import { SPECIALTY_ID_RE } from './profile.js';
import {
  BADGE_RE,
  MARK_COLORS,
  MARK_SHAPES,
  TOOTH_OPTION_ID_RE,
  TOOTH_OPTION_LIMITS,
  TOOTH_OPTION_MAX_DEPTH,
  cleanL10n,
  cleanMark,
  isRecord,
  shapesFor,
  type MarkShape,
  type ToothOption,
  type ToothOptionSide,
} from './toothOptions.js';

/**
 * A DENTIST'S OWN TOOTH-CHART OPTIONS ("My templates > Tooth chart"). One set per dentist, shared by all their specialties; it lives on the
 * device (key `toothOptions.mine`), travels in the Google Drive library and the .ccbackup like every other setting, and is one optional
 * section of the library file the account keeps (see library.ts).
 *
 * Vocabulary only: names of treatments and findings, a mark, a first-shown order. Nothing here can hold a patient (the schema is strict and
 * every text is short).
 *
 * SHAPE. The own options are two FLAT lists (one per chart). An entry's id says where it sits: a root is `u_` + 8 base36 characters, a
 * sub-option adds a dot and its own such word to its parent's id (`extraction.u_ab12cd34`, or under another own option). The parent may be a
 * built-in option, one of the owner's, or another own option. `hidden` lists standard options (built-in or the owner's) the dentist took out of
 * the picker. Nothing is ever deleted: an own option that is taken away is `retired` (a tooth that holds it still shows it).
 */

export const MY_TOOTH_OPTIONS_VERSION = 1;
/** The kv key on the device. Not device-only: it travels with the library. */
export const MY_TOOTH_OPTIONS_KEY = 'toothOptions.mine';

export const MY_TOOTH_OPTION_LIMITS = {
  /** Own options that are not retired, per chart. */
  active: 40,
  /** Own options including retired ones, per chart. */
  perTree: 120,
  /** Standard options the dentist hid. */
  hidden: 400,
  /** The section as JSON text, inside the library file. */
  bytes: 32 * 1024,
} as const;

/** A hidden standard option is written `<chart>:<id>` (`plan:crown.zirconia`): the two charts may use the same id for different options. */
export const HIDDEN_OPTION_RE = new RegExp(`^(?:findings|plan):${TOOTH_OPTION_ID_RE.source.slice(1, -1)}$`);
export const hiddenKey = (side: ToothOptionSide, id: string): string => `${side}:${id}`;
/** The id and chart of a hidden entry, or undefined when it is not one. */
export function readHiddenKey(key: string): { side: ToothOptionSide; id: string } | undefined {
  if (!HIDDEN_OPTION_RE.test(key)) return undefined;
  const cut = key.indexOf(':');
  return { side: key.slice(0, cut) as ToothOptionSide, id: key.slice(cut + 1) };
}

/** The last word of an own option's id. */
export const OWN_OPTION_WORD_RE = /^u_[0-9a-z]{8}$/;

/** One own option: like a `ToothOption`, but flat (its sub-options are separate entries). */
export type OwnToothOption = Omit<ToothOption, 'children'>;

/**
 * One own treatment for the problems that are NOT tied to a tooth (Plan > Other problems > Choose a treatment > Add your own): like an own plan option, plus the plan row it goes in
 * ("Appliance", "Special procedure"; empty or a row the specialty lacks: it sits in "My own"). A flat list of roots, never anything under them.
 */
export type OwnWholeOption = OwnToothOption & { row?: string };

export interface MyToothOptions {
  v: 1;
  findings: OwnToothOption[];
  plan: OwnToothOption[];
  /** The dentist's own treatments for problems that are not on a tooth ("whole mouth"); left out while there are none. */
  whole?: OwnWholeOption[];
  /** Standard options (built-in or published by the owner) the dentist hid, written `<chart>:<id>` (see `hiddenKey`). */
  hidden: string[];
  /** Per specialty, the root ids this dentist wants shown first (own, built-in or the owner's). */
  firstBySpecialty: Record<string, { findings?: string[]; plan?: string[] }>;
  /** Epoch milliseconds of the last change; the newer of two copies wins as a whole. */
  updatedAt: number;
}

export const emptyMyToothOptions = (): MyToothOptions => ({ v: 1, findings: [], plan: [], hidden: [], firstBySpecialty: {}, updatedAt: 0 });

/** Is there anything in it that makes a difference? An empty one is never sent or kept. */
export const isMyToothOptionsEmpty = (m: MyToothOptions | null | undefined): boolean =>
  !m || (m.findings.length === 0 && m.plan.length === 0 && (m.whole?.length ?? 0) === 0 && m.hidden.length === 0 && Object.keys(m.firstBySpecialty).length === 0);

const E = {
  invalid: 'my_tooth_options_invalid',
  long: 'my_tooth_options_too_long',
  many: 'my_tooth_options_too_many',
  id: 'my_tooth_options_id_invalid',
  duplicate: 'my_tooth_options_duplicate',
  depth: 'my_tooth_options_too_deep',
  shape: 'my_tooth_options_shape_invalid',
  own: 'my_tooth_options_not_own',
} as const;

const TIME_MAX = 10_000_000_000_000;

/** An id that names an own option: dotted, at most three words, and the last word is an own one. */
export const isOwnOptionId = (id: string): boolean => TOOTH_OPTION_ID_RE.test(id) && OWN_OPTION_WORD_RE.test(id.split('.').pop() ?? '');

let built: z.ZodType<MyToothOptions> | undefined;
function schema(): z.ZodType<MyToothOptions> {
  if (built) return built;
  const text = (max: number) => z.string(E.invalid).trim().min(1, E.invalid).max(max, E.long);
  const l10n = (max: number) => z.strictObject({ en: text(max), ar: text(max) }, E.invalid);
  const color = z.enum(MARK_COLORS.map((c) => c.id) as [string, ...string[]], E.invalid);
  const mark = z.union([
    z.strictObject({ shape: z.enum(MARK_SHAPES as [MarkShape, ...MarkShape[]], E.shape), color: color.optional() }, E.invalid),
    z.strictObject({ badge: z.string(E.invalid).regex(BADGE_RE, E.invalid).max(TOOTH_OPTION_LIMITS.badge, E.long), color: color.optional() }, E.invalid),
  ]);
  const entry = z.strictObject(
    {
      id: z.string(E.id).regex(TOOTH_OPTION_ID_RE, E.id),
      label: l10n(TOOTH_OPTION_LIMITS.label),
      short: l10n(TOOTH_OPTION_LIMITS.short).optional(),
      mark: mark.optional(),
      retired: z.boolean(E.invalid).optional(),
    },
    E.invalid,
  );
  const wholeEntry = z.strictObject(
    {
      id: z.string(E.id).regex(TOOTH_OPTION_ID_RE, E.id),
      label: l10n(TOOTH_OPTION_LIMITS.label),
      short: l10n(TOOTH_OPTION_LIMITS.short).optional(),
      mark: mark.optional(),
      retired: z.boolean(E.invalid).optional(),
      row: text(TOOTH_OPTION_LIMITS.label).optional(),
    },
    E.invalid,
  );
  const idList = z.array(z.string(E.id).regex(TOOTH_OPTION_ID_RE, E.id), E.invalid).max(TOOTH_OPTION_LIMITS.roots, E.many);

  const checkSide = (side: ToothOptionSide | 'whole', list: readonly z.infer<typeof entry>[], ctx: z.RefinementCtx) => {
    const allowed = new Set<string>(shapesFor(side === 'whole' ? 'plan' : side));
    const seen = new Set<string>();
    let active = 0;
    list.forEach((n, i) => {
      if (seen.has(n.id)) ctx.addIssue({ code: 'custom', path: [side, i, 'id'], message: E.duplicate });
      seen.add(n.id);
      if (n.id.split('.').length > TOOTH_OPTION_MAX_DEPTH) ctx.addIssue({ code: 'custom', path: [side, i, 'id'], message: E.depth });
      else if (side === 'whole' && n.id.includes('.')) ctx.addIssue({ code: 'custom', path: [side, i, 'id'], message: E.depth });
      else if (!isOwnOptionId(n.id)) ctx.addIssue({ code: 'custom', path: [side, i, 'id'], message: E.own });
      if (n.mark && 'shape' in n.mark && !allowed.has(n.mark.shape)) ctx.addIssue({ code: 'custom', path: [side, i, 'mark', 'shape'], message: E.shape });
      if (!n.retired) active += 1;
    });
    if (active > MY_TOOTH_OPTION_LIMITS.active) ctx.addIssue({ code: 'custom', path: [side], message: E.many });
  };

  built = z
    .strictObject(
      {
        v: z.literal(MY_TOOTH_OPTIONS_VERSION, E.invalid),
        findings: z.array(entry, E.invalid).max(MY_TOOTH_OPTION_LIMITS.perTree, E.many),
        plan: z.array(entry, E.invalid).max(MY_TOOTH_OPTION_LIMITS.perTree, E.many),
        whole: z.array(wholeEntry, E.invalid).max(MY_TOOTH_OPTION_LIMITS.perTree, E.many).optional(),
        hidden: z.array(z.string(E.id).regex(HIDDEN_OPTION_RE, E.id), E.invalid).max(MY_TOOTH_OPTION_LIMITS.hidden, E.many),
        firstBySpecialty: z.record(z.string(E.invalid).regex(SPECIALTY_ID_RE, E.invalid), z.strictObject({ findings: idList.optional(), plan: idList.optional() }, E.invalid), E.invalid),
        updatedAt: z.number(E.invalid).int(E.invalid).min(0, E.invalid).max(TIME_MAX, E.invalid),
      },
      E.invalid,
    )
    .superRefine((m, ctx) => {
      checkSide('findings', m.findings, ctx);
      checkSide('plan', m.plan, ctx);
      checkSide('whole', m.whole ?? [], ctx);
      if (new Set(m.hidden).size !== m.hidden.length) ctx.addIssue({ code: 'custom', path: ['hidden'], message: E.duplicate });
    }) as unknown as z.ZodType<MyToothOptions>;
  return built;
}

/** The strict schema of the whole section (a lazy Zod type: `.safeParse` and `.parse` work as on any schema). */
export const myToothOptionsSchema: z.ZodType<MyToothOptions> = /* @__PURE__ */ z.lazy(() => schema());

const jsonBytes = (x: unknown): number => new TextEncoder().encode(JSON.stringify(x)).length;
/** The section fits the size the library file gives it. */
export const myToothOptionsFits = (m: MyToothOptions): boolean => jsonBytes(m) <= MY_TOOTH_OPTION_LIMITS.bytes;

/** Whatever is stored (nothing, an old shape, garbage) → a clean value that never throws. A bad entry is dropped on its own. */
export function parseMyToothOptions(raw: unknown): MyToothOptions {
  const rec = isRecord(raw) ? raw : {};
  const side = (list: unknown, which: ToothOptionSide | 'whole'): OwnWholeOption[] => {
    if (!Array.isArray(list)) return [];
    const seen = new Set<string>();
    const out: OwnWholeOption[] = [];
    let active = 0;
    for (const r of list) {
      if (out.length >= MY_TOOTH_OPTION_LIMITS.perTree) break;
      if (!isRecord(r) || typeof r.id !== 'string' || !isOwnOptionId(r.id) || seen.has(r.id) || (which === 'whole' && r.id.includes('.'))) continue;
      const label = cleanL10n(r.label, TOOTH_OPTION_LIMITS.label);
      if (!label) continue;
      const retired = r.retired === true;
      if (!retired && active >= MY_TOOTH_OPTION_LIMITS.active) continue;
      seen.add(r.id);
      if (!retired) active += 1;
      const short = cleanL10n(r.short, TOOTH_OPTION_LIMITS.short);
      const mark = cleanMark(r.mark, which === 'whole' ? 'plan' : which);
      const row = which === 'whole' && typeof r.row === 'string' && r.row.trim() && r.row.trim().length <= TOOTH_OPTION_LIMITS.label ? r.row.trim() : undefined;
      out.push({ id: r.id, label, ...(short ? { short } : {}), ...(mark ? { mark } : {}), ...(row ? { row } : {}), ...(retired ? { retired: true } : {}) });
    }
    return out;
  };
  const hidden = Array.isArray(rec.hidden) ? [...new Set(rec.hidden.filter((x): x is string => typeof x === 'string' && HIDDEN_OPTION_RE.test(x)))].slice(0, MY_TOOTH_OPTION_LIMITS.hidden) : [];
  const firstBySpecialty: MyToothOptions['firstBySpecialty'] = {};
  if (isRecord(rec.firstBySpecialty)) {
    for (const [sp, v] of Object.entries(rec.firstBySpecialty)) {
      if (!SPECIALTY_ID_RE.test(sp) || !isRecord(v)) continue;
      const entry: { findings?: string[]; plan?: string[] } = {};
      for (const s of ['findings', 'plan'] as const) {
        const list = v[s];
        if (Array.isArray(list)) entry[s] = [...new Set(list.filter((x): x is string => typeof x === 'string' && TOOTH_OPTION_ID_RE.test(x) && !x.includes('.')))].slice(0, TOOTH_OPTION_LIMITS.roots);
      }
      if (entry.findings || entry.plan) firstBySpecialty[sp] = entry;
    }
  }
  const at = typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? Math.min(TIME_MAX, Math.max(0, Math.floor(rec.updatedAt))) : 0;
  const whole = side(rec.whole, 'whole');
  return { v: 1, findings: side(rec.findings, 'findings'), plan: side(rec.plan, 'plan'), ...(whole.length ? { whole } : {}), hidden, firstBySpecialty, updatedAt: at };
}

// Compile-time proof that the lazy schema and the interface describe the same thing.
type InferredMyToothOptions = z.infer<typeof myToothOptionsSchema>;
const _myToothOptionsSame: [MyToothOptions] extends [InferredMyToothOptions] ? ([InferredMyToothOptions] extends [MyToothOptions] ? true : never) : never = true;
void _myToothOptionsSame;

