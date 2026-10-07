import { EXPORT_ACCESS_KINDS, EXPORT_CATALOG, type ExportAccessKind } from '@casecapture/shared';

/**
 * Turns a technical problem path from the checker (`specialties.items.ortho.problem.0.presets.3`) into where the owner
 * finds it: which screen, which tab, and a plain-language name (the sentence itself is translated by the screen from
 * `console.content.where.<field>`). Pure, so it is easy to test.
 */

export const SPECIALTY_TABS = ['basics', 'problem', 'steps', 'plan', 'findings', 'caseTypes', 'photos', 'widgets', 'preview'] as const;
export type SpecialtyTab = (typeof SPECIALTY_TABS)[number];
export const isSpecialtyTab = (v: unknown): v is SpecialtyTab => typeof v === 'string' && (SPECIALTY_TABS as readonly string[]).includes(v);

export const CONTENT_BASE = '/admin/content';
export const TOOTH_CHART_PATH = `${CONTENT_BASE}/tooth-chart`;
export type ToothSide = 'findings' | 'plan';
export const isToothSide = (v: unknown): v is ToothSide => v === 'findings' || v === 'plan';
export const toothChartRoute = (side?: ToothSide): string => (side && side !== 'findings' ? `${TOOTH_CHART_PATH}?side=${side}` : TOOTH_CHART_PATH);
export const specialtyRoute = (id: string, tab?: SpecialtyTab): string => `${CONTENT_BASE}/specialties/${encodeURIComponent(id)}${tab && tab !== 'basics' ? `?tab=${tab}` : ''}`;

export interface IssueLocation {
  area: 'specialties' | 'specialty' | 'access' | 'defaults' | 'toothChart' | 'document';
  specialtyId?: string;
  tab?: SpecialtyTab;
  /** Key under `console.content.where` for the sentence ("Problem list, column {{n}}, suggestion {{m}}"). */
  field: string;
  /** 1-based numbers for the sentence (column, suggestion …). */
  n?: number;
  m?: number;
  /** A design's name (access) or the defaults field key. */
  label?: string;
  /** The screen to open. */
  to: string;
  /** Tooth chart: which chart, and the position of the option (and of its sub-options) in the lists, 0-based. */
  toothSide?: 'findings' | 'plan';
  trail?: number[];
  /** Tooth chart: which part of the option (`label`, `short`, `mark`, `id`, `children`) or `first` for the first-shown lists. */
  part?: string;
  /** The original path: matches `data-path` on the field so the screen can scroll to it. */
  path: string;
}

const num = (s: string | undefined): number | undefined => (s !== undefined && /^\d+$/.test(s) ? Number(s) + 1 : undefined);

/** Section → [field for the whole list, for one column/row, for its chips, for one chip] and the tab it lives on. */
const LISTS: Record<string, { tab: SpecialtyTab; list: string; item: string; chips?: string; chip?: string; why?: string; whyOne?: string }> = {
  problem: { tab: 'problem', list: 'problemColumns', item: 'problemColumn', chips: 'problemChips', chip: 'problemChip' },
  steps: { tab: 'steps', list: 'stepColumns', item: 'stepColumn', chips: 'stepChips', chip: 'stepChip' },
  plan: { tab: 'plan', list: 'planRows', item: 'planRow', chips: 'planOptions', chip: 'planOption', why: 'planWhys', whyOne: 'planWhy' },
};

const FLAT: Record<string, { tab: SpecialtyTab; list: string; item: string }> = {
  caseTypes: { tab: 'caseTypes', list: 'caseTypes', item: 'caseType' },
  findings: { tab: 'findings', list: 'findings', item: 'finding' },
  cc: { tab: 'findings', list: 'ccs', item: 'cc' },
  widgets: { tab: 'widgets', list: 'widgets', item: 'widget' },
};

const SIMPLE: Record<string, { tab: SpecialtyTab; field: string }> = {
  id: { tab: 'basics', field: 'specialtyId' },
  enabled: { tab: 'basics', field: 'enabled' },
  builtIn: { tab: 'basics', field: 'enabled' },
  icon: { tab: 'basics', field: 'icon' },
  'name.en': { tab: 'basics', field: 'nameEn' },
  'name.ar': { tab: 'basics', field: 'nameAr' },
  'desc.en': { tab: 'basics', field: 'descEn' },
  'desc.ar': { tab: 'basics', field: 'descAr' },
  'titles.problem': { tab: 'basics', field: 'titleProblem' },
  'titles.steps': { tab: 'basics', field: 'titleSteps' },
  'titles.plan': { tab: 'basics', field: 'titlePlan' },
};

const PHOTO_FIELDS: Record<string, string> = { id: 'photoCatId', label: 'photoCatLabel', kind: 'photoCatKind' };
const SHOT_FIELDS: Record<string, string> = { label: 'shotLabel', cat: 'shotCat', icon: 'shotIcon' };

