import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Dentition, NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import type { Lang } from '@/features/specialties/widgets/schema';
import { DecideBlock } from './DecideBlock';
import { planTeeth } from './askPlan';
import { nextProblem } from './nextProblem';
import { problemWords } from './problemWords';
import { useCycleView } from './useCycleView';
import { useEditorWords } from '../editor/useEditorWords';
import { loadWayTaught } from './wayTaught';

export interface DecideArgs {
  /** Only the case editor's own chart with the connected flow on: otherwise nothing is made and the chart behaves as it always did. */
  enabled: boolean;
  /** The teeth the pop-up is about (FDI, chart order) and whether it is open. */
  teeth: readonly string[];
  open: boolean;
  lang: Lang;
  system: NumberingSystem;
  dentition: Dentition;
  /** The problem whose button opened the pop-up (or that "Next problem" moved it to); null once a tooth is tapped. */
  asking: string | null;
  /** Select these teeth and open the pop-up on them, remembering which problem it is for. */
  goTo: (teeth: string[], rowId: string, keyboard: boolean) => void;
}

/** What the planning chart adds to its pop-up in the connected flow: the block under the choices, and the "Next problem" button of the footer. */
export function useDecide({ enabled, teeth, open, lang, system, dentition, asking, goTo }: DecideArgs): { note: (item: string, on: boolean, gained?: readonly string[]) => void; block?: ReactNode; next?: { label: string; onGo: (keyboard: boolean) => void } } {
  const { t } = useTranslation();
  const view = useCycleView(enabled);
  const scopeKey = teeth.join('|');
  // what the dentist taught about "one step for all, or one per tooth" is read once from this device
  useEffect(() => {
    if (enabled) void loadWayTaught();
  }, [enabled]);
  /**
   * The treatments chosen in this pop-up session on these teeth, oldest first, and for each the teeth it gained (what the session made steps and lines for); another set of
   * teeth, or a closed pop-up, starts again.
   */
  const [session, setSession] = useState<{ scope: string; items: string[]; made: Record<string, readonly string[]> }>({ scope: '', items: [], made: {} });
  const fresh = open && session.scope === scopeKey;
  const items = fresh ? session.items : [];
  const made = fresh ? session.made : {};

  const note = useCallback(
    (item: string, on: boolean, gained?: readonly string[]) => {
      setSession((s) => {
        const base = s.scope === scopeKey ? s : { scope: scopeKey, items: [], made: {} };
        const { [item]: _gone, ...others } = base.made;
        return {
          scope: scopeKey,
          items: on ? [...base.items.filter((x) => x !== item), item] : base.items.filter((x) => x !== item),
          made: on ? { ...others, [item]: gained ?? teeth } : others,
        };
      });
    },
    [scopeKey, teeth],
  );

  const words = useMemo(() => problemWords({ t, lang, system, dentition }), [t, lang, system, dentition]);
  // the problem's name in the language of the screen (the case may be written in the other one)
  const { sayDerived } = useEditorWords();
  const rows = view?.coverage.rows;
  const nextRow = rows ? nextProblem(rows, { rowId: asking, teeth }) : undefined;
  const next = nextRow
    ? {
        // the problem as the list says it: its tooth badge, then its words without the teeth ("48 Impacted")
        label: t('cycle.decide.nextProblem', { problem: `${words.badge(nextRow.teeth).text} ${sayDerived(nextRow.text).replace(/:\s[^:]*$/, '')}`.replace(/[⁦⁩]/g, '') }),
        onGo: (keyboard: boolean) => goTo(planTeeth(nextRow, dentition), nextRow.id, keyboard),
      }
    : undefined;

  if (!enabled) return { note };
  return { note, block: <DecideBlock chosen={items} made={made} teeth={teeth} scopeKey={scopeKey} />, ...(next ? { next } : {}) };
}
