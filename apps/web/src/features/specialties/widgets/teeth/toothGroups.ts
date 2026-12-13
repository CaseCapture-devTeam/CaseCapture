/**
 * Teeth that are a GROUP are written with the group's name: "Full mouth", "Upper jaw", "Lower jaw" or one quarter ("Upper right"), never tooth by tooth.
 * A set of teeth is a group only when it is EXACTLY what the quick-select buttons and the quarter buttons of the chart select for the chart's dentition
 * (permanent, primary or mixed), so a near miss (all teeth but one) is a list, and the words always agree with the pop-up's heading. Pure: no UI.
 *
 * `scopeTeeth` / `scopeOf` (Full mouth, Upper, Lower) and `quadrantTeeth` are the ONE definition the chart's buttons use (QuickSelect.tsx, MouthChart.tsx).
 */
import type { Lang } from '../schema';
import { DENTITIONS, isUpper, quadrantOf, toothText, type Dentition, type NumberingSystem, type Quadrant } from './numbering';
import { mouthRows } from './mouthMap';

export type QuickScope = 'whole' | 'upper' | 'lower';
export const QUICK_SCOPES: readonly QuickScope[] = ['whole', 'upper', 'lower'];
export const QUADRANTS: readonly Quadrant[] = ['UR', 'UL', 'LR', 'LL'];

/** The teeth a quick-select button stands for, in the rows that are drawn. */
export function scopeTeeth(rows: readonly (readonly string[])[], scope: QuickScope): string[] {
  return rows.filter((r) => scope === 'whole' || (scope === 'upper') === isUpper(r[0]!)).flat();
}

/** The teeth of one quarter of the mouth, in the rows that are drawn. */
export function quadrantTeeth(rows: readonly (readonly string[])[], q: Quadrant): string[] {
  return rows.flat().filter((f) => quadrantOf(f) === q);
}

const sameTeeth = (teeth: readonly string[], selected: ReadonlySet<string>): boolean => teeth.length === selected.size && teeth.every((f) => selected.has(f));

/** Which quick-select button matches the selection exactly (or none). */
export function scopeOf(rows: readonly (readonly string[])[], selected: ReadonlySet<string>): QuickScope | null {
  if (!selected.size) return null;
  return QUICK_SCOPES.find((s) => sameTeeth(scopeTeeth(rows, s), selected)) ?? null;
}

/** A group of teeth: the whole mouth, one arch, or one quarter. */
export type ToothGroup = { kind: QuickScope } | { kind: 'quadrant'; quadrant: Quadrant };

/** The group these teeth are EXACTLY (FDI numbers, any order), for the teeth a chart of this dentition draws; null when they are no group. */
export function toothGroupOf(teeth: Iterable<string>, dentition: Dentition): ToothGroup | null {
  return groupInRows(mouthRows(dentition), new Set(teeth));
}

/** The same for the rows a chart draws (the pop-up has the rows, not the dentition). */
export function groupInRows(rows: readonly (readonly string[])[], set: ReadonlySet<string>): ToothGroup | null {
  if (!set.size) return null;
  const scope = scopeOf(rows, set);
  if (scope) return { kind: scope };
  const quadrant = QUADRANTS.find((q) => sameTeeth(quadrantTeeth(rows, q), set));
  return quadrant ? { kind: 'quadrant', quadrant } : null;
}

/** The words of a group, in sentence case ("Full mouth", "Upper right"). The same words as the chart's buttons (a test keeps them in step). */
const WORDS: Record<Lang, { whole: string; upper: string; lower: string; UR: string; UL: string; LR: string; LL: string }> = {
  en: { whole: 'Full mouth', upper: 'Upper jaw', lower: 'Lower jaw', UR: 'Upper right', UL: 'Upper left', LR: 'Lower right', LL: 'Lower left' },
  ar: { whole: 'الفم كامل', upper: 'الفك العلوي', lower: 'الفك السفلي', UR: 'العلوي الأيمن', UL: 'العلوي الأيسر', LR: 'السفلي الأيمن', LL: 'السفلي الأيسر' },
};

/** Legacy group wordings still found in stored cases and team pages (the app used "arch" before "jaw"). */
export const LEGACY_WORDS: Readonly<Record<string, GroupId>> = {
  'upper arch': 'upper',
  'lower arch': 'lower',
  'الفك العلوي': 'upper',
  'الفك السفلي': 'lower',
};

/**
 * What a group is called. `inline` is for the middle of a line ("Bruxism: full mouth"): English starts with a small letter there (Arabic has no case).
 */
