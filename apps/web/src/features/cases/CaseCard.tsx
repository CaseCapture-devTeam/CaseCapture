import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, Copy, FileStack, Image as ImageIcon, MoreHorizontal, RotateCcw, Trash2 } from 'lucide-react';
import type { CaseRecord } from '@/domain/types';
import { db } from '@/storage/db';
import { objectUrl, useRelativeTime } from '@/lib/hooks';
import { Badge, IconButton, cx } from '@/ui/primitives';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { Menu, type MenuItem } from '@/ui/overlays';
import { SpecialtyIcon } from '@/ui/SpecialtyIcon';
import { getSpecialty } from '@/app/stores';

export const STATUS_TONE = { draft: 'neutral', active: 'accent', completed: 'ok', archived: 'neutral' } as const;

function useCover(c: CaseRecord) {
  return useLiveQuery(async () => {
    const photos = await db.photos.where('caseId').equals(c.id).toArray();
    const hero = photos.find((p) => p.id === c.heroId);
    const cover = photos.filter((p) => p.cover).sort((a, b) => a.order - b.order)[0];
    const first = photos.filter((p) => p.category !== 'unused').sort((a, b) => a.order - b.order)[0];
    return { thumb: (hero ?? cover ?? first)?.thumb ?? null, count: photos.length };
  }, [c.id, c.heroId]);
}

export interface CaseActions {
  duplicate: (c: CaseRecord) => void;
  template: (c: CaseRecord) => void;
  trash: (c: CaseRecord) => void;
  restore?: (c: CaseRecord) => void;
  destroy?: (c: CaseRecord) => void;
}

function menuItems(c: CaseRecord, a: CaseActions, t: (k: string) => string, templatesOn: boolean): MenuItem[] {
  if (c.deletedAt)
    return [
      { label: t('common.restore'), icon: <RotateCcw />, onSelect: () => a.restore?.(c) },
      { label: t('library.deleteForever'), icon: <Trash2 />, danger: true, onSelect: () => a.destroy?.(c) },
    ];
  return [
    { label: t('common.duplicate'), icon: <Copy />, onSelect: () => a.duplicate(c) },
    ...(templatesOn ? [{ label: t('library.useAsTemplate'), icon: <FileStack />, onSelect: () => a.template(c) }] : []),
    { label: t('library.moveToTrash'), icon: <Trash2 />, danger: true, separatorBefore: true, onSelect: () => a.trash(c) },
  ];
}

