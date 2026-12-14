import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import Dexie from 'dexie';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, Copy, FileStack, Image as ImageIcon, Link2, MoreHorizontal, Send, RotateCcw, Sparkles, Trash2, UserPlus, Users } from 'lucide-react';
import { isSample } from '@/features/sample/flag';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { editedOf } from '@/domain/edited';
import { db } from '@/storage/db';
import { useRelativeTime } from '@/lib/hooks';
import { thumbUrl, type ThumbSource } from '@/features/photos/thumbUrl';
import { tinyOfPhoto } from '@/features/photos/tinyStore';
import { Badge, IconButton, cx } from '@/ui/primitives';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { Menu, type MenuItem } from '@/ui/overlays';
import { SpecialtyIcon } from '@/ui/SpecialtyIcon';
import { getSpecialty } from '@/app/stores';
import { JourneyProgress } from './JourneyProgress';
import { useJourneyView } from './useJourneyView';
import { dotted } from '@/lib/text';
import { TeamChip, useTeamChipData } from '@/features/team/TeamChip';
import { TeamPageMenuLabel } from '@/features/team/useShareFromMenu';
import { readDiagnoseProto } from '@/app/diagnoseProto';

export const STATUS_TONE = { draft: 'neutral', active: 'accent', completed: 'ok', archived: 'neutral' } as const;

/** How many of a case's first photos (in order) are looked at to find its cover when no hero photo is chosen. */
const COVER_LOOKAHEAD = 24;

/**
 * The small picture and the photo count of a card. It reads the chosen hero photo, or only the first few photos in
 * order, plus a count: never every full-size photo of the case (that froze tablets with many cards on screen).
 */
export interface Cover extends Partial<Omit<ThumbSource, 'thumb'>> {
  thumb: Blob | null;
  count: number;
}

/** Only what a card needs to draw a photo's thumbnail (the stored thumbnail and its small display copy from the `photoTiny` table, one row), never the full image. */
const coverOf = async (p: PhotoRecord, count: number): Promise<Cover> => ({ thumb: p.thumb, w: p.w, h: p.h, ...(await tinyOfPhoto(p.id)), count });

export async function loadCover(caseId: string, heroId: string | null | undefined): Promise<Cover> {
  const count = await db.photos.where('caseId').equals(caseId).count();
  const hero = heroId ? await db.photos.get(heroId) : undefined;
  if (hero?.thumb) return coverOf(hero, count);
  // A photo marked as cover wins, else the first one in use. Read one row at a time and stop at the cover.
  const found: { marked?: PhotoRecord; firstUsed?: PhotoRecord } = {};
  await db.photos
    .where('[caseId+order]')
    .between([caseId, Dexie.minKey], [caseId, Dexie.maxKey])
    .limit(COVER_LOOKAHEAD)
    .until((p) => p.cover === true, true)
    .each((p) => {
      if (p.cover) found.marked ??= p;
      else if (!found.firstUsed && p.category !== 'unused') found.firstUsed = p;
    });
  const pick = found.marked ?? found.firstUsed;
  return pick?.thumb ? coverOf(pick, count) : { thumb: null, count };
}

/** The picture address of a card's cover: the display copy when it is there, else the stored thumbnail. */
const coverUrl = (cover: Cover | undefined): string | undefined => (cover?.thumb ? thumbUrl(cover as ThumbSource) : undefined);

function useCover(c: CaseRecord) {
  return useLiveQuery(() => loadCover(c.id, c.heroId), [c.id, c.heroId]);
}

/** The tappable body of a card or row: opens the case, or (in the trash, where a case cannot be opened) offers Restore / Delete. */
function CaseTap({ c, actions, className, children }: { c: CaseRecord; actions: CaseActions; className: string; children: ReactNode }) {
  const { t } = useTranslation();
  const label = c.patient.name || t('editor.untitled');
  if (c.deletedAt)
    return (
      <button type="button" className={cx(className, 'text-start')} aria-label={label} onClick={() => actions.inspectTrashed?.(c)}>
        {children}
      </button>
    );
  return (
    <Link to={`/cases/${c.id}`} className={className} aria-label={label}>
      {children}
    </Link>
  );
}

