import { shareDiesAt } from '@casecapture/shared';
import { dateTimeText, userTimeZone } from '@/lib/dates';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { Copy, ExternalLink, MessageCircle, Pencil, RefreshCw, Share2, Trash2 } from 'lucide-react';
import { isShareSlug, type ShareDto } from '@casecapture/shared';
import { isApiError } from '@/features/auth/api';
import { publicOrigin } from '@/app/publicAddress';
import { Button, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { copyText } from '@/features/export/deliver';
import { canWebShare, whatsappShareUrl } from '@/features/referral/logic';
import { trackFeature } from '@/features/sync/caseEvents';
import { OpenedChip } from '@/ui/OpenedChip';
import { AutoUpdateSwitch } from '@/features/pages/AutoUpdateSwitch';
import { AutoNote } from '@/features/pages/AutoLive';
import { shareUrlFor, type ShareLocal } from './store';
import { putShareOptions } from './api';
import { LinkInsights } from './LinkInsights';
import { LeadsForLink } from './LeadsInbox';
import { ExtraTag } from './ShareLimitUi';

const dateTime = (lang: string, ms: number): string => dateTimeText(ms, lang);

/** When the link stops, worked out HERE from its last open (7 calendar days at the same clock time on the dentist's own calendar); the server's number is only its own safety rule. */
const stopsAt = (dto: ShareDto): number => shareDiesAt({ createdAt: dto.createdAt, lastOpenedAt: dto.lastOpenedAt }, userTimeZone());

/** The two halves of a link's status: the open count as the chip's words, and the quieter rest ("first opened … · stops …"). */
export interface ShareStatusParts {
  /** "Opened 3 times" / "Not opened yet"; null when the server could not be asked. */
  chip: string | null;
  opened: boolean;
  /** "first opened 2 Oct, 10:30 · stops 3 Oct, 10:30" (or "stops …"; "Stops by …" when the server could not be asked). */
  rest: string;
}

export function useShareStatusParts() {
  const { t, i18n } = useTranslation();
  return (local: Pick<ShareLocal, 'diesAt'> | null, dto: ShareDto | null): ShareStatusParts => {
    const lang = i18n.language;
    if (dto) {
      const stopsOn = dateTime(lang, stopsAt(dto));
      const stops = stopsOn ? t('share.status.stops', { date: stopsOn }) : '';
      const followers = dto.followers && dto.followers > 0 ? ` · ${t('share.status.followers', { count: dto.followers })}` : '';
      return dto.firstOpenedAt
        ? { chip: t('share.status.opened', { count: Math.max(1, dto.openCount) }) + followers, opened: true, rest: [dateTime(lang, dto.firstOpenedAt) ? t('share.status.firstOpened', { when: dateTime(lang, dto.firstOpenedAt) }) : '', stops].filter(Boolean).join(' · ') }
        : { chip: t('share.status.notOpened') + followers, opened: false, rest: stops };
    }
    return { chip: null, opened: false, rest: local && dateTime(lang, local.diesAt) ? t('share.status.stopsBy', { date: dateTime(lang, local.diesAt) }) : '' };
  };
}

/** "Opened 3 times · first opened 2 Oct, 10:30 · stops 3 Oct, 10:30" (or "Not opened yet · stops …"; "Stops by …" when the server could not be asked), as one line of text. */
export function useShareStatus() {
  const parts = useShareStatusParts();
  return (local: Pick<ShareLocal, 'diesAt'> | null, dto: ShareDto | null): string => {
    const p = parts(local, dto);
    return [p.chip, p.rest].filter(Boolean).join(' · ');
  };
}

/** How often the link was opened as a chip with an eye, then the quieter rest of the line. */
export function ShareStatusLine({ local, dto }: { local: Pick<ShareLocal, 'diesAt'> | null; dto: ShareDto | null }) {
  const parts = useShareStatusParts()(local, dto);
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="share-status-line">
      {parts.chip && <OpenedChip label={parts.chip} opened={parts.opened} testId="share-opened" />}
      {parts.rest ? (
        <p className="min-w-0 text-[12.5px] leading-snug text-ink-3" data-testid="share-status">
          {parts.rest}
        </p>
      ) : null}
    </div>
  );
}

const anchorBtn = cx(
  'inline-flex h-10 min-w-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border border-line bg-surface px-4 text-sm font-semibold text-ink pointer-coarse:h-11',
  'transition-[background-color,border-color,color] duration-150 ease-out hover:border-line-strong hover:bg-surface-2',
);

