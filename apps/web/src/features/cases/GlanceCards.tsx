import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { db } from '@/storage/db';
import { readGlance, toGlance, writeGlance, type CaseGlance, type GlanceSource } from '@/storage/glance';
import { Badge, cx } from '@/ui/primitives';
import { SpecialtyIcon } from '@/ui/SpecialtyIcon';
import { getSpecialty } from '@/app/stores';
import { useRelativeTime } from '@/lib/hooks';
import { dotted } from '@/lib/text';
import { CaseCardSkeleton } from './CaseCardSkeleton';
import { STATUS_TONE } from './CaseCard';

/**
 * The last known list of cases, shown while the real list is still being read (see `storage/glance.ts`): never an empty page and never "No cases yet" for a dentist who has cases.
 * It is read once, at once (localStorage), when the screen opens.
 */
export function useGlance(): CaseGlance[] {
  const [list] = useState(() => readGlance(db.name));
  return list;
}

/** Keeps the last known list up to date: called with the real list as soon as it has been read (nothing while it is still `undefined`). */
export function useRememberGlance(cases: readonly GlanceSource[] | undefined): void {
  useEffect(() => {
    if (cases) writeGlance(db.name, toGlance(cases));
  }, [cases]);
}

/** The calm line above the placeholders: it says what is happening, and is read out once by a screen reader. */
export function LoadingCasesLine({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <p role="status" data-loading-cases className={cx('flex items-center gap-2 text-[13.5px] font-medium text-ink-3', className)}>
      <span aria-hidden className="size-2 rounded-full bg-accent animate-pulse motion-reduce:animate-none" />
      {t('library.loadingCases')}
    </p>
  );
}

/** One case of the last known list: name, specialty, status and when it changed. It opens the case (the editor reads the case itself); it has no menu or picture yet. */
export function GlanceCard({ item, row }: { item: CaseGlance; row?: boolean }) {
  const { t, i18n } = useTranslation();
  const rel = useRelativeTime();
  const sp = getSpecialty(item.specialty);
  const label = item.name || t('editor.untitled');
  return (
    <Link
      to={`/cases/${item.id}`}
      data-glance-case
      aria-label={label}
      className={cx(
        'flex min-h-11 items-center gap-3 border border-line bg-surface transition-colors duration-150 hover:bg-surface-2',
        row ? 'rounded-xl px-3 py-2' : 'rounded-[var(--radius)] p-3.5',
      )}
    >
      <SpecialtyIcon id={sp.id} size="sm" />
      <span className="min-w-0 flex-1">
        <span data-patient-field className="block truncate text-[15px] font-bold text-ink">
          {label}
        </span>
        <span className="block truncate text-[12.5px] text-ink-3">{dotted(i18n.language === 'ar' ? sp.nameAr : sp.name, rel(item.updatedAt))}</span>
      </span>
      <Badge tone={STATUS_TONE[item.status]}>{t(`status.${item.status}`)}</Badge>
    </Link>
  );
}

/**
 * What a page shows in place of its cases until the first read has finished: the last known list when there is one, else grey cards. Always with the "Loading your cases…" line.
 * `limit`: how many of the last known cases fit on this page.
 */
export function CasesLoading({ glance, view = 'grid', limit }: { glance: readonly CaseGlance[]; view?: 'grid' | 'list'; limit?: number }) {
  const items = limit ? glance.slice(0, limit) : glance;
  const row = view === 'list';
  return (
    <div data-cases-loading aria-busy="true">
      <LoadingCasesLine className="mb-3" />
      {items.length === 0 ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, k) => (
            <CaseCardSkeleton key={k} />
          ))}
        </div>
      ) : row ? (
        <div className="flex flex-col gap-2">
          {items.map((it) => (
            <GlanceCard key={it.id} item={it} row />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {items.map((it) => (
            <GlanceCard key={it.id} item={it} />
          ))}
        </div>
      )}
    </div>
  );
}
