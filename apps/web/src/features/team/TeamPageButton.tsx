import { Suspense, lazy, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { UserPlus, Users } from 'lucide-react';
import type { CaseRecord } from '@/domain/types';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { Button } from '@/ui/primitives';
import { sharedCaseRoute } from './links';
import { useTeamChipData } from './TeamChip';

// The sharing dialog is its own chunk, fetched when "Share with colleagues" is first tapped.
const InviteDialog = lazy(() => import('./InviteDialog').then((m) => ({ default: m.InviteDialog })));

/** "Team page": goes to the detailed page of a shared case. (Its own component, so the router is only asked for when the button is drawn.) */
function OpenTeamPage({ teamId, unread, className }: { teamId: string; unread: number; className?: string }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  return (
    <Button
      variant="secondary"
      icon={<Users className="size-4" aria-hidden />}
      className={className}
      onClick={() => nav(sharedCaseRoute(teamId))}
      aria-label={unread > 0 ? t('team.chip.pageNews', { count: unread }) : undefined}
      data-testid="team-page-open"
    >
      {t('team.chip.page')}
      {unread > 0 && (
        <span aria-hidden className="grid min-w-5 place-items-center rounded-full bg-accent px-1.5 text-[11.5px] leading-5 text-on-accent tnum" data-testid="team-page-badge">
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </Button>
  );
}

/**
 * The team button of the treatment journey. A shared case: "Team page" opens the detailed page of the sharing (comments, suggestions, photos), with a count
 * of what colleagues did since the lead last looked (the same count the sharing dialog shows). A case not shared yet: "Share with colleagues" opens the
 * sharing dialog. Draws nothing while the owner's team switch is off.
 */
export function TeamPageButton({ c, className }: { c: CaseRecord; className?: string }) {
  const { t } = useTranslation();
  const on = useGlobalFeatures().teams;
  const data = useTeamChipData(on ? c.team?.id : undefined);
  const [open, setOpen] = useState(false);
  // Once opened the dialog stays mounted (closed), so it can give focus back to the button when it closes.
  const [used, setUsed] = useState(false);
  if (!on) return null;
  // The dialog is drawn beside whichever button shows: sharing turns "Share with colleagues" into "Team page" while the dialog is still open
  // (its next screen is where the colleague is invited), so it must not go away with the first button.
  return (
    <>
      {c.team ? (
        <OpenTeamPage teamId={c.team.id} unread={data?.unread ?? 0} className={className} />
      ) : (
        <Button
          variant="secondary"
          icon={<UserPlus className="size-4" aria-hidden />}
          className={className}
          onClick={() => {
            setUsed(true);
            setOpen(true);
          }}
          data-testid="team-share-open"
        >
          {t('team.chip.menuShare')}
        </Button>
      )}
      {used && (
        <Suspense fallback={null}>
          <InviteDialog open={open} onOpenChange={setOpen} c={c} />
        </Suspense>
      )}
    </>
  );
}
