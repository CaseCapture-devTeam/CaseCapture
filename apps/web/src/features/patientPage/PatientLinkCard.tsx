import { useTranslation } from 'react-i18next';
import { Copy, ExternalLink, MessageCircle, Share2 } from 'lucide-react';
import type { PatientPageDto } from '@casecapture/shared';
import { publicOrigin } from '@/app/publicAddress';
import type { CasePatientPage } from '@/domain/types';
import { Button, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { copyText } from '@/features/export/deliver';
import { canWebShare, whatsappChatUrl } from '@/features/referral/logic';
import { trackFeature } from '@/features/sync/caseEvents';
import type { PageContent } from './content';
import { OpenedChip } from '@/ui/OpenedChip';
import { dateText, dateTimeText } from '@/lib/dates';
import { patientPageUrl, pageEndsAt } from './model';
import { captionPageOf, patientCaption } from './tell';

const dateTime = (lang: string, ms: number): string => dateTimeText(ms, lang);
const dateOnly = (lang: string, ms: number): string => dateText(ms, lang, { day: 'numeric', month: 'long', year: 'numeric' });

/** The two halves of a page's status: the open count as the chip's words (null while the page is switched off or the server could not be asked), and the quieter rest. */
export interface PageStatusParts {
  chip: string | null;
  opened: boolean;
  rest: string;
}

/**
 * "Opened 3 times" as the chip, then "Updated 3 Oct, 10:30 · works until 1 Jan 2027". The server's list gives the open count and the exact end; without it (offline) the end
 * is worked out from the last update on this device and there is no chip.
 */
export function usePageStatusParts() {
  const { t, i18n } = useTranslation();
  return (page: Pick<CasePatientPage, 'updatedAt' | 'stoppedAt'>, dto: PatientPageDto | null): PageStatusParts => {
    const lang = i18n.language;
    // A page that is switched off works no more: it says when it was switched off instead of when it works until.
    if (page.stoppedAt !== undefined) return { chip: null, opened: false, rest: dateTime(lang, page.stoppedAt) ? t('patientPage.status.off', { when: dateTime(lang, page.stoppedAt) }) : '' };
    // The end is always worked out HERE from the last update, on the dentist's own calendar (90 calendar days at the same clock time, summer time included): the server's
    // number is only its own safety rule. A moment that is not real (0, missing) hides its part instead of printing 1970.
    const updated = dateTime(lang, dto?.updatedAt ?? page.updatedAt);
    const until = dateOnly(lang, pageEndsAt({ updatedAt: dto?.updatedAt ?? page.updatedAt }));
    const rest = [updated ? t('patientPage.status.updated', { when: updated }) : '', until ? t('patientPage.status.until', { date: until }) : ''].filter(Boolean).join(' · ');
    if (!dto) return { chip: null, opened: false, rest };
    return dto.openCount > 0 ? { chip: t('patientPage.status.openedChip', { count: dto.openCount }), opened: true, rest } : { chip: t('patientPage.status.notOpenedChip'), opened: false, rest };
  };
}

const anchorBtn = cx(
  'inline-flex h-10 min-w-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border border-line bg-surface px-4 text-sm font-semibold text-ink pointer-coarse:h-11',
  'transition-[background-color,border-color,color] duration-150 ease-out hover:border-line-strong hover:bg-surface-2',
);

/** What the WhatsApp message may say about the page: its words in the app language, whether the sent page shows them, and the first name when the page shows it. Without it the message is the short form. */
export interface PatientLinkCaption {
  content: PageContent | null;
  /** The sent page shows exactly this content (nothing changed since the last update). */
  fresh: boolean;
  firstName: string | null;
}

/**
 * The patient's link: the address (read only, always left to right), Copy, Send on WhatsApp, Share (where the device can) and Open, and the status
 * line. The WhatsApp message is written in the dentist's own language (the app's): the page itself has both languages and the patient switches. With the patient's number (`phone`, kept on the device)
 * the button opens that chat directly; without one, WhatsApp asks which chat.
 */
export function PatientLinkCard({ page, dto, specialty, phone, caption }: { page: CasePatientPage; dto: PatientPageDto | null; specialty?: string; phone?: string; caption?: PatientLinkCaption }) {
  const { t, i18n } = useTranslation();
  const status = usePageStatusParts()(page, dto);
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  // The link carries the dentist's language after the key, so the page opens in the language it was sent in (nothing our server can see).
  const url = patientPageUrl(publicOrigin(), page.id, page.key, lang);
  const words = caption?.content ?? null;
  const message = patientCaption(
    {
      lang,
      url,
      firstName: caption?.firstName ?? null,
      doctor: words?.clinic.doctor,
      clinic: words?.clinic.name,
      page: words ? captionPageOf(words, { fresh: caption?.fresh ?? false }) : undefined,
    },
    (key, options) => i18n.t(key, options),
  );
  const sent = () => void trackFeature('patient_page_send', specialty);

  const copy = async () => {
    sent();
    if (await copyText(url)) toast(t('patientPage.link.copied'), { tone: 'ok' });
    else toast(t('patientPage.link.copyFailed'), { tone: 'error' });
  };
  const nativeShare = async () => {
    try {
      await navigator.share({ url, title: t('patientPage.link.shareTitle') });
      sent();
    } catch {
      /* the dentist closed the share sheet */
    }
  };

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-line p-3" data-testid="pp-link-card" data-page-id={page.id} data-off={page.stoppedAt !== undefined ? 'true' : undefined}>
      <div className="text-[13px] font-semibold text-ink-2">{t('patientPage.linkTitle')}</div>
      <label className="sr-only" htmlFor={`pp-url-${page.id}`}>
        {t('patientPage.link.label')}
      </label>
      <input
        id={`pp-url-${page.id}`}
        readOnly
        dir="ltr"
        value={url}
        onFocus={(e) => e.currentTarget.select()}
        data-testid="pp-url"
        className="h-11 w-full rounded-[10px] border border-line bg-surface-2 px-3 text-start text-[13px] text-ink-2 outline-none focus:border-accent focus:ring-[3px] focus:ring-accent/20"
      />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="pp-status-line">
        {status.chip && <OpenedChip label={status.chip} opened={status.opened} testId="pp-opened" />}
        {status.rest ? (
          <p className="min-w-0 text-[12.5px] leading-snug text-ink-3" data-testid="pp-status">
            {status.rest}
          </p>
        ) : null}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <Button variant="primary" icon={<Copy className="size-4" aria-hidden />} onClick={() => void copy()}>
          {t('patientPage.link.copy')}
        </Button>
        <a
          className={anchorBtn}
          href={whatsappChatUrl(message, phone)}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="pp-whatsapp"
          onClick={sent}
        >
          <MessageCircle className="size-4" aria-hidden />
          {t('patientPage.link.whatsapp')}
        </a>
        {canWebShare() && (
          <Button icon={<Share2 className="size-4" aria-hidden />} onClick={() => void nativeShare()}>
            {t('patientPage.link.share')}
          </Button>
        )}
        <Button icon={<ExternalLink className="size-4" aria-hidden />} onClick={() => window.open(url, '_blank', 'noopener')}>
          {t('patientPage.link.open')}
        </Button>
      </div>
    </div>
  );
}
