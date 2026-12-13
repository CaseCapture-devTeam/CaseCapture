/**
 * Declared, typed inputs of a calculation, a band or a proposal. An input names where a value comes from:
 *   - this tool's own field (a number or a choice), or
 *   - a field of ANOTHER tool of the same case (`tool` given), which the registry reads through `ReadContext.external`.
 * Missing inputs are never guessed: the result lists which ones are missing and the calculation is not run.
 */
import type { L10n } from './schema';
import type { BandReading, InputType, ReadContext } from './context';

export type { BandReading } from './context';

export interface InputRef {
  /** Another tool of the same case. Leave out to read a field of this same tool (or, inside a repeat group, of the same group). */
  tool?: string;
  /** The field key (or, for a custom tool, the name of a value it provides). */
  key: string;
  type: InputType;
  /** How the "missing" message names it. Default: the field's own label, else the key. */
  label?: L10n;
  /** A missing optional input does not stop the calculation (the calculation gets `undefined` for it). */
  optional?: boolean;
  /**
   * Only with `tool`: the key of a number or choice field of THIS tool that the dentist can type when the other tool is not in the
   * specialty or has no value yet. The other tool's value wins when it has one. (A test checks that every input of another tool is
   * either on every built-in specialty that lists the reader, or has a fallback.)
   */
  fallback?: string;
}

export type InputRefs = Readonly<Record<string, InputRef>>;
/** The values an input-aware calculation receives, by the name each input was declared under. */
export type Inputs = Readonly<Record<string, unknown>>;

/** Is this value of the type the input declared? A wrong type counts as missing. */
export function typeMatches(type: InputType, v: unknown): boolean {
  switch (type) {
    case 'number':
      return typeof v === 'number' && Number.isFinite(v);
    case 'choice':
    case 'text':
      return typeof v === 'string' && v !== '';
    case 'multi':
    case 'teeth':
      return Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string');
    case 'toothChart':
      return !!v && typeof v === 'object';
    case 'band':
      return !!v && typeof v === 'object' && typeof (v as BandReading).value === 'number' && Number.isFinite((v as BandReading).value) && ['low', 'normal', 'high'].includes((v as BandReading).at);
  }
}

export interface ResolvedInputs {
  values: Record<string, unknown>;
  /** Labels of the required inputs that are not there, in declaration order. */
  missing: L10n[];
}

/** Read every declared input. `own` reads this tool's (or group's) field by key; `labelOf` names an own field for the "missing" message. */
export function resolveInputs(refs: InputRefs | undefined, own: (key: string) => unknown, labelOf: (key: string) => L10n | undefined, ctx: ReadContext | undefined): ResolvedInputs {
  const values: Record<string, unknown> = {};
  const missing: L10n[] = [];
  for (const [name, ref] of Object.entries(refs ?? {})) {
    // a `band` is the other tool's graded reading of a number (there is no such thing inside the same tool, and no typed fallback for it)
    const other = ref.tool ? (ref.type === 'band' ? ctx?.externalBand?.(ref.tool, ref.key) : ctx?.external?.(ref.tool, ref.key)) : own(ref.key);
    const raw = ref.tool && ref.fallback && ref.type !== 'band' && !typeMatches(ref.type, other) ? own(ref.fallback) : other;
    const ok = typeMatches(ref.type, raw);
    values[name] = ok ? raw : undefined;
    if (!ok && !ref.optional) missing.push(ref.label ?? (ref.tool ? { en: `${ref.tool}: ${ref.key}`, ar: `${ref.tool}: ${ref.key}` } : (labelOf(ref.key) ?? { en: ref.key, ar: ref.key })));
  }
  return { values, missing };
}
