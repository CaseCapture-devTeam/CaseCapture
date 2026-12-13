import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ArrowRight, TriangleAlert } from 'lucide-react';
import { EXPORT_ACCESS_KINDS, type ContentDoc, type ContentIssue, type ToothOption } from '@casecapture/shared';
import { Button, Card, cx } from '@/ui/primitives';
import { specialtyName } from './docOps';
import { locateIssue, type IssueLocation } from './paths';
import { issueText } from './ui';

/** The names along a tooth-chart problem's trail ("Extraction", "surgical"), from the document being edited (the position when the option is not there any more). */
function toothTrail(doc: Pick<ContentDoc, 'toothOptions'> | null | undefined, loc: IssueLocation, lang: string): string[] {
  let list: readonly ToothOption[] | undefined = loc.toothSide ? doc?.toothOptions?.[loc.toothSide] : undefined;
  return (loc.trail ?? []).map((i) => {
    const node: ToothOption | undefined = list?.[i];
    list = node?.children;
    return node ? (lang === 'ar' ? node.label.ar : node.label.en) || node.label.en : String(i + 1);
  });
}

const TOOTH_PARTS: Record<string, string> = { 'label.en': 'labelEn', 'label.ar': 'labelAr', 'short.en': 'short', 'short.ar': 'short', id: 'id', children: 'children' };

/** "Tooth chart › Planned treatment › Extraction › surgical: English name". */
function describeTooth(t: TFunction, loc: IssueLocation, doc: Pick<ContentDoc, 'toothOptions'> | null | undefined, lang: string): string {
  if (loc.part === 'first') return t('console.content.where.toothFirst', { label: loc.label ?? '' });
  const side = loc.toothSide ? t(`console.content.toothChart.sides.${loc.toothSide}`) : '';
  const head = [t('console.content.where.toothChart'), side, ...toothTrail(doc, loc, lang)].filter(Boolean).join(' › ');
  const part = loc.part ? (TOOTH_PARTS[loc.part] ?? (loc.part.startsWith('mark') ? 'mark' : '')) : '';
  return part ? `${head}: ${t(`console.content.where.toothPart.${part}`)}` : head;
}

/** "Ortho › Problem list, column 1, suggestion 4": where a problem is, in words the owner uses. */
export function describeLocation(t: TFunction, loc: IssueLocation, docs: readonly (Pick<ContentDoc, 'specialties' | 'toothOptions'> | null | undefined)[], lang: string): string {
  if (loc.area === 'toothChart') return describeTooth(t, loc, docs[0], lang);
  const label =
    loc.area === 'defaults'
      ? t(`console.content.defaults.${loc.label ?? ''}`, { defaultValue: loc.label ?? '' })
      : loc.area === 'access' && loc.field === 'accessKind' && (EXPORT_ACCESS_KINDS as readonly string[]).includes(loc.label ?? '')
        ? t(`console.content.accessKinds.${loc.label}`)
        : (loc.label ?? '');
  const sentence = t(`console.content.where.${loc.field}`, { n: loc.n, m: loc.m, label });
  if (loc.specialtyId) return `${specialtyName(docs, loc.specialtyId, lang)} › ${sentence}`;
  return sentence;
}

const SHOWN = 12;

/** Every rule the draft breaks, each with a link that jumps to the field. Publishing (and saving) waits until it is empty. */
export function ProblemsPanel({ issues, doc, id, onNavigate }: { issues: ContentIssue[]; doc: ContentDoc | null; id: string; onNavigate?: () => void }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [all, setAll] = useState(false);
  if (issues.length === 0) return null;
  const shown = all ? issues : issues.slice(0, SHOWN);

  return (
    <Card as="section" id={id} aria-labelledby={`${id}-title`} className="border-danger/40 bg-danger-soft/40 p-4">
      <h2 id={`${id}-title`} className="flex items-center gap-2 text-[15px] font-bold text-danger">
        <TriangleAlert className="size-4" aria-hidden />
        {t('console.content.problems.title', { count: issues.length })}
      </h2>
      <p className="mt-1 text-[13px] text-ink-2">{t('console.content.problems.hint')}</p>
      <ul className="mt-3 flex flex-col gap-1.5">
        {shown.map((i) => {
          const loc = locateIssue(i.path);
          return (
            <li key={`${i.path}|${i.code}`}>
              <button
                type="button"
                onClick={() => {
                  onNavigate?.();
                  navigate(loc.to, { state: { focus: loc.path } });
                }}
                className={cx('flex min-h-11 w-full items-center gap-3 rounded-xl border border-line bg-surface px-3.5 py-2 text-start transition-colors duration-150 hover:border-danger')}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-semibold text-ink">{describeLocation(t, loc, [doc], i18n.language)}</span>
                  <span className="block text-[13px] text-danger">{issueText(t, i.code)}</span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 text-[12.5px] font-semibold text-accent-text">
                  {t('console.content.problems.go')}
                  <ArrowRight className="size-3.5 rtl:rotate-180" aria-hidden />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {issues.length > SHOWN && (
        <Button variant="ghost" className="mt-2" onClick={() => setAll((a) => !a)}>
          {all ? t('console.content.problems.less') : t('console.content.problems.more', { count: issues.length - SHOWN })}
        </Button>
      )}
    </Card>
  );
}