export function CaseCard({ c, actions, selected, onSelect }: { c: CaseRecord; actions: CaseActions; selected?: boolean; onSelect?: (on: boolean) => void }) {
  const { t, i18n } = useTranslation();
  const rel = useRelativeTime();
  const cover = useCover(c);
  const sp = getSpecialty(c.specialty);
  const url = objectUrl(cover?.thumb);
  const templatesOn = useGlobalFeatures().templates;
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <article
      // Long-press (touch) or right-click opens OUR menu instead of the browser's link/image menu.
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuOpen(true);
      }}
      className={cx(
        'group relative isolate flex flex-col overflow-hidden rounded-[var(--radius)] border bg-surface [-webkit-touch-callout:none]',
        'transition-[border-color,box-shadow,transform] duration-150 hover:-translate-y-0.5 hover:shadow-md',
        selected ? 'border-accent ring-2 ring-accent/25' : 'border-line',
      )}
    >
      <Link to={c.deletedAt ? '#' : `/cases/${c.id}`} className="flex flex-1 flex-col" aria-label={c.patient.name || t('editor.untitled')}>
        <div className="relative aspect-[16/10] overflow-hidden bg-surface-2">
          {url ? (
            <img data-patient-photo src={url} alt="" loading="lazy" className="size-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]" />
          ) : (
            <div className="grid size-full place-items-center text-ink-3">
              <ImageIcon className="size-7 opacity-50" />
            </div>
          )}
          <div className="absolute start-2.5 top-2.5 flex gap-1.5">
            <Badge tone={STATUS_TONE[c.status]} className="bg-surface/90 backdrop-blur">
              {t(`status.${c.status}`)}
            </Badge>
            {c.exportedAt && (
              <Badge tone="ok" className="bg-surface/90 backdrop-blur">
                <Check className="size-3" />
                {t('library.exported')}
              </Badge>
            )}
          </div>
        </div>
        <div className="flex flex-1 flex-col gap-2 p-3.5">
          <div className="flex items-start gap-2.5">
            <SpecialtyIcon id={sp.id} size="sm" />
            <div className="min-w-0 flex-1">
              <h3 data-patient-field className="truncate text-[15px] font-bold text-ink">{c.patient.name || t('editor.untitled')}</h3>
              <p className="truncate text-[12.5px] text-ink-3">
                {i18n.language === 'ar' ? sp.nameAr : sp.name} · {c.casetype}
              </p>
            </div>
          </div>
          {c.patient.cc && <p className="line-clamp-2 text-[13px] italic leading-snug text-ink-2">“{c.patient.cc}”</p>}
          <div className="mt-auto flex items-center justify-between pt-1 text-[12px] text-ink-3">
            <span className="tnum">{rel(c.updatedAt)}</span>
            <span className="inline-flex items-center gap-1 tnum">
              <ImageIcon className="size-3.5" />
              {cover?.count ?? 0}
            </span>
          </div>
        </div>
      </Link>
      {/* Always visible on touch screens (phones, tablets); on a mouse device it appears on hover or keyboard focus. */}
      <div
        className={cx(
          'absolute end-2 top-2 flex gap-1 transition-opacity duration-150',
          !menuOpen && 'pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100',
        )}
      >
        {onSelect && (
          <label className="grid size-8 cursor-pointer place-items-center rounded-lg bg-surface/90 shadow-sm backdrop-blur">
            <input type="checkbox" checked={!!selected} onChange={(e) => onSelect(e.target.checked)} className="size-4 accent-[var(--accent)]" aria-label="Select" />
          </label>
        )}
        <Menu
          trigger={
            <IconButton label={t('common.more')} size="sm" variant="secondary" className="bg-surface/90 backdrop-blur">
              <MoreHorizontal className="size-4" />
            </IconButton>
          }
          items={menuItems(c, actions, t, templatesOn)}
          open={menuOpen}
          onOpenChange={setMenuOpen}
        />
      </div>
    </article>
  );
}

export function CaseRow({ c, actions }: { c: CaseRecord; actions: CaseActions }) {
  const { t, i18n } = useTranslation();
  const rel = useRelativeTime();
  const cover = useCover(c);
  const sp = getSpecialty(c.specialty);
  const url = objectUrl(cover?.thumb);
  const templatesOn = useGlobalFeatures().templates;
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuOpen(true);
      }}
      className="group flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors duration-150 hover:bg-surface-2 [-webkit-touch-callout:none]"
    >
      <Link to={c.deletedAt ? '#' : `/cases/${c.id}`} className="flex min-w-0 flex-1 items-center gap-3">
        <div className="size-12 shrink-0 overflow-hidden rounded-lg bg-surface-2">{url && <img data-patient-photo src={url} alt="" className="size-full object-cover" loading="lazy" />}</div>
        <div className="min-w-0 flex-1">
          <div data-patient-field className="truncate text-[14.5px] font-semibold text-ink">{c.patient.name || t('editor.untitled')}</div>
          <div className="truncate text-[12.5px] text-ink-3">
            {i18n.language === 'ar' ? sp.nameAr : sp.name} · {c.casetype}
            {c.patient.cc ? ` · “${c.patient.cc}”` : ''}
          </div>
        </div>
        <Badge tone={STATUS_TONE[c.status]} className="hidden sm:inline-flex">
          {t(`status.${c.status}`)}
        </Badge>
        <span className="hidden w-24 text-end text-[12.5px] text-ink-3 tnum md:block">{rel(c.updatedAt)}</span>
      </Link>
      <Menu
        trigger={
          <IconButton label={t('common.more')} size="sm">
            <MoreHorizontal className="size-4" />
          </IconButton>
        }
        items={menuItems(c, actions, t, templatesOn)}
        open={menuOpen}
        onOpenChange={setMenuOpen}
      />
    </div>
  );
}

