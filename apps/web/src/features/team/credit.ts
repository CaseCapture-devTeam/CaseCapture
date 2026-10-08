import { drName } from './names';

/**
 * The "Treatment team" credit: who treated this case and what each person did, worked out ONCE for every file (PowerPoint, PDF, web page) and for the patient
 * page, from the roster of a shared case. Pure: no network, no storage (the roster is read from the device's cache by `creditRoster.ts`).
 *
 * Order: the lead first, then the colleagues who edit (in the order they joined), viewers last. A viewer is named and nothing else (no stages, no role word:
 * they only follow the case). The lead's stages are the ones nobody else edits.
 */

export type CreditRole = 'lead' | 'contributor' | 'viewer';

/** What the credit needs to know about one person of the roster (a `TeamMember` fits). */
export interface CreditMember {
  name: string;
  role: CreditRole;
  /** The member's specialty, named in both languages (the directory's words; `creditRoster.ts` looks them up). Missing = the directory gave none. */
  specialty?: { en: string; ar?: string };
  /** The ids of the stages a contributor edits. */
  stageIds?: readonly string[];
}

export interface CreditRow {
  /** As `drName` prints it ("Dr Sara Adel" / "د. سارة"). */
  name: string;
  role: CreditRole;
  /** The specialty's name in the credit's language, when the directory gave one. */
  specialty?: string;
  /** Titles of the stages this person edits (a viewer: none). */
  stages: string[];
}

export interface CreditStage {
  id: string;
  title: string;
}

/**
 * The rows of the credit, or an empty list when the case has no colleague (a lead alone has nobody to credit). `stages` are the case's stages in print
 * order.
 */
export function teamCredit(
  roster: readonly CreditMember[],
  stages: readonly CreditStage[],
  lang: 'en' | 'ar',
): CreditRow[] {
  const people = roster.filter((m) => m.name.trim());
  const lead = people.find((m) => m.role === 'lead');
  const contributors = people.filter((m) => m.role === 'contributor');
  const viewers = people.filter((m) => m.role === 'viewer');
  if (!contributors.length && !viewers.length) return [];

  const owned = new Set(contributors.flatMap((m) => m.stageIds ?? []));
  const titlesOf = (ids: ReadonlySet<string>) => stages.filter((s) => ids.has(s.id) && s.title.trim()).map((s) => s.title.trim());
  const row = (m: CreditMember, stagesOf: string[]): CreditRow => {
    const specialty = (lang === 'ar' && m.specialty?.ar ? m.specialty.ar : m.specialty?.en)?.trim() || undefined;
    return { name: drName(m.name, lang), role: m.role, ...(specialty ? { specialty } : {}), stages: stagesOf };
  };
  const out: CreditRow[] = [];
  if (lead) out.push(row(lead, stages.filter((s) => !owned.has(s.id) && s.title.trim()).map((s) => s.title.trim())));
  for (const m of contributors) out.push(row(m, titlesOf(new Set(m.stageIds ?? []))));
  for (const m of viewers) out.push(row(m, []));
  return out;
}

/** Is there anybody besides the lead to credit? (The slide, the section and the page block only exist then.) */
export const hasColleague = (rows: readonly CreditRow[] | undefined): boolean => !!rows?.some((r) => r.role !== 'lead');

/** One or two letters for the round avatar: the first letters of the first two words of the name, the title ("Dr", "د.") left out. */
export function initialsOf(name: string): string {
  const words = name
    .replace(/^(dr\.?|د\.|الدكتورة|الدكتور|دكتورة|دكتور)(\s+|$)/i, '')
    .split(/\s+/)
    .filter(Boolean);
  const letters = words.slice(0, 2).map((w) => [...w][0] ?? '');
  const text = letters.join('');
  return /[a-z]/i.test(text) ? text.toUpperCase() : text;
}

/**
 * A short text that changes whenever the credit changes (a person, a role, a stage): what the "made before your last changes" note compares. The language
 * is left out on purpose (the case's own language setting is already part of that comparison).
 */
export function creditKey(rows: readonly CreditRow[] | undefined): string {
  return hasColleague(rows) ? JSON.stringify(rows!.map((r) => [r.name, r.role, r.specialty ?? '', r.stages])) : '';
}