function specialtyLocation(id: string, sub: string[], path: string): IssueLocation {
  const make = (tab: SpecialtyTab, field: string, extra: Partial<IssueLocation> = {}): IssueLocation => ({
    area: 'specialty',
    specialtyId: id,
    tab,
    field,
    to: specialtyRoute(id, tab),
    path,
    ...extra,
  });
  if (sub.length === 0) return make('basics', 'specialty');

  const simple = sub.length === 2 ? SIMPLE[sub.join('.')] : sub.length === 1 ? SIMPLE[sub[0] ?? ''] : undefined;
  if (simple) return make(simple.tab, simple.field);
  // The name, description or titles as a whole (a wrong type): point at the first field of the group.
  if (sub[0] === 'name') return make('basics', 'nameEn');
  if (sub[0] === 'desc') return make('basics', 'descEn');
  if (sub[0] === 'titles') return make('basics', 'titleProblem');

  const head = sub[0] ?? '';
  const flat = FLAT[head];
  if (flat) {
    const n = num(sub[1]);
    return n === undefined ? make(flat.tab, flat.list) : make(flat.tab, flat.item, { n });
  }

  const cols = LISTS[head];
  if (cols) {
    const n = num(sub[1]);
    if (n === undefined) return make(cols.tab, cols.list);
    const what = sub[2];
    if (what === 'presets' && cols.chips) {
      const m = num(sub[3]);
      return m === undefined ? make(cols.tab, cols.chips, { n }) : make(cols.tab, cols.chip ?? cols.chips, { n, m });
    }
    if (what === 'why' && cols.why) {
      const m = num(sub[3]);
      return m === undefined ? make(cols.tab, cols.why, { n }) : make(cols.tab, cols.whyOne ?? cols.why, { n, m });
    }
    return make(cols.tab, cols.item, { n });
  }

  if (head === 'photoCats') {
    const n = num(sub[1]);
    if (n === undefined) return make('photos', 'photoCats');
    return make('photos', PHOTO_FIELDS[sub[2] ?? ''] ?? 'photoCat', { n });
  }
  if (head === 'shots') {
    const n = num(sub[1]);
    if (n === undefined) return make('photos', 'shots');
    return make('photos', SHOT_FIELDS[sub[2] ?? ''] ?? 'shot', { n });
  }
  return make('basics', 'specialty');
}

/**
 * `toothOptions.plan.3.children.1.label.en` → the plan chart, the option at 3 → 1, its name. `toothOptions.firstBySpecialty.ortho.plan.0` → the
 * first-shown lists.
 */
function toothLocation(sub: string[], path: string): IssueLocation {
  const side = sub[0];
  if (side === 'firstBySpecialty') {
    const chart = isToothSide(sub[2]) ? sub[2] : undefined;
    return { area: 'toothChart', field: 'toothFirst', label: sub[1], ...(chart ? { toothSide: chart } : {}), part: 'first', to: toothChartRoute(chart), path };
  }
  if (!isToothSide(side)) return { area: 'toothChart', field: 'toothChart', to: TOOTH_CHART_PATH, path };
  const trail: number[] = [];
  let at = 1;
  while (at < sub.length) {
    const n = /^\d+$/.test(sub[at] ?? '') ? Number(sub[at]) : undefined;
    if (n === undefined) break;
    trail.push(n);
    if (sub[at + 1] === 'children') at += 2;
    else {
      at += 1;
      break;
    }
  }
  const rest = sub.slice(at).join('.');
  const part = rest || (sub[at - 1] === 'children' ? 'children' : '');
  return { area: 'toothChart', field: trail.length ? 'toothOption' : 'toothList', toothSide: side, trail, part, to: toothChartRoute(side), path };
}

/** Where a problem lives. Never throws: an unknown path points at the document as a whole. */
export function locateIssue(path: string): IssueLocation {
  const parts = path.split('.').filter((p) => p !== '');
  const head = parts[0];

  if (head === 'specialties') {
    if (parts[1] === 'items' && parts[2]) return specialtyLocation(parts[2], parts.slice(3), path);
    return { area: 'specialties', field: 'order', to: CONTENT_BASE, path };
  }
  if (head === 'exportAccess') {
    const kind = parts[1] as ExportAccessKind | undefined;
    const id = parts[2];
    const known = kind && (EXPORT_ACCESS_KINDS as readonly string[]).includes(kind);
    const label = known && id ? ((EXPORT_CATALOG[kind] as Record<string, string>)[id] ?? id) : undefined;
    return { area: 'access', field: label ? 'access' : 'accessKind', label: label ?? kind, to: `${CONTENT_BASE}/access`, path };
  }
  if (head === 'exportDefaults') {
    const field = parts[1] ?? '';
    return { area: 'defaults', field: field === 'watermarkText' ? 'watermark' : 'defaultValue', label: field, to: `${CONTENT_BASE}/defaults`, path };
  }
  if (head === 'toothOptions') return toothLocation(parts.slice(1), path);
  return { area: 'document', field: 'document', to: CONTENT_BASE, path };
}

/** The first problem per path, as a map the editors use to mark the exact field (`path → code`). */
export function issueMap(issues: readonly { path: string; code: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) if (!(i.path in out)) out[i.path] = i.code;
  return out;
}

/** Problems that belong to one specialty (used for the red dot in the specialty list and on the editor tabs). */
export function issuesForSpecialty<T extends { path: string }>(issues: readonly T[], id: string): T[] {
  const prefix = `specialties.items.${id}`;
  return issues.filter((i) => i.path === prefix || i.path.startsWith(`${prefix}.`));
}

/** Problems per editor tab of one specialty. */
export function issuesByTab<T extends { path: string }>(issues: readonly T[], id: string): Partial<Record<SpecialtyTab, number>> {
  const out: Partial<Record<SpecialtyTab, number>> = {};
  for (const i of issuesForSpecialty(issues, id)) {
    const tab = locateIssue(i.path).tab ?? 'basics';
    out[tab] = (out[tab] ?? 0) + 1;
  }
  return out;
}

/** The translation key for a problem code: camelCase, because "too_many" and "too_few" would be read as plural forms. */
export const issueKey = (code: string): string => code.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase());
