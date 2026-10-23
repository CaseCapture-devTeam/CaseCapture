import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Heart, Image as ImageIcon } from 'lucide-react';
import { db, kvGet, kvSet } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { Button } from '@/ui/primitives';
import { InviteDialogHost } from '@/features/referral/InviteDialogHost';
import { openInviteDialog } from '@/features/referral/inviteDialogStore';
import { useInviteOffer } from '@/features/referral/useInviteOffer';
import { trackFeature } from '@/features/sync/caseEvents';
import { ExportInviteLine } from './ExportInvite';

/**
 * Never put in a backup (the `hero.` prefix, see `isDeviceOnlyKey`), but it follows the ACCOUNT as a synced preference (`fifthExportCardAt`, see
 * `features/prefs/flags.ts`): the time (ms) the one-time card after the dentist's fifth exported case was shown. 0 / missing = never shown.
 */
export const FIFTH_EXPORT_CARD_KEY = 'hero.fifthExportCardAt';
/** The card comes with the first results screen at which the dentist has made this many cases. */
export const FIFTH_EXPORT_AT = 5;

/**
 * How many cases the dentist has exported in all: the larger of this device's own count (cases with files made, not in the bin; the one on screen is
 * always one of them) and the server's tally from the licence card (every charged case, whichever device made it). No network call. undefined = not read yet.
 */
export function useExportedTotal(caseId: string): number | undefined {
  const ids = useLiveQuery(async () => new Set(await db.cases.filter((c) => !!c.exportedAt && !c.deletedAt).primaryKeys()), [], undefined);
  const charged = useSession((s) => s.licence?.level?.cases ?? 0);
  if (!ids) return undefined;
  return Math.max(charged, ids.size + (ids.has(caseId) ? 0 : 1));
}

/** The card must be on screen this long before it counts as seen (a screen that is rebuilt a moment after it appears must not use it up unseen). */
export const FIFTH_EXPORT_SEEN_MS = 1500;

/**
 * What sits under the finished files to invite a colleague: the calm invite line, or ONCE (the first results screen with five or more exported cases
 * in all, on any device) a warmer card instead. After that one showing the invite line is back. Nothing draws while the memories are being read, so
 * the line never flashes before the card.
 */
export function ExportNudge({ caseId, onShareWork }: { caseId: string; onShareWork?: () => void }) {
  const offer = useInviteOffer();
  const shownAt = useLiveQuery(() => kvGet<number>(FIFTH_EXPORT_CARD_KEY, 0), [], undefined);
  const total = useExportedTotal(caseId);
  const [latched, setLatched] = useState(false);
  const [closed, setClosed] = useState(false);

  const eligible = shownAt === 0 && total !== undefined && total >= FIFTH_EXPORT_AT && (!!offer || !!onShareWork);
  useEffect(() => {
    if (eligible && !latched) setLatched(true);
  }, [eligible, latched]);

  // Seen: after a moment on screen, or at once when the dentist taps something. It is then remembered for the account (here and on every device) and counted once.
  const seen = useRef(false);
  const markSeen = useCallback(() => {
    if (seen.current) return;
    seen.current = true;
    void kvSet(FIFTH_EXPORT_CARD_KEY, Date.now()).catch(() => undefined);
    void trackFeature('fifth_export_card_shown');
  }, []);
  useEffect(() => {
    if (!latched || closed) return;
    const id = window.setTimeout(markSeen, FIFTH_EXPORT_SEEN_MS);
    return () => window.clearTimeout(id);
  }, [latched, closed, markSeen]);

  if (shownAt === undefined || total === undefined) return null;
  if (!latched) return <ExportInviteLine />;
  if (closed) return null;
  return <FifthExportCard
      count={total}
      offer={offer}
      onShareWork={onShareWork}
      onAct={markSeen}
      onClose={() => {
        markSeen();
        setClosed(true);
      }}
    />;
}

/** "You have made 5 cases": tell a colleague (the existing invite pop-up, with the existing reward words) or share your work (the social picture card). */
export function FifthExportCard({ count, offer, onShareWork, onAct, onClose }: { count: number; offer: ReturnType<typeof useInviteOffer>; onShareWork?: () => void; onAct?: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  const line = offer
    ? offer.credits > 0
      ? t('rewards.inviteMoment.afterExport', { count: offer.credits, when: t(`invite.whenThey_${offer.trigger}`) })
      : t('rewards.inviteMoment.afterExportPlain')
    : null;
  return (
    <section aria-labelledby="fifth-export-title" data-testid="fifth-export-card" className="mt-3 rounded-xl border border-line bg-surface-2 p-3.5">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
          <Heart className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id="fifth-export-title" className="text-[16px] font-bold leading-snug text-ink">
            {t('fifthExport.title', { count })}
          </h3>
          {line && (
            <p className="mt-0.5 text-[13.5px] leading-snug text-ink-2" data-testid="fifth-export-text">
              {line}
            </p>
          )}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {offer && (
          <Button
            variant="primary"
            aria-haspopup="dialog"
            data-testid="fifth-export-tell"
            onClick={() => {
              onAct?.();
              void trackFeature('fifth_export_card_tap');
              openInviteDialog();
            }}
          >
            {t('fifthExport.tell')}
          </Button>
        )}
        {onShareWork && (
          <Button
            variant={offer ? 'secondary' : 'primary'}
            icon={<ImageIcon className="size-4" aria-hidden />}
            data-testid="fifth-export-share"
            onClick={() => {
              onAct?.();
              void trackFeature('fifth_export_card_tap');
              onShareWork();
            }}
          >
            {t('fifthExport.share')}
          </Button>
        )}
        <Button variant="ghost" data-testid="fifth-export-later" onClick={onClose}>
          {t('fifthExport.later')}
        </Button>
      </div>
      <p className="mt-2 text-[12.5px] leading-snug text-ink-3">{t('fifthExport.once')}</p>
      {offer && <InviteDialogHost data={offer.data} />}
    </section>
  );
}
