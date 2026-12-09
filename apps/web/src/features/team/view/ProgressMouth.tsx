/**
 * "Progress in the mouth": the lead's planned-treatment chart as the editor draws it (today's findings faded underneath), with a tick on every finished tooth
 * and a dot on every tooth being worked on, so the team sees how far the treatment is in the mouth itself. A tooth with a story (a finding, a plan item or a
 * step) can be tapped: a small sheet tells it (found, planned, the steps with the stage of each, where it stands). Nothing here can be changed.
 * Loaded on demand with the rest of the tooth chart drawing; the shared body is untrusted, so everything goes through the tolerant readers.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CaseRecord } from '@/domain/types';
import type { JourneyView } from '@/features/cases/journey';
import { MouthChart } from '@/features/specialties/widgets/teeth/MouthChart';
import type { MarkContext } from '@/features/specialties/widgets/teeth/marks';
import { toothName, toothText } from '@/features/specialties/widgets/teeth/numbering';
import { useToothTree } from '@/features/specialties/widgets/teeth/options.store';
import { planChartContext } from '@/features/specialties/widgets/teeth/planContext';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { ToothStoryView } from '@/features/specialties/widgets/teeth/ToothStoryView';
import { useCaseWords } from '@/features/cases/useCaseWords';
import { Dialog } from '@/ui/overlays';
import { cx } from '@/ui/primitives';
import { mouthProgress, progressChips } from './progress';
import { useAccountPref } from '@/features/prefs/accountPref';
import { NUMBERING_SYSTEMS, defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

const CHIP = 'rounded-md bg-surface-2 px-1.5 py-0.5 text-[12px] font-semibold tabular-nums text-ink-2';

function BadgeKey({ kind }: { kind: 'done' | 'now' }) {
  return (
    <svg viewBox="-6 -6 12 12" className="size-4 shrink-0" aria-hidden focusable="false">
      <circle r={4.6} style={{ fill: kind === 'done' ? 'var(--ok-fill)' : 'var(--accent)' }} />
      {kind === 'done' ? (
        <path d="M-2.3 0.1l1.6 1.7 3-3.6" style={{ fill: 'none', stroke: 'var(--on-accent)', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }} />
      ) : (
        <circle r={1.6} style={{ fill: 'var(--on-accent)' }} />
      )}
    </svg>
  );
}

/** `bare`: no card and no title of its own (the Overview's fold has them, with the count under its title); only the chart, the lists and the legend. */
export default function ProgressMouth({ body, journey, bare = false }: { body: CaseRecord; journey: Pick<JourneyView, 'stages'>; bare?: boolean }) {
  const { t, i18n } = useTranslation();
  const lang: 'en' | 'ar' = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const sep = lang === 'ar' ? '، ' : ', ';
  const tree = useToothTree(body.specialty);
  const [pref] = useAccountPref('toothNumbering');
  const widgets = body.widgets as Record<string, unknown> | undefined;
  const plan = useMemo(() => parseToothPlan(widgets?.teethPlan, tree), [widgets, tree]);
  const ctx = useMemo(() => planChartContext(widgets, plan, pref && NUMBERING_SYSTEMS.includes(pref) ? pref : defaultSystem(), 'permanent', tree), [widgets, plan, tree, pref]);
  const { say } = useCaseWords(body);
  const prog = useMemo(() => mouthProgress(body, journey, tree, say), [body, journey, tree, say]);
  const system = ctx.system;
  const planMarks = useMemo<MarkContext>(() => ({ tree, labels: plan.labels }), [tree, plan.labels]);
  const findingMarks = useMemo<MarkContext>(() => ({ tree, labels: ctx.findings?.labels }), [tree, ctx.findings?.labels]);
  // The chart must be wide enough for every tooth with a story (a step can name a primary tooth the charts do not show).
  const dentition = prog.journey.dentition === ctx.dentition ? ctx.dentition : 'mixed';

  const [open, setOpen] = useState<string | null>(null);
  const opener = useRef<Element | null>(null);

  const stateOf = useCallback((fdi: string) => prog.byFdi.get(fdi)?.state, [prog]);
  const badgeOf = useCallback(
    (fdi: string) => {
      const s = stateOf(fdi);
      return s === 'done' || s === 'now' ? s : undefined;
    },
    [stateOf],
  );
  const pickable = useCallback((fdi: string) => prog.byFdi.has(fdi), [prog]);
  const nameOf = useCallback((fdi: string) => t('widgets.teeth.panel.one', { n: toothText(fdi, system), name: toothName(fdi, lang).toLocaleLowerCase(lang) }), [t, system, lang]);
  const label = useCallback(
    (fdi: string) => {
      const s = stateOf(fdi);
      return s && s !== 'none' ? `${nameOf(fdi)}${sep}${t(`widgets.teeth.story.state.${s}`).toLocaleLowerCase(lang)}` : nameOf(fdi);
    },
    [stateOf, nameOf, sep, t, lang],
  );
  const onPick = useCallback((fdi: string, el: Element) => {
    opener.current = el;
    setOpen(fdi);
  }, []);
  const close = (o: boolean) => {
    if (o) return;
    setOpen(null);
    const el = opener.current as (Element & { focus?: (o?: FocusOptions) => void }) | null;
    opener.current = null;
    if (el?.isConnected) el.focus?.({ preventScroll: true });
  };

  const count = [t('team.page.progress.countDone', { done: prog.finished.length, count: prog.total }), prog.inProgress.length > 0 ? t('team.page.progress.countNow', { n: prog.inProgress.length }) : ''].filter(Boolean).join(' · ');
  const groups = [
    { id: 'done', title: t('team.page.progress.listDone'), teeth: prog.finished },
    { id: 'now', title: t('team.page.progress.listNow'), teeth: prog.inProgress },
    { id: 'planned', title: t('team.page.progress.listPlanned'), teeth: prog.planned },
  ].filter((g) => g.teeth.length > 0);
  // A list of teeth is the fewest chips: a whole group the teeth contain is one chip ("Upper arch"), not sixteen numbers.
  const chipsOf = (teeth: string[]) => progressChips(teeth, dentition, system, lang);
  const words = [t('team.page.progress.title'), count, ...groups.map((g) => `${g.title}: ${chipsOf(g.teeth).map((x) => x.text).join(sep)}`)].join('. ');
  const entry = open ? prog.byFdi.get(open) : undefined;

  const Shell = bare ? 'div' : 'section';
  return (
    <Shell {...(bare ? {} : { 'aria-labelledby': 'team-progress', 'data-testid': 'progress-mouth' })} className={bare ? '@container' : '@container rounded-[var(--radius)] border border-line bg-surface p-4 sm:p-5'}>
      {!bare && (
        <>
          <h2 id="team-progress" className="text-[15px] font-bold text-ink">
            {t('team.page.progress.title')}
          </h2>
          <p className="mt-1 text-[14px] font-semibold text-ink-2" aria-live="polite" data-testid="progress-count">
            {count}
          </p>
        </>
      )}
      <div className="mt-3 grid gap-4 @2xl:grid-cols-[minmax(0,420px)_minmax(0,1fr)] @2xl:items-start @2xl:gap-6">
        <div className="mx-auto w-full max-w-[460px] rounded-xl border border-line bg-surface-2 p-2 sm:p-3 @2xl:mx-0">
          <MouthChart
            readOnly
            dentition={dentition}
            system={system}
            statusOf={(f) => ctx.findings?.teeth[f]?.status ?? []}
            marks={findingMarks}
            faded
            planOf={(f) => plan.teeth[f]?.plan ?? []}
            planMarks={planMarks}
            badgeOf={badgeOf}
            pickable={pickable}
            onPick={(f, el) => onPick(f, el)}
            label={label}
            summaryLabel={words}
          />
        </div>
        {groups.length > 0 && (
          <div className="hidden min-w-0 flex-col gap-3 @2xl:flex" data-testid="progress-lists">
            {groups.map((g) => (
              <div key={g.id} data-progress-group={g.id}>
                <h3 className="mb-1 text-[12.5px] font-semibold text-ink-3">{g.title}</h3>
                <ul dir="ltr" className={cx('flex flex-wrap gap-1', lang === 'ar' ? 'justify-end' : 'justify-start')}>
                  {chipsOf(g.teeth).map((x) => (
                    <li key={x.key} dir={x.group ? (lang === 'ar' ? 'rtl' : 'ltr') : undefined} className={CHIP} data-progress-chip={x.group ? 'group' : 'tooth'}>
                      {x.text}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12.5px] text-ink-2" data-testid="progress-legend">
        <span className="inline-flex items-center gap-1.5">
          <BadgeKey kind="done" />
          {t('team.page.progress.legendDone')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <BadgeKey kind="now" />
          {t('team.page.progress.legendNow')}
        </span>
        {prog.byFdi.size > 0 && <span className="text-ink-3">{t('team.page.progress.tapHint')}</span>}
      </div>

      <Dialog open={!!entry} onOpenChange={close} title={open ? nameOf(open) : ''} size="sm">
        {entry && <ToothStoryView entry={entry} lang={lang} showStage className="flex flex-col gap-2 rounded-lg bg-surface-2 p-3 text-[14px] text-ink" />}
      </Dialog>
    </Shell>
  );
}
