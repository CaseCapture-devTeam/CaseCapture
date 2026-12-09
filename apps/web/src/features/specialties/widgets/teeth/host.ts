/**
 * `ChartHost`: what the two tooth charts (`ToothChart`, `ToothPlanChart`) and their pop-up need when they are NOT inside the case editor. The charts read the editor's
 * store for a handful of things (the open case for the findings underneath the plan, its language, the journey view, undo, the plan chips); a host hands those in
 * instead, and turns the editor-only parts off. WITHOUT a host every chart behaves exactly as it always did.
 *
 * The one user today is the team page: a colleague the lead allowed to edit the charts taps a tooth and gets the editor's own pop-up, but nothing is saved by the
 * chart itself. `onChange` hands back the whole chart (as the editor does), and the team page works out from it what the colleague chose.
 *
 * With a host:
 *   - the numbering system and the dentition are the case's (`system`, `dentition`) and cannot be changed here (their controls are not drawn);
 *   - the plan chart reads the findings underneath from `widgets`, the case language from `lang`, and where each tooth stands from `progress`;
 *   - there are no plan chips (the strip of "Extraction: 18, 28 -> plan row"), no "copy the extraction planned", no by-hand controls and no "Clear chart";
 *   - the story of a tooth in the pop-up comes from `story` (the team's own view), with a quiet row for what waits on the tooth;
 *   - a tooth with something waiting carries a small clock, and its spoken name says what waits.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import type { ToothJourneyEntry } from '@/features/cases/toothJourney';
import type { Lang } from '../schema';
import type { Dentition, NumberingSystem } from './numbering';

/** What waits for approval on one tooth, in words the host already chose (the chart has no team vocabulary). */
export interface HostWaiting {
  /** Options that the tooth will hold once approved (the summary rows light their "waiting" pill from this). */
  add: readonly string[];
  /** Who is waiting here (names, each once). */
  by: readonly string[];
  /** Said after the tooth's name: "waiting for the lead". */
  label: string;
  /** The row of the story box: "Dr Sara: adds Crown, zirconia". */
  line: string;
}

export interface ChartHost {
  system: NumberingSystem;
  dentition: Dentition;
  /** The language of the case (the plan chart's own texts). */
  lang: Lang;
  /** Plan chart: the case's `widgets` (the findings chart under the plan is read from `widgets.teeth`). */
  widgets?: Record<string, unknown>;
  /** Plan chart: tooth -> finished / in progress, drawn as a tick or a dot. */
  progress?: ReadonlyMap<string, 'done' | 'now'>;
  /** The story of one tooth for the pop-up's box (found, planned, the steps about it and where it stands), or null. */
  story?: (fdi: string) => ToothJourneyEntry | null;
  /** Teeth that have something waiting, by FDI. */
  waiting?: Readonly<Record<string, HostWaiting>>;
  /** The pop-up's words about waiting: the story row's title, its empty text, and the pill in the summary list ("Waiting for the lead"). */
  words?: { waitingTitle: string; waitingNone: string; pill: string };
  /** The pop-up opened (true) or closed (false): the host starts and ends its session of choices. */
  onPopup?: (open: boolean) => void;
  /** A quiet line at the foot of the pop-up (for example where the steps of a planned treatment will go). */
  footnote?: ReactNode;
}

/** The "waiting" pill of one summary row: some of the row's teeth wait with this option added. Nothing when none does (or without a host). */
export function rowWaiting(host: ChartHost | undefined, id: string, teeth: readonly string[]): { pill: string; who: string } | undefined {
  if (!host?.words) return undefined;
  const who: string[] = [];
  let any = false;
  for (const f of teeth) {
    const w = host.waiting?.[f];
    if (!w?.add.includes(id)) continue;
    any = true;
    for (const n of w.by) if (!who.includes(n)) who.push(n);
  }
  return any ? { pill: host.words.pill, who: who.join(', ') } : undefined;
}

/** What the spoken name of a tooth gets after its description when something waits on it. */
export const waitingSuffix = (host: Pick<ChartHost, 'waiting'> | undefined, fdi: string, sep: string): string => {
  const w = host?.waiting?.[fdi];
  return w ? `${sep}${w.label}` : '';
};

/** The tooth badge of a host chart: a clock on every tooth that has something waiting, else what `fallback` says. */
export function hostBadge(host: Pick<ChartHost, 'waiting'> | undefined, fallback?: (fdi: string) => 'done' | 'now' | undefined): ((fdi: string) => 'done' | 'now' | 'waiting' | undefined) | undefined {
  if (!host?.waiting) return fallback;
  const waiting = host.waiting;
  return (fdi) => (waiting[fdi] ? 'waiting' : fallback?.(fdi));
}

/** Tells the host when the pop-up opens and closes (only on a change, never on the first render). */
export function useHostPopup(host: ChartHost | undefined, open: boolean): void {
  const latest = useRef(host);
  latest.current = host;
  const was = useRef(false);
  useEffect(() => {
    if (was.current === open) return;
    was.current = open;
    latest.current?.onPopup?.(open);
  }, [open]);
  // Leaving the chart while the pop-up is open ends the session too.
  useEffect(
    () => () => {
      if (was.current) latest.current?.onPopup?.(false);
    },
    [],
  );
}