export interface CaseActions {
  duplicate: (c: CaseRecord) => void;
  template: (c: CaseRecord) => void;
  /** Open the "Share a link" dialog of a case (any case that is not in the trash; left out where sharing a link is not offered). */
  share?: (c: CaseRecord) => void;
  /** Open the editor of a case on its journey with the "Patient page" dialog open (left out where the patient page is switched off). */
  patientPage?: (c: CaseRecord) => void;
  trash: (c: CaseRecord) => void;
  restore?: (c: CaseRecord) => void;
  destroy?: (c: CaseRecord) => void;
  /** Trash only: a tap on a trashed case (it cannot be opened) asks what to do with it. */
  inspectTrashed?: (c: CaseRecord) => void;
  /** Go to the team page of a shared case (team switch on). */
  teamPage?: (c: CaseRecord) => void;
  /** Open the sharing dialog for a case that is not shared yet (team switch on; left out where the page has no dialog for it). */
  shareTeam?: (c: CaseRecord) => void;
}

function menuItems(c: CaseRecord, a: CaseActions, t: (k: string) => string, templatesOn: boolean, shareOn: boolean, pageOn: boolean, teamsOn: boolean, unread: number): MenuItem[] {
  if (c.deletedAt)
    return [
      { label: t('common.restore'), icon: <RotateCcw />, onSelect: () => a.restore?.(c) },
      { label: t('library.deleteForever'), icon: <Trash2 />, danger: true, onSelect: () => a.destroy?.(c) },
    ];
  return [
    { label: t('common.duplicate'), icon: <Copy />, onSelect: () => a.duplicate(c) },
    ...(templatesOn ? [{ label: t('library.useAsTemplate'), icon: <FileStack />, onSelect: () => a.template(c) }] : []),
    ...(pageOn && a.patientPage ? [{ label: t('patientPage.menu'), icon: <Send />, onSelect: () => a.patientPage?.(c) }] : []),
    ...(shareOn && a.share ? [{ label: t('share.menu'), icon: <Link2 />, onSelect: () => a.share?.(c) }] : []),
    // The team, next to the other ways of sharing: a shared case opens its team page, any other case can be shared with colleagues.
    ...(teamsOn && c.team && a.teamPage ? [{ label: <TeamPageMenuLabel unread={unread} />, icon: <Users />, onSelect: () => a.teamPage?.(c) }] : []),
    ...(teamsOn && !c.team && a.shareTeam ? [{ label: t('team.chip.menuShare'), icon: <UserPlus />, onSelect: () => a.shareTeam?.(c) }] : []),
    { label: t('library.moveToTrash'), icon: <Trash2 />, danger: true, separatorBefore: true, onSelect: () => a.trash(c) },
  ];
}

/**
 * `compact` (PROTOTYPE, new design, Home's Recent on a phone): two cards side by side, so the photo is shorter, only the status badge shows on it and the complaint line waits for a
 * wider screen. From 640px up the card is the usual one.
 */