/**
 * One live link: the address (read only, always left to right), Copy, WhatsApp, Share (where the phone or browser can), Open and Remove,
 * and a line saying how often it was opened and when it stops. Used for the link just made and for the case's current link.
 */
export function ShareLinkCard({
  share,
  dto,
  lang,
  specialty,
  title,
  onRemove,
  removing,
  update,
  pro,
  insights,
  onDtoChange,
  onRenewExtra,
  renewing,
  message,
}: {
  share: ShareLocal;
  dto: ShareDto | null;
  /** The language the shared page is written in (it decides the language of the WhatsApp line). */
  lang: 'en' | 'ar';
  /** The case's specialty, for the anonymous "link copied / sent" counts (nothing else about the case is ever counted). */
  specialty?: string;
  title?: string;
  onRemove: () => void;
  removing?: boolean;
  /** "Update the shared copy": whether the case is ahead of the copy, and the action. Left out where updating makes no sense (the link just made, offline). */
  update?: { stale: boolean; busy: boolean; onUpdate: () => void; auto?: { on: boolean; onChange: (on: boolean) => void }; /** A Pro dentist's link whose page lacks the identity card (it was made before the card existed): the update brings it. */ card?: boolean };
  /** A Pro dentist: the readable address can be renamed and the link's insights show. Anyone else sees a one-line teaser for the insights (when `insights` is on). */
  pro?: boolean;
  /** Show the link's insights (Pro) or their teaser (anyone else). Left out on the link just made. */
  insights?: boolean;
  /** The server's new view of the link after the dentist renamed it. */
  onDtoChange?: (dto: ShareDto) => void;
  /** "Renew" on a link that rides on a paid extra. */
  onRenewExtra?: () => void;
  renewing?: boolean;
  /** The line that goes before the link in Copy, WhatsApp and Share ("Dr. Yousef shared an Orthodontics case with you:"), built by the chat preview. Left out = the old short text. */
  message?: string;
}) {
  const { t, i18n } = useTranslation();
  const url = shareUrlFor(publicOrigin(), share, dto);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(dto?.slug ?? '');
  const [nameBusy, setNameBusy] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const canName = !!pro && !!dto && !!dto.handle;
  const saveName = async () => {
    const next = name.trim().toLowerCase();
    if (!isShareSlug(next)) return setNameError(t('share.income.address.invalid'));
    setNameBusy(true);
    setNameError(null);
    try {
      const fresh = await putShareOptions(share.shareId, { slug: next });
      onDtoChange?.(fresh);
      setEditing(false);
      toast(t('share.income.address.saved'), { tone: 'ok' });
    } catch (e) {
      setNameError(isApiError(e) && e.code === 'share_slug_taken' ? t('share.income.address.taken') : isApiError(e) && e.code === 'share_slug_invalid' ? t('share.income.address.invalid') : t('share.income.address.failed'));
    } finally {
      setNameBusy(false);
    }
  };

  const copy = async () => {
    void trackFeature('share_link_copy', specialty);
    if (await copyText(message ? `${message}\n${url}` : url)) toast(t('share.link.copied'), { tone: 'ok' });
    else toast(t('share.link.copyFailed'), { tone: 'error' });
  };
  const nativeShare = async () => {
    try {
      await navigator.share({ url, title: t('share.link.shareTitle'), ...(message ? { text: message } : {}) });
      void trackFeature('export_share_sheet', specialty);
    } catch {
      /* the dentist closed the share sheet */
    }
  };

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-line p-3" data-testid="share-link-card" data-share-id={share.shareId}>
      {title && <div className="text-[13px] font-semibold text-ink-2">{title}</div>}
      {canName ? (
        <div className="flex items-center justify-between gap-2">
          <label className="text-[13px] font-semibold text-ink-2" htmlFor={`share-url-${share.shareId}`}>
            {t('share.income.address.label')}
          </label>
          <button
            type="button"
            onClick={() => {
              setName(dto?.slug ?? '');
              setNameError(null);
              setEditing((e) => !e);
            }}
            data-testid="share-edit-name"
            className="inline-flex min-h-8 items-center gap-1 rounded-md px-1.5 text-[13px] font-semibold text-accent-text outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-accent/40 pointer-coarse:min-h-11"
          >
            <Pencil className="size-3.5" aria-hidden />
            {t('share.income.address.edit')}
          </button>
        </div>
      ) : (
        <label className="sr-only" htmlFor={`share-url-${share.shareId}`}>
          {t('share.link.label')}
        </label>
      )}
      {editing && canName && (
        <div className="flex flex-col gap-2 rounded-lg bg-surface-2 p-2.5" data-testid="share-name-form">
          <label className="text-[12.5px] font-semibold text-ink-2" htmlFor={`share-name-${share.shareId}`}>
            {t('share.income.address.nameLabel')}
          </label>
          <div dir="ltr" className="flex h-11 items-center rounded-[10px] border border-line bg-surface ps-3 text-[12.5px] text-ink-3 focus-within:border-accent focus-within:ring-[3px] focus-within:ring-accent/20">
            <span className="shrink-0">/dr/{dto?.handle}/</span>
            <input
              id={`share-name-${share.shareId}`}
              value={name}
              onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
              maxLength={60}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className="h-full min-w-0 flex-1 bg-transparent px-1 text-[14px] text-ink outline-none"
            />
          </div>
          {nameError && (
            <p role="alert" className="text-[12.5px] text-danger">
              {nameError}
            </p>
          )}
          <div className="flex gap-2">
            <Button size="sm" variant="primary" loading={nameBusy} onClick={() => void saveName()}>
              {t('share.income.address.save')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={nameBusy}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      )}
      <input
        id={`share-url-${share.shareId}`}
        readOnly
        dir="ltr"
        value={url}
        onFocus={(e) => e.currentTarget.select()}
        data-testid="share-url"
        className="h-11 w-full rounded-[10px] border border-line bg-surface-2 px-3 text-start text-[13px] text-ink-2 outline-none focus:border-accent focus:ring-[3px] focus:ring-accent/20"
      />
      <ShareStatusLine local={share} dto={dto} />
      {dto?.extraEndsAt ? <ExtraTag endsAt={dto.extraEndsAt} lang={i18n.language} onRenew={onRenewExtra} renewing={renewing} /> : null}
      {insights && dto && <LinkInsights shareId={share.shareId} pro={!!pro} refreshKey={dto.openCount} />}
      {insights && dto && pro && <LeadsForLink shareId={share.shareId} refreshKey={dto.openCount} />}
      {update && (
        <div className="flex flex-col gap-1.5 rounded-lg bg-surface-2 p-2.5" data-testid="share-update" data-stale={update.stale ? '' : undefined}>
          <p className="text-[12.5px] leading-snug text-ink-2" data-testid={update.card && !update.stale ? 'share-update-card' : undefined}>{update.card && !update.stale ? t('share.update.card') : update.stale ? update.auto?.on ? <AutoNote kind="share" caseId={share.caseId} fallback={t('share.update.staleAuto')} testId="share-update-live" /> : t('share.update.stale') : t('share.update.upToDate')} {t('share.update.sameLink')}</p>
          {update.auto && <AutoUpdateSwitch kind="share" caseId={share.caseId} id={`share-auto-${share.shareId}`} checked={update.auto.on} onChange={update.auto.onChange} lastAt={share.sharedAt ?? share.createdAt} />}
          {(update.stale || update.card) && (
            <div>
              <Button size="sm" variant="primary" icon={<RefreshCw className="size-4" aria-hidden />} loading={update.busy} onClick={update.onUpdate} data-testid="share-update-button">
                {t('share.update.button')}
              </Button>
            </div>
          )}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <Button variant="primary" icon={<Copy className="size-4" aria-hidden />} onClick={() => void copy()}>
          {t('share.link.copy')}
        </Button>
        <a
          className={anchorBtn}
          href={whatsappShareUrl(message ? `${message}\n${url}` : t('share.link.whatsappText', { url, lng: lang }))}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="share-whatsapp"
          onClick={() => void trackFeature('share_link_whatsapp', specialty)}
        >
          <MessageCircle className="size-4" aria-hidden />
          {t('share.link.whatsapp')}
        </a>
        {canWebShare() && (
          <Button icon={<Share2 className="size-4" aria-hidden />} onClick={() => void nativeShare()}>
            {t('share.link.share')}
          </Button>
        )}
        <Button icon={<ExternalLink className="size-4" aria-hidden />} onClick={() => window.open(url, '_blank', 'noopener')}>
          {t('share.link.open')}
        </Button>
        <Button variant="ghost" className="text-danger hover:text-danger" icon={<Trash2 className="size-4" aria-hidden />} loading={removing} onClick={onRemove}>
          {t('share.link.remove')}
        </Button>
      </div>
    </div>
  );
}
