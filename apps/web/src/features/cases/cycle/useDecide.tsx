import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Dentition, NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import type { Lang } from '@/features/specialties/widgets/schema';
import { DecideBlock } from './DecideBlock';
import { planTeeth } from './askPlan';
import { nextProblem } from './nextProblem';
import { problemWords } from './problemWords';
import { useCycleView } from './useCycleView';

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
export function useDecide({ enabled, teeth, open, lang, system, dentition, asking, goTo }: DecideArgs): { note: (item: string, on: boolean) => void; block?: ReactNode; next?: { label: string; onGo: (keyboard: boolean) => void } } {
  const { t } = useTranslation();
  const view = useCycleView(enabled);
  const scopeKey = teeth.join('|');
  /** The treatments chosen in this pop-up session on these teeth, oldest first; another set of teeth, or a closed pop-up, starts again. */
  const [session, setSession] = useState<{ scope: string; items: string[] }>({ scope: '', items: [] });
  const items = open && session.scope === scopeKey ? session.items : [];

  const note = useCallback(
    (item: string, on: boolean) => {
      setSession((s) => {
        const base = s.scope === scopeKey ? s.items : [];
        return { scope: scopeKey, items: on ? [...base.filter((x) => x !== item), item] : base.filter((x) => x !== item) };
      });
    },
    [scopeKey],
  );

  const words = useMemo(() => problemWords({ t, lang, system, dentition }), [t, lang, system, dentition]);
  const rows = view?.coverage.rows;
  const nextRow = rows ? nextProblem(rows, { rowId: asking, teeth }) : undefined;
  const next = nextRow
    ? {
        // the problem as the list says it: its tooth badge, then its words without the teeth ("48 Impacted")
        label: t('cycle.decide.nextProblem', { problem: `${words.badge(nextRow.teeth).text} ${nextRow.text.replace(/:\s[^:]*$/, '')}`.replace(/[⁦⁩]/g, '') }),
        onGo: (keyboard: boolean) => goTo(planTeeth(nextRow, dentition), nextRow.id, keyboard),
      }
    : undefined;

  if (!enabled) return { note };
  return { note, block: <DecideBlock chosen={items} teeth={teeth} scopeKey={scopeKey} />, ...(next ? { next } : {}) };
}
