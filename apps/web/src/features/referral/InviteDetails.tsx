import { useTranslation } from 'react-i18next';
import { Copy, Info, MessageCircle, Share2 } from 'lucide-react';
import type { ReferralDto } from '@casecapture/shared';
import { publicOrigin } from '@/app/publicAddress';
import { Button } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { canWebShare, copyText, inviteLink, whatsappShareUrl } from './logic';

/** The words and the link of one invite, worked out from the dentist's data (the headline, the line that follows the owner's trigger, the share message). */
export function useInviteCopy(data: ReferralDto) {
  const { t } = useTranslation();
  const trigger = data.trigger;
  const link = inviteLink(data.code ?? '', publicOrigin());
  const gift = data.inviteeCredits > 0;
  // Nothing in it for the inviter (the owner set 0): say "Invite a colleague", never "get 0 free cases".
  const headline = data.inviterCredits > 0 ? t('invite.headline', { count: data.inviterCredits }) : t('invite.title');
  const body = gift ? t('invite.body', { count: data.inviteeCredits, when: t(`invite.whenThey_${trigger}`) }) : t('invite.bodyNoGift', { when: t(`invite.whenColleague_${trigger}`) });
  const message = gift ? t('invite.message', { count: data.inviteeCredits, after: t(`invite.after_${trigger}`), link }) : t('invite.messageNoGift', { link });
  return { headline, body, link, message };
}

/**
 * What the dentist needs to invite someone: the link with Copy / Share / WhatsApp, how many colleagues joined and, when
 * it applies, the note about the monthly limit. The heading and the line that follows the trigger belong to the dialog
 * header (see `InviteDialog`).
 */
export function InviteDetails({ data, copy: text }: { data: ReferralDto; copy: ReturnType<typeof useInviteCopy> }) {
  const { t } = useTranslation();
  const { link, message } = text;
  const trigger = data.trigger;
  const capReached = data.monthlyCap > 0 && data.rewardedThisMonth >= data.monthlyCap;

  const copy = async () => {
    toast((await copyText(link)) ? t('invite.copied') : t('invite.copyFailed'), { tone: 'default' });
  };
  const share = async () => {
    try {
      await navigator.share({ title: t('invite.shareTitle'), text: message, url: link });
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') await copy();
    }
  };

  return (
    <div>
      <div className="mt-1 flex min-h-11 min-w-0 items-center rounded-[10px] border border-line bg-surface-2 px-3">
        <span className="sr-only">{t('invite.linkLabel')}</span>
        <input
          readOnly
          value={link}
          dir="ltr"
          aria-label={t('invite.linkLabel')}
          onFocus={(e) => e.currentTarget.select()}
          className="w-full min-w-0 truncate bg-transparent text-[16px] text-ink outline-none sm:text-[14px]"
        />
      </div>
      <div className="mt-2 flex flex-wrap gap-2 [&>*]:min-w-[7.5rem] [&>*]:flex-1">
        <Button variant="secondary" icon={<Copy className="size-4" aria-hidden />} onClick={() => void copy()}>
          {t('invite.copy')}
        </Button>
        {canWebShare() && (
          <Button variant="secondary" icon={<Share2 className="size-4" aria-hidden />} onClick={() => void share()}>
            {t('invite.share')}
          </Button>
        )}
        <a
          href={whatsappShareUrl(message)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-10 select-none items-center justify-center gap-2 whitespace-nowrap rounded-[10px] bg-accent px-4 text-sm font-semibold text-on-accent shadow-sm transition-colors duration-150 hover:bg-accent-hover pointer-coarse:h-11"
        >
          <MessageCircle className="size-4" aria-hidden />
          {t('invite.whatsapp')}
        </a>
      </div>

      <p className="mt-4 text-[13px] font-medium text-ink-3" aria-live="polite">
        {data.invited === 0 ? t('invite.statsEmpty') : t(`invite.stats_${trigger}`, { invited: data.invited, joined: data.joined })}
      </p>
      {capReached && (
        <p className="mt-1 flex items-start gap-1.5 text-[13px] leading-snug text-ink-3" role="note">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{t('invite.capReached', { count: data.monthlyCap })}</span>
        </p>
      )}
    </div>
  );
}
