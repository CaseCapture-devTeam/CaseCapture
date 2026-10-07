import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Image as ImageIcon, Info, KeyRound, RotateCw, TriangleAlert, Users } from 'lucide-react';
import { getSpecialty } from '@/app/stores';
import { CasesTabs } from '@/features/cases/CasesTabs';
import { formatDate } from '@/features/billing/logic';
import { Badge, Button, Card, EmptyState, PageHeader, cx } from '@/ui/primitives';
import { SpecialtyIcon } from '@/ui/SpecialtyIcon';
import { RoleChip, SampleBadge, StepsBar, useWhen } from './parts';
import { drName } from './names';
import { OpenWithPassword } from './OpenWithPassword';
import type { SharedCaseSummary } from './store';
import { StopRemoteButton } from './StopRemoteButton';
import { useSharedList } from './useTeam';

/** "2 comments · 1 proposal waiting", or the words for "nothing". */
export function waitingLine(t: (k: string, o?: Record<string, unknown>) => string, s: Pick<SharedCaseSummary, 'commentCount' | 'openProposals'>): string {
  const parts: string[] = [];
  if (s.commentCount > 0) parts.push(t('team.card.comments', { count: s.commentCount }));
  if (s.openProposals > 0) parts.push(t('team.card.proposals', { count: s.openProposals }));
  return parts.length ? parts.join(' · ') : t('team.card.quiet');
}

const DAY = 86_400_000;
/** "Ends 3 Nov" while the end is within 30 days (before that it is not worth a line). */
const endsSoon = (endsAt: number | null, now: number): boolean => endsAt !== null && endsAt - now <= 30 * DAY;

/**
 * A case this device has no key for yet. A colleague who was added by name sees "almost ready": the case opens here by itself when a device that holds it is
 * next online (and the invite link, if they have one, still works). The lead's version (shared from another device) also lets them stop sharing it, as nothing
 * else on this device can.
 */
function LockedCard({ s, onStopped }: { s: SharedCaseSummary; onStopped: () => void }) {
  const { t, i18n } = useTranslation();
  const lead = drName(s.lead.name, i18n.language) || s.lead.name;
  const mine = s.role === 'lead';
  return (
    <li>
      <Card as="article" data-shared-case={s.id} data-locked className="flex h-full flex-col gap-3 p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-2 text-ink-2">
            <KeyRound className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-bold leading-snug text-ink">{mine ? t('team.list.leadLockedTitle') : t('team.list.lockedTitle', { name: lead })}</h2>
            <p className="mt-0.5 text-[13.5px] font-semibold leading-snug text-ink-2">{mine ? t('team.list.leadLockedBody') : t('team.list.almostBody', { name: lead })}</p>
          </div>
        </div>
        {mine ? (
          <StopRemoteButton teamCaseId={s.id} onStopped={onStopped} />
        ) : (
          <>
            <OpenWithPassword leadName={lead} />
            <p className="text-[13px] leading-snug text-ink-3">{t('team.list.almostLink')}</p>
          </>
        )}
        <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <RoleChip role={s.role} you />
          <Badge tone="neutral">{t('team.list.lockedChip')}</Badge>
          {endsSoon(s.endsAt, Date.now()) && s.endsAt !== null && <span className="text-[12.5px] text-ink-3">{t('team.list.ends', { date: formatDate(s.endsAt, i18n.language, false) })}</span>}
        </div>
      </Card>
    </li>
  );
}

/**
 * One shared case as a card. `onHome` is for the Home page's "Recent" grid (a plain grid of cards, not a list): the card sits in a `div` instead of an
 * `li` and wears a "Shared with you" chip over the corner of its picture. In the "Shared with me" tab every card is shared, so no chip there.
 */
