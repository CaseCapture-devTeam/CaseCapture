import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, MessageCircle, Share2 } from 'lucide-react';
import { TEAM_INVITE_DAYS } from '@casecapture/shared';
import { Button, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { copyText } from '@/features/export/deliver';
import { canWebShare, whatsappShareUrl } from '@/features/referral/logic';
import { drName } from '../names';
import type { Invite } from '../store';

const anchorBtn = cx(
  'inline-flex h-10 min-w-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border border-line bg-surface px-4 text-sm font-semibold text-ink pointer-coarse:h-11',
  'transition-[background-color,border-color,color] duration-150 ease-out hover:border-line-strong hover:bg-surface-2',
);

/**
 * The invite link of one colleague: the address (read only, always left to right), Copy, WhatsApp (a ready message with no patient data in it), the
 * system Share sheet where the device has one, and the plain rule of the link. The link carries the case key after the `#`: it is shown here, inside
 * the lead's own dialog, and leaves only by the dentist's own tap.
 */
export function InviteLinkCard({ invite, lead, title, showRule = true }: { invite: Invite; lead: string; title?: string; showRule?: boolean }) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const text = t('team.dialog.whatsappText', { name: drName(lead, i18n.language), link: invite.url, interpolation: { escapeValue: false } });
  const copy = async () => {
    if (await copyText(invite.url)) toast(t('team.dialog.copied'), { tone: 'ok' });
    else toast(t('team.dialog.copyFailed'), { tone: 'error' });
  };
  const nativeShare = async () => {
    try {
      await navigator.share({ url: invite.url, text: t('team.dialog.shareTitle') });
    } catch {
      /* the dentist closed the share sheet */
    }
  };
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-line p-3" data-testid="team-link-card">
      <div className="text-[13px] font-semibold text-ink-2">{title ?? t('team.dialog.linkTitle')}</div>
      <label className="sr-only" htmlFor={`${id}-url`}>
        {t('team.dialog.linkLabel')}
      </label>
      <input
        id={`${id}-url`}
        readOnly
        dir="ltr"
        value={invite.url}
        onFocus={(e) => e.currentTarget.select()}
        data-testid="team-invite-url"
        className="h-11 w-full rounded-[10px] border border-line bg-surface-2 px-3 text-start text-[13px] text-ink-2 outline-none focus:border-accent focus:ring-[3px] focus:ring-accent/20"
      />
      {showRule && (
        <p className="text-[13px] leading-snug text-ink-2" data-testid="team-link-rule">
          {t('team.dialog.linkRule', { days: TEAM_INVITE_DAYS })} {t('team.dialog.linkKeep')}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <Button variant="primary" icon={<Copy className="size-4" aria-hidden />} onClick={() => void copy()}>
          {t('team.dialog.copy')}
        </Button>
        <a className={anchorBtn} href={whatsappShareUrl(text)} target="_blank" rel="noopener noreferrer" data-testid="team-whatsapp">
          <MessageCircle className="size-4" aria-hidden />
          {t('team.dialog.whatsapp')}
        </a>
        {canWebShare() && (
          <Button icon={<Share2 className="size-4" aria-hidden />} onClick={() => void nativeShare()}>
            {t('team.dialog.share')}
          </Button>
        )}
      </div>
    </div>
  );
}