export function CaseCard({ c, actions, selected, onSelect, compact }: { c: CaseRecord; actions: CaseActions; selected?: boolean; onSelect?: (on: boolean) => void; compact?: boolean }) {
  const { t, i18n } = useTranslation();
  const rel = useRelativeTime();
  const cover = useCover(c);
  const sp = getSpecialty(c.specialty);
  const url = coverUrl(cover);
  const features = useGlobalFeatures();
  const templatesOn = features.templates;
  const shareOn = features.htmlExport;
  const pageOn = features.patientPage;
  const teamsOn = features.teams;
  const teamNews = useTeamChipData(teamsOn ? c.team?.id : undefined);
  const [menuOpen, setMenuOpen] = useState(false);
  const journey = useJourneyView(c, true);
  const progress = !!journey?.started && journey.total > 0;
  // PROTOTYPE (new design, owner 2026-11-28): small text a little larger on phones (dates, specialty)
  const calm = !!readDiagnoseProto();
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
      <CaseTap c={c} actions={actions} className="flex flex-1 flex-col">
        <div className={cx('relative overflow-hidden bg-surface-2', compact ? 'aspect-[4/3] sm:aspect-[16/10]' : 'aspect-[16/10]')}>
          {url ? (
            <img data-patient-photo src={url} alt="" loading="lazy" className="size-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]" />
          ) : (
            <div className="grid size-full place-items-center text-ink-3">
              <ImageIcon className="size-7 opacity-50" />
            </div>
          )}
          <div className="absolute start-2.5 top-2.5 flex gap-1.5">
            {isSample(c) && (
              <Badge tone="accent" className="bg-surface/90 backdrop-blur">
                <Sparkles className="size-3" aria-hidden />
                {t('sample.chip')}
              </Badge>
            )}
            <Badge tone={STATUS_TONE[c.status]} className="bg-surface/90 backdrop-blur">
              {t(`status.${c.status}`)}
            </Badge>
            {c.exportedAt && (
              <Badge tone="ok" className={cx('bg-surface/90 backdrop-blur', compact && 'max-sm:hidden')}>
                <Check className="size-3" />
                {t('library.exported')}
              </Badge>
            )}
          </div>
        </div>
        <div className={cx('flex flex-1 flex-col gap-2', compact ? 'p-2.5 sm:p-3.5' : 'p-3.5')}>
          <div className="flex items-start gap-2.5">
            <SpecialtyIcon id={sp.id} size="sm" />
            <div className="min-w-0 flex-1">
              <h3 data-patient-field className="truncate text-[15px] font-bold text-ink">{c.patient.name || t('editor.untitled')}</h3>
              <p className={cx('truncate text-ink-3', calm ? 'text-[13.5px]' : 'text-[12.5px]')}>
                {dotted(i18n.language === 'ar' ? sp.nameAr : sp.name, c.casetype)}
              </p>
            </div>
          </div>
          {c.patient.cc && <p className={cx('line-clamp-2 text-[13px] italic leading-snug text-ink-2', compact && 'max-sm:hidden')}>“{c.patient.cc}”</p>}
          {/* A case that uses the treatment journey shows how far it is, just above the footer; every other card is unchanged. */}
          {progress && <JourneyProgress view={journey} className="mt-auto pt-1" />}
          <div className={cx('flex items-center justify-between text-ink-3', calm ? 'text-[13px]' : 'text-[12px]', progress ? 'pt-0.5' : 'mt-auto pt-1')}>
            <span className="tnum">{rel(editedOf(c))}</span>
            <span className="inline-flex items-center gap-1 tnum">
              <ImageIcon className="size-3.5" />
              {cover?.count ?? 0}
            </span>
          </div>
        </div>
      </CaseTap>
      {/* Shared with colleagues (team switch on): a button of its own, over the picture, outside the link. */}
      {c.team && !c.deletedAt && <TeamChip c={c} className="absolute start-2.5 top-10 z-10 bg-surface/90 shadow-sm backdrop-blur" />}
      {/* Always visible on touch screens (phones, tablets); on a mouse device it appears on hover or keyboard focus. */}
      <div
        className={cx(
          'absolute end-2 top-2 flex gap-1 transition-opacity duration-150',
          !menuOpen && 'pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100',
        )}
      >
        {onSelect && (
          <label className="grid size-11 cursor-pointer place-items-center">
            <span className="grid size-8 place-items-center rounded-lg bg-surface/90 shadow-sm backdrop-blur">
              <input type="checkbox" checked={!!selected} onChange={(e) => onSelect(e.target.checked)} className="size-4 accent-[var(--accent)]" aria-label={t('library.selectCase')} />
            </span>
          </label>
        )}
        <Menu
          trigger={
            <IconButton label={t('common.more')} size="sm" variant="secondary" className="bg-surface/90 backdrop-blur">
              <MoreHorizontal className="size-4" />
            </IconButton>
          }
          items={menuItems(c, actions, t, templatesOn, shareOn, pageOn, teamsOn, teamNews?.unread ?? 0)}
          open={menuOpen}
          onOpenChange={setMenuOpen}
        />
      </div>
    </article>
  );
}