export function SharedCard({ s, onStopped, onHome }: { s: SharedCaseSummary; onStopped: () => void; onHome?: boolean }) {
  const { t, i18n } = useTranslation();
  const when = useWhen();
  const Wrapper = onHome ? 'div' : 'li';
  const ar = i18n.language === 'ar';
  if (s.locked) return <LockedCard s={s} onStopped={onStopped} />;
  const sp = getSpecialty(s.specialtyId);
  const title = ar && s.titleAr ? s.titleAr : s.title;
  const waiting = s.commentCount > 0 || s.openProposals > 0;
  return (
    <Wrapper {...(onHome ? { className: 'h-full' } : {})}>
      <Card
        as="article"
        data-shared-case={s.id}
        className="group relative isolate flex h-full flex-col overflow-hidden transition-[border-color,box-shadow] duration-150 hover:border-line-strong hover:shadow-md"
      >
        {/* The case's picture, the same 16:10 look as a card in My cases; the specialty's icon stands in while the case has no usable picture. */}
        <div className="relative aspect-[16/10] shrink-0 overflow-hidden bg-surface-2" data-shared-cover>
          {s.cover ? (
            <img data-patient-photo src={s.cover} alt="" loading="lazy" className="size-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]" />
          ) : (
            <div className="grid size-full place-items-center">
              <SpecialtyIcon id={s.specialtyId} size="lg" />
            </div>
          )}
          {onHome && (
            <span className="absolute start-2.5 top-2.5" data-shared-with-you>
              <Badge tone="accent" className="shadow-sm">
                <Users className="size-3" aria-hidden />
                {t('team.list.sharedWithYou')}
              </Badge>
            </span>
          )}
        </div>
        <div className="flex flex-1 flex-col gap-3 p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <SpecialtyIcon id={s.specialtyId} />
            <div className="min-w-0 flex-1">
              {/* The whole card is the link: the title stretches its tap area over it. */}
              <h2 className="text-[15px] font-bold leading-snug text-ink">
                <Link to={`/cases/shared/${s.id}`} className="break-words after:absolute after:inset-0 after:content-['']">
                  {title}
                </Link>
              </h2>
              <p className="mt-0.5 truncate text-[13px] text-ink-3">{s.role === 'lead' ? t('team.card.ledByYou') : t('team.card.ledBy', { name: s.lead.name })}</p>
            </div>
            {s.unread > 0 && (
              <Badge tone="accent" className="shrink-0">
                {t('team.list.news', { count: s.unread })}
              </Badge>
            )}
            {s.sample && <SampleBadge />}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <RoleChip role={s.role} you />
            <span className="text-[12.5px] font-semibold text-ink-2">{ar && sp.nameAr ? sp.nameAr : sp.name}</span>
          </div>
          <StepsBar done={s.stepsDone} total={s.stepsTotal} />
          <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-line pt-3 text-[12.5px] text-ink-3">
            <span className={cx(waiting && 'font-semibold text-ink-2')}>{waitingLine(t, s)}</span>
            <span className="inline-flex items-center gap-3">
              <span>{t('team.card.activity', { when: when(s.lastActivity) })}</span>
              {s.photoCount !== undefined && (
                <span className="inline-flex items-center gap-1 tnum" data-photo-count>
                  <ImageIcon className="size-3.5" aria-hidden />
                  <span aria-hidden>{s.photoCount}</span>
                  <span className="sr-only">{t('team.teaser.photos', { count: s.photoCount })}</span>
                </span>
              )}
            </span>
          </div>
          {endsSoon(s.endsAt, Date.now()) && s.endsAt !== null && (
            <p className="-mt-1 text-[12.5px] font-medium text-warn" data-ends>
              {t('team.list.ends', { date: formatDate(s.endsAt, i18n.language, false) })}
            </p>
          )}
        </div>
      </Card>
    </Wrapper>
  );
}

/** Cases > Shared with me: the cases colleagues invited the dentist to follow (and the ones the dentist leads with a team). */
export default function SharedWithMe() {
  const { t } = useTranslation();
  const { state, reload } = useSharedList();
  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
      <PageHeader title={t('library.title')} subtitle={t('team.subtitle')} />
      <CasesTabs className="mt-5" />
      {state.kind === 'ready' && state.data.some((x) => x.sample) && (
        <p className="mt-4 flex items-start gap-2 rounded-xl bg-surface-2 px-3.5 py-2.5 text-[13.5px] leading-snug text-ink-2" data-team-preview>
          <Info className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
          {t('team.previewNote')}
        </p>
      )}
      <div className="mt-5">
        {state.kind === 'loading' && (
          <div role="status" aria-busy aria-label={t('common.loading')} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1].map((i) => (
              <div key={i} className="h-44 animate-pulse rounded-[var(--radius)] bg-surface-2 motion-reduce:animate-none" />
            ))}
          </div>
        )}
        {state.kind === 'error' && (
          <EmptyState
            icon={<TriangleAlert className="size-7" aria-hidden />}
            title={t('team.error.load')}
            action={
              <Button variant="primary" icon={<RotateCw className="size-4" />} onClick={reload}>
                {t('common.retry')}
              </Button>
            }
          />
        )}
        {state.kind === 'ready' && state.data.length === 0 && <EmptyState icon={<Users className="size-7" aria-hidden />} title={t('team.empty.title')} body={t('team.empty.body')} />}
        {state.kind === 'ready' && state.data.length > 0 && (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {state.data.map((s) => (
              <SharedCard key={s.id} s={s} onStopped={reload} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
