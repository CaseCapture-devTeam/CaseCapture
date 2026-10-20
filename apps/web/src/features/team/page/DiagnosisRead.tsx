import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import { chipKey } from '@/lib/chipAlias';
import { diagnosisLang } from '@/features/cases/cycle/autoDiagnosis';
import { wordsKindResolver } from '@/features/cases/cycle/pointKind';
import { problemWords } from '@/features/cases/cycle/problemWords';
import { listedPoints } from '@/features/cases/cycle/problemList';
import { diagnosisPoints, type DiagnosisPoint } from '@/features/cases/diagnosisPoints';
import { DiagnosisCamera, DiagnosisDot, DiagnosisMain, DiagnosisRowFrame, DiagnosisStar } from '@/features/cases/editor/DiagnosisRow';
import { useToothTree } from '@/features/specialties/widgets/teeth/options.store';
import { Card, cx } from '@/ui/primitives';
import type { PageData } from './ctx';
import { FindingPhotos } from './FindingPhotos';
import type { FindingPhotoLookup } from './findingLookup';
import { useCaseTeeth } from './PlanSteps';

/** How many rows show before "Show N more". */
export const DIAGNOSIS_SHOWN = 8;

type Filter = 'all' | 'key' | 'problem' | 'finding';

/**
 * The diagnosis of the case as the case editor's own list, read only: every point once, in the order the lead recorded them, each row the editor's row (dot: filled = a problem, hollow = a finding;
 * the teeth badge; the plain name; the camera with the number of its pictures; the star: a key point, red when urgent), and under a row the small pictures linked to it. The kinds come from the lead's
 * split in the shared copy (by words; a copy from an older app lists every point as a problem). Filter chips (All, Key, Problems, Findings) and "Show N more" keep a long list short.
 */
