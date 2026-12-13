import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MessageCircle, Trash2 } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { useRelativeTime } from '@/lib/hooks';
import { deleteShareAsk, listShareAsks } from './api';
import { openLeads, whatsappChatUrl, type Lead } from './leads';

/**
 * THE QUESTIONS VIEWERS ASKED (Pro). The server holds them locked (ciphertext only); this device opens them with the account lock and shows each one with the viewer's WhatsApp number and a "Reply on WhatsApp" button,
 * in the notifications panel and on the link's card. "Remove" forgets one on the server. A question this device cannot open yet (no account lock here) is simply not listed.
 */

/** The dentist's questions, opened on this device. `enabled` = look now (the bell is open, the link's card is on screen). Never throws. */
export function useLeads(enabled: boolean): { leads: Lead[]; loading: boolean; failed: boolean; remove: (id: string) => Promise<void>; reload: () => void } {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setLoading(true);
    setFailed(false);
    listShareAsks()
      .then((asks) => openLeads(asks))
      .then(
        (opened) => {
          if (live) setLeads(opened);
        },
        () => live && setFailed(true),
      )
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [enabled, tick]);
  const remove = useCallback(async (id: string) => {
    setLeads((all) => all.filter((l) => l.id !== id));
    try {
      await deleteShareAsk(id);
    } catch {
      setTick((n) => n + 1); // it is still there: show it again
    }
  }, []);
  return { leads, loading, failed, remove, reload: () => setTick((n) => n + 1) };
}

/** One question: who it is about, the words, the number and "Reply on WhatsApp". `item` makes the two buttons menu items (inside the bell's menu). */
export function LeadCard({ lead, onRemove, wrapButton }: { lead: Lead; onRemove: () => void; wrapButton?: (node: JSX.Element) => JSX.Element }) {
  const { t } = useTranslation();
  const rel = useRelativeTime();
  const chat = whatsappChatUrl(lead.phone);
  const wrap = wrapButton ?? ((n: JSX.Element) => n);
  return (
    <div className="flex flex-col gap-1.5 rounded-xl bg-accent-soft/40 p-3" data-testid="lead-card" data-lead-id={lead.id}>
      <p className="text-[13.5px] font-semibold leading-snug text-ink" dir="auto">
        {lead.caseName ? t('share.income.asks.about', { case: lead.caseName }) : t('share.income.asks.aboutUnknown')}
        <span className="font-normal text-ink-3" dir="ltr">
          {' · '}
          {lead.phone}
        </span>
      </p>
      <p className="text-[13.5px] leading-snug text-ink-2" dir="auto">
        “{lead.q}”
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {chat &&
          wrap(
            <a
              href={chat}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="lead-reply"
              className={cx('inline-flex h-10 select-none items-center gap-1.5 rounded-full bg-ok-soft px-3 text-[13px] font-bold text-ok outline-none focus-visible:ring-[3px] focus-visible:ring-accent/40 pointer-coarse:h-11')}
            >
              <MessageCircle className="size-4" aria-hidden />
              {t('share.income.asks.reply')}
            </a>,
          )}
        {wrap(
          <button
            type="button"
            onClick={onRemove}
            data-testid="lead-remove"
            className="inline-flex h-10 select-none items-center gap-1.5 rounded-full px-2.5 text-[12.5px] font-semibold text-ink-3 outline-none hover:text-danger focus-visible:ring-[3px] focus-visible:ring-accent/40 pointer-coarse:h-11"
          >
            <Trash2 className="size-3.5" aria-hidden />
            {t('share.income.asks.remove')}
          </button>,
        )}
        <span className="text-[12px] text-ink-3">{rel(lead.receivedAt)}</span>
      </div>
    </div>
  );
}

/** The questions about ONE link, on its card (Pro). Nothing is drawn while there are none. */
export function LeadsForLink({ shareId, refreshKey }: { shareId: string; refreshKey?: number }) {
  const { t } = useTranslation();
  const { leads, remove } = useLeads(true);
  void refreshKey;
  const mine = leads.filter((l) => l.shareId === shareId);
  if (mine.length === 0) return null;
  return (
    <div className="flex flex-col gap-2" data-testid="link-leads" aria-label={t('share.income.asks.title')}>
      <h4 className="text-[13px] font-bold text-ink">{t('share.income.asks.title')}</h4>
      {mine.map((l) => (
        <LeadCard key={l.id} lead={l} onRemove={() => void remove(l.id)} />
      ))}
    </div>
  );
}
