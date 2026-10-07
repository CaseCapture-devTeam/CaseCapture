import { useTranslation } from 'react-i18next';
import { ArrowUpDown, FilePlus2, FileX2, Palette, Pencil, SlidersHorizontal, SmilePlus, type LucideIcon } from 'lucide-react';
import type { ContentDiffSummary, ContentDoc } from '@casecapture/shared';
import { diffLines, specialtyName, type DiffLine } from './docOps';

const ICONS: Record<DiffLine['kind'], LucideIcon> = {
  added: FilePlus2,
  removed: FileX2,
  changed: Pencil,
  order: ArrowUpDown,
  access: Palette,
  defaults: SlidersHorizontal,
  toothChart: SmilePlus,
};

/** "What will change", in plain words: specialties added, removed, edited, the order, design access and defaults. */
export function ChangeSummary({ summary, docs, empty }: { summary: ContentDiffSummary; /** Documents to look specialty names up in (newest first). */ docs: readonly (Pick<ContentDoc, 'specialties'> | null | undefined)[]; empty?: string }) {
  const { t, i18n } = useTranslation();
  const lines = diffLines(summary);
  if (lines.length === 0) return <p className="rounded-xl bg-surface-2 px-3.5 py-3 text-[13.5px] text-ink-3">{empty ?? t('console.content.diff.none')}</p>;
  return (
    <ul className="flex flex-col gap-2">
      {lines.map((l) => {
        const Icon = ICONS[l.kind];
        const names = l.ids.map((id) => specialtyName(docs, id, i18n.language)).join(', ');
        return (
          <li key={l.kind} className="flex items-start gap-3 rounded-xl border border-line px-3.5 py-2.5 text-[14px]">
            <Icon className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
            <span className="min-w-0 text-ink">{t(`console.content.diff.${l.kind}`, { count: l.ids.length, names })}</span>
          </li>
        );
      })}
    </ul>
  );
}
