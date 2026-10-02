import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Gift, Info, MessageCircle, RefreshCw, Share2 } from 'lucide-react';
import { Button, Card, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { useSession } from '@/features/auth/session';
import { canWebShare, copyText, inviteLink, inviteVisible, whatsappShareUrl } from './logic';
import { useReferral } from './store';

/**
 * "Invite a colleague": the dentist's own link with Copy, Share and WhatsApp, the reward in plain words and how many
 * colleagues joined. Hidden when the owner switched invites off (or this account cannot invite). Used on the Dashboard
 * and on the Plans page; both share one loaded copy of the data.
 */
export function InviteCard({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { data, state, load } = useReferral();
  const online = useSession((s) => s.online);

  useEffect(() => {
    if (state === 'idle') void load();
  }, [state, load]);
  // Back online after a failed first load: try again once (only on the change from offline to online).
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current && (state === 'offline' || state === 'error')) void load();
    wasOnline.current = online;
  }, [online, state, load]);

  if (state === 'ready' && !inviteVisible(data)) return null;

  const shell = cx('p-4 sm:p-5', className);

  if (state === 'idle' || state === 'loading') {
    return (
      <Card className={shell} aria-busy="true" aria-label={t('invite.loading')}>
        <div className="flex items-center gap-3">
          <span className="size-11 shrink-0 animate-pulse rounded-xl bg-surface-3 motion-reduce:animate-none" />
          <div className="flex-1 space-y-2">
            <div className="h-4 w-2/3 animate-pulse rounded bg-surface-3 motion-reduce:animate-none" />
            <div className="h-3 w-1/2 animate-pulse rounded bg-surface-2 motion-reduce:animate-none" />
          </div>
        </div>
      </Card>
    );
  }

  if (state === 'error' || state === 'offline' || !data || !data.code) {
    return (
      <Card className={shell}>
        <div className="flex flex-wrap items-center gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-reward-soft text-reward-text">
            <Gift className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-bold text-ink">{t('invite.title')}</h2>
            <p className="text-[13.5px] text-ink-3">{state === 'offline' ? t('invite.offline') : t('invite.error')}</p>
          </div>
          <Button size="md" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => void load()}>
            {t('invite.retry')}
          </Button>
        </div>
      </Card>
    );
  }

  const link = inviteLink(data.code, window.location.origin);
  const trigger = data.trigger;
  const message = data.inviteeCredits > 0 ? t('invite.message', { count: data.inviteeCredits, after: t(`invite.after_${trigger}`), link }) : t('invite.messageNoGift', { link });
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
    <Card className={shell} aria-labelledby="invite-title">
      <div className="flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-reward-soft text-reward-text">
          <Gift className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="invite-title" className="text-[16px] font-bold leading-snug text-ink">
            {t('invite.headline', { count: data.inviterCredits })}
          </h2>
          <p className="mt-0.5 text-[13.5px] leading-snug text-ink-3">
            {data.inviteeCredits > 0 ? t('invite.body', { count: data.inviteeCredits, when: t(`invite.whenThey_${trigger}`) }) : t('invite.bodyNoGift', { when: t(`invite.whenColleague_${trigger}`) })}
          </p>
        </div>
      </div>

      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="flex min-h-11 min-w-0 flex-1 items-center rounded-[10px] border border-line bg-surface-2 px-3">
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
        <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0">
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
      </div>

      <p className="mt-3 text-[13px] font-medium text-ink-3" aria-live="polite">
        {data.invited === 0 ? t('invite.statsEmpty') : t(`invite.stats_${trigger}`, { invited: data.invited, joined: data.joined })}
      </p>
      {capReached && (
        <p className="mt-1 flex items-start gap-1.5 text-[13px] leading-snug text-ink-3" role="note">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{t('invite.capReached', { count: data.monthlyCap })}</span>
        </p>
      )}
    </Card>
  );
}