export function groupWords(group: ToothGroup, lang: Lang, inline = false): string {
  const w = WORDS[lang][group.kind === 'quadrant' ? group.quadrant : group.kind];
  return inline && lang === 'en' ? w.charAt(0).toLowerCase() + w.slice(1) : w;
}

/** The words of the group these teeth are, or null when they are no group. */
export function groupTextOf(teeth: Iterable<string>, dentition: Dentition, lang: Lang, inline = false): string | null {
  const g = toothGroupOf(teeth, dentition);
  return g ? groupWords(g, lang, inline) : null;
}

/**
 * The teeth as a dentist reads them: the group's words when they are a group, else the numbers in the case's numbering ("16, 26"). `inline`: see `groupWords`.
 * The numbered form is exactly what the app wrote before groups, so a list that is no group reads as it always did.
 */
export function teethListText(teeth: readonly string[], opts: { system: NumberingSystem; dentition: Dentition; lang: Lang; inline?: boolean }): string {
  return groupTextOf(teeth, opts.dentition, opts.lang, opts.inline) ?? teeth.map((f) => toothText(f, opts.system)).join(', ');
}

/** Every wording the group could be written in (both languages, sentence case and inline), plus legacy aliases found in old cases. */
function groupWordings(group: ToothGroup): string[] {
  const current = (['en', 'ar'] as const).flatMap((lang) => [...new Set([groupWords(group, lang), groupWords(group, lang, true)])]);
  const legacy = Object.entries(LEGACY_WORDS)
    .filter(([, id]) => id === groupIdOf(group))
    .map(([w]) => w);
  return [...new Set([...current, ...legacy])];
}

/** Is this text one of the group words (any group, either language, either case)? A plan chip says "Crown: full mouth" instead of the numbers. */
export function isGroupWords(text: string): boolean {
  const t = text.trim().toLocaleLowerCase('en');
  if (Object.keys(LEGACY_WORDS).some((w) => w.toLocaleLowerCase('en') === t)) return true;
  return (['en', 'ar'] as const).some((lang) => Object.values(WORDS[lang]).some((w) => w.toLocaleLowerCase('en') === t));
}

/**
 * Every wording of the group these teeth are, whatever dentition the chart had when it was written (none when they are no group in any): what a step name, a chip or a
 * heading written earlier may say instead of the numbers.
 */
export function groupWordingsOf(teeth: readonly string[]): string[] {
  const out = new Set<string>();
  for (const d of DENTITIONS) {
    const g = toothGroupOf(teeth, d);
    if (g) for (const w of groupWordings(g)) out.add(w);
  }
  return [...out];
}

/** A group by name: `whole`, `upper`, `lower` or the quarter (`UR`, `UL`, `LR`, `LL`). It is how a group is keyed in a page and in the dentist's own wording. */
export type GroupId = QuickScope | Quadrant;

/** Every group id, the biggest first (the order groups are drawn and listed in). */
export const GROUP_IDS: readonly GroupId[] = ['whole', 'upper', 'lower', 'UR', 'UL', 'LR', 'LL'];

export const groupIdOf = (group: ToothGroup): GroupId => (group.kind === 'quadrant' ? group.quadrant : group.kind);

export const groupOfId = (id: GroupId): ToothGroup => (id === 'whole' || id === 'upper' || id === 'lower' ? { kind: id } : { kind: 'quadrant', quadrant: id });

/** The teeth of a group in a chart of this dentition (FDI numbers, in the rows' order). */
export function groupTeeth(group: ToothGroup, dentition: Dentition): string[] {
  const rows = mouthRows(dentition);
  return group.kind === 'quadrant' ? quadrantTeeth(rows, group.quadrant) : scopeTeeth(rows, group.kind);
}

/**
 * A list of teeth as the fewest chips: every WHOLE group the teeth contain is one chip (the full mouth swallows the arches and the quarters, an arch swallows
 * its quarters), and the teeth left over stay single. Used where a dentist reads lists of teeth ("Finished: upper arch, 36").
 */
export function groupedTeeth(teeth: readonly string[], dentition: Dentition): { groups: ToothGroup[]; rest: string[] } {
  const have = new Set(teeth);
  const taken = new Set<string>();
  const groups: ToothGroup[] = [];
  for (const id of GROUP_IDS) {
    const g = groupOfId(id);
    const list = groupTeeth(g, dentition);
    if (!list.length || !list.every((f) => have.has(f))) continue;
    // a group that lies wholly inside a bigger one already taken adds nothing
    if (list.every((f) => taken.has(f))) continue;
    groups.push(g);
    for (const f of list) taken.add(f);
  }
  return { groups, rest: teeth.filter((f) => !taken.has(f)) };
}