export function CaseRow({ c, actions, selected, onSelect }: { c: CaseRecord; actions: CaseActions; selected?: boolean; onSelect?: (on: boolean) => void }) {
  const { t, i18n } = useTranslation();
  const rel = useRelativeTime();
  const cover = useCover(c);
  const sp = getSpecialty(c.specialty);
  const url = coverUrl(cover);
  const features = useGlobalFeatures();
  const templatesOn = features.templates;
  const shareOn = features.htmlExport;
  const pageOn = features.patientPage;
  const teamsOn = features.teams;
  const teamNews = useTeamChipData(teamsOn ? c.team?.id : undefined);
  const [menuOpen, setMenuOpen] = useState(false);
  const journey = useJourneyView(c, true);
  // PROTOTYPE (new design, owner 2026-11-28): the patient's name is never cut ("Hana …"); the status and the last edit go under it, so nothing squeezes it on a phone
  const calm = !!readDiagnoseProto();
  return (
    <div
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuOpen(true);
      }}
      className={cx('group flex items-center gap-1 rounded-xl px-1.5 py-2 transition-colors duration-150 hover:bg-surface-2 [-webkit-touch-callout:none]', selected && 'bg-accent-soft')}
    >
      {onSelect && (
        <label className="grid size-11 shrink-0 cursor-pointer place-items-center">
          <input type="checkbox" checked={!!selected} onChange={(e) => onSelect(e.target.checked)} className="size-[18px] accent-[var(--accent)]" aria-label={t('library.selectCase')} />
        </label>
      )}
      <CaseTap c={c} actions={actions} className="flex min-w-0 flex-1 items-center gap-3 px-1.5">
        <div className="size-12 shrink-0 overflow-hidden rounded-lg bg-surface-2">{url && <img data-patient-photo src={url} alt="" className="size-full object-cover" loading="lazy" />}</div>
        <div className="min-w-0 flex-1">
          <div data-patient-field className={cx('text-[14.5px] font-semibold text-ink', calm ? 'line-clamp-2 break-words' : 'truncate')}>
            {c.patient.name || t('editor.untitled')}
          </div>
          <div className={cx('truncate text-ink-3', calm ? 'text-[13.5px]' : 'text-[12.5px]')}>
            {calm ? (
              <>
                <span className={cx('font-semibold', c.status === 'draft' ? 'text-ink-2' : c.status === 'completed' ? 'text-ok' : 'text-accent-text')}>{t(`status.${c.status}`)}</span>
                {` · ${dotted(i18n.language === 'ar' ? sp.nameAr : sp.name)} · ${rel(editedOf(c))}`}
              </>
            ) : (
              <>
                {dotted(i18n.language === 'ar' ? sp.nameAr : sp.name, c.casetype)}
                {c.patient.cc ? ` · “${c.patient.cc}”` : ''}
              </>
            )}
          </div>
        </div>
        <JourneyProgress view={journey} wide={false} className="hidden shrink-0 sm:flex" />
        {isSample(c) && (
          <Badge tone="accent" className="shrink-0">
            <Sparkles className="size-3" aria-hidden />
            {t('sample.chip')}
          </Badge>
        )}
        {!calm && (
          <Badge tone={STATUS_TONE[c.status]} className="hidden sm:inline-flex">
            {t(`status.${c.status}`)}
          </Badge>
        )}
        {!calm && <span className="hidden w-24 text-end text-[12.5px] text-ink-3 tnum md:block">{rel(editedOf(c))}</span>}
      </CaseTap>
      {c.team && !c.deletedAt && <TeamChip c={c} className="mx-1" />}
      <Menu
        trigger={
          <IconButton label={t('common.more')} size="sm">
            <MoreHorizontal className="size-4" />
          </IconButton>
        }
        items={menuItems(c, actions, t, templatesOn, shareOn, pageOn, teamsOn, teamNews?.unread ?? 0)}
        open={menuOpen}
        onOpenChange={setMenuOpen}
      />
    </div>
  );
}