export function DiagnosisRead({ data, lookup }: { data: PageData; lookup: FindingPhotoLookup }) {
  const { t } = useTranslation();
  const { c, chainBody, cycle, lang, actions } = data;
  const tree = useToothTree(c.body.specialty);
  const tt = useCaseTeeth(data);
  const titleId = useId();
  const listId = useId();
  const [filter, setFilter] = useState<Filter>('all');
  const [all, setAll] = useState(false);

  // every point once by its WORDS (two records can write the same finding, "Class II": the colleague reads it once, and the count is the one on the chapter's tab)
  const points = useMemo(() => {
    const seen = new Set<string>();
    return listedPoints(diagnosisPoints(chainBody, c.specialty, tree, diagnosisLang(chainBody), { items: cycle.items, kindOf: wordsKindResolver(c.findingWords) })).filter((p) => {
      const k = chipKey(p.text);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [chainBody, c.specialty, c.findingWords, tree, cycle.items]);
  const words = useMemo(() => problemWords({ t, lang, system: tt.system, dentition: tt.dentition }), [t, lang, tt.system, tt.dentition]);
  const urgentWords = useMemo(() => new Set(chainBody.findings.filter((f) => f.flag).map((f) => chipKey(f.text))), [chainBody.findings]);

  const counts = { key: points.filter((p) => p.isKey).length, problem: points.filter((p) => p.kind === 'problem').length, finding: points.filter((p) => p.kind === 'finding').length };
  const matching = points.filter((p) => (filter === 'key' ? p.isKey : filter === 'problem' ? p.kind === 'problem' : filter === 'finding' ? p.kind === 'finding' : true));
  const shown = all ? matching : matching.slice(0, DIAGNOSIS_SHOWN);
  const hidden = matching.length - shown.length;

  const chips: Array<{ id: Filter; label: string }> = [
    { id: 'all', label: t('team.page.diagnose.filterAll') },
    ...(counts.key > 0 ? [{ id: 'key' as const, label: t('team.page.diagnose.filterKey', { count: counts.key }) }] : []),
    ...(counts.problem > 0 ? [{ id: 'problem' as const, label: t('team.page.diagnose.filterProblems', { count: counts.problem }) }] : []),
    ...(counts.finding > 0 ? [{ id: 'finding' as const, label: t('team.page.diagnose.filterFindings', { count: counts.finding }) }] : []),
  ];

  return (
    <Card as="section" aria-labelledby={titleId} data-testid="diagnosis-read" className="flex flex-col gap-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline gap-x-2.5">
        <h3 id={titleId} className="text-[16px] font-bold text-ink">
          {t('cycle.diagnosisTitle')}
        </h3>
        <span className="text-[13px] text-ink-3 tnum" data-testid="diagnosis-count">
          {t('cycle.found', { count: points.length })}
        </span>
      </div>
      {chips.length > 2 && (
        <div role="group" aria-label={t('team.page.diagnose.filterLabel')} className="flex flex-wrap gap-2" data-testid="diagnosis-filters">
          {chips.map((x) => (
            <button
              key={x.id}
              type="button"
              aria-pressed={filter === x.id}
              data-filter={x.id}
              onClick={() => setFilter(x.id)}
              className={cx(
                'inline-flex min-h-11 items-center rounded-full border px-3.5 text-[13px] font-semibold outline-none transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none',
                filter === x.id ? 'border-accent/50 bg-accent-soft text-accent-text' : 'border-transparent bg-surface-2 text-ink-2 hover:bg-surface-3',
              )}
            >
              {x.label}
            </button>
          ))}
        </div>
      )}
      <ul id={listId} data-problem-list className="flex flex-col gap-2">
        {shown.map((p) => (
          <Row key={p.key} point={p} data={data} lookup={lookup} words={words} urgent={urgentWords.has(chipKey(p.text))} openPhoto={actions.openPhoto} />
        ))}
      </ul>
      {(hidden > 0 || (all && matching.length > DIAGNOSIS_SHOWN)) && (
        <button
          type="button"
          aria-expanded={all}
          aria-controls={listId}
          data-diagnosis-more
          onClick={() => setAll((v) => !v)}
          className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-lg px-2 text-[13.5px] font-semibold text-accent-text outline-none hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/50"
        >
          <ChevronDown className={cx('size-4 transition-transform duration-150 motion-reduce:transition-none', all && 'rotate-180')} aria-hidden />
          {all ? t('team.page.diagnose.showFewer') : t('team.page.diagnose.showMore', { count: hidden })}
        </button>
      )}
    </Card>
  );
}

function Row({ point: p, data, lookup, words, urgent, openPhoto }: { point: DiagnosisPoint; data: PageData; lookup: FindingPhotoLookup; words: ReturnType<typeof problemWords>; urgent: boolean; openPhoto: PageData['actions']['openPhoto'] }) {
  const { t } = useTranslation();
  const said = data.sayDerived(p.text);
  // the badge already says which teeth: the name keeps only the problem ("Caries · deep: 16, 26" reads "Caries · deep")
  const name = p.teeth.length ? said.replace(/:\s[^:]*$/, '') : said;
  const photos = lookup.of(p.text);
  const isProblem = p.kind === 'problem';
  return (
    <DiagnosisRowFrame
      pointKey={p.key}
      kind={p.kind}
      isKey={p.isKey}
      below={
        photos.length > 0 ? (
          <div className="ps-11 pe-3 pb-2">
            <FindingPhotos text={p.text} label={said} photos={photos} actions={data.actions} />
          </div>
        ) : undefined
      }
    >
      <span className="grid size-11 shrink-0 place-items-center">
        <DiagnosisDot isProblem={isProblem} />
        <span className="sr-only">{t(isProblem ? 'team.page.diagnose.kindProblem' : 'team.page.diagnose.kindFinding')}</span>
      </span>
      <DiagnosisMain badge={p.teeth.length ? words.badge(p.teeth) : null} name={name} isProblem={isProblem} />
      <DiagnosisCamera className="ms-auto" count={photos.length} label={t('team.page.diagnose.photosOf', { what: said, count: photos.length })} onOpen={() => openPhoto(photos, 0, said)} />
      <DiagnosisStar on={p.isKey} urgent={urgent} word={t(urgent ? 'team.page.diagnose.keyUrgent' : 'team.page.diagnose.key')} />
      <span className="w-2 shrink-0" aria-hidden />
    </DiagnosisRowFrame>
  );
}
