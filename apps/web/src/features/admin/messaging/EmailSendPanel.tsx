import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pause, Play, RotateCcw, Send } from 'lucide-react';
import { EMAIL_MAX_ATTEMPTS, type CampaignDto, type EmailStatusResponse } from '@casecapture/shared';
import { Button, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { adminApi } from '../api';
import { saveErrorText } from '../errors';
import { progressPercent, runSendLoop, type LoopResult, type LoopStop } from '../emailLogic';
import { formatNumber } from '../format';
import { Section } from '../ui/Section';
import { Callout, ErrorState, Skeleton } from '../ui/States';
import { useLoader } from '../ui/hooks';

type Mode = 'send' | 'retry';

/**
 * The numbers of one email campaign and the buttons that send it. There is no queue: this page asks the server for the next small group,
 * again and again, until nobody is waiting (the server records every email before moving on, so closing the page loses nothing: open it
 * again and press Continue). "Pause" stops after the group that is being sent.
 */
export function EmailSendPanel({ campaign, status, lang, onChanged }: { campaign: CampaignDto; status: EmailStatusResponse; lang: string; onChanged: () => void }) {
  const { t } = useTranslation();
  const stats = useLoader(() => adminApi.messaging.email.stats(campaign.id), [campaign.id, campaign.status]);
  const [running, setRunning] = useState<Mode | null>(null);
  const [pausing, setPausing] = useState(false);
  const [live, setLive] = useState<{ done: number; waiting: number } | null>(null);
  const [outcome, setOutcome] = useState<LoopStop | null>(null);
  const stop = useRef(false);
  const n = (v: number) => formatNumber(v, lang);

  // Leaving the page stops the loop (the current request finishes; nothing is lost).
  useEffect(
    () => () => {
      stop.current = true;
    },
    [],
  );

  const s = stats.data;
  const canSend = campaign.status === 'active' && status.settings.emailEnabled;

  const start = async (mode: Mode) => {
    if (!s || running) return;
    stop.current = false;
    setPausing(false);
    setOutcome(null);
    setRunning(mode);
    const base = mode === 'send' ? s.sent + s.failed : 0;
    setLive({ done: base, waiting: mode === 'send' ? s.remaining : s.retryable });
    try {
      const result: LoopResult = await runSendLoop({
        send: () => adminApi.messaging.email.sendBatch(campaign.id, mode === 'retry'),
        shouldStop: () => stop.current,
        onProgress: (totals, last) => setLive({ done: base + totals.sent + (mode === 'send' ? totals.failed : 0), waiting: last.remaining }),
      });
      setOutcome(result.reason);
    } catch (e) {
      toast(saveErrorText(t, e), { tone: 'error' });
    } finally {
      setRunning(null);
      setPausing(false);
      void stats.reload();
      onChanged();
    }
  };

  const message = (): { tone: 'info' | 'warn' | 'danger'; text: string } | null => {
    if (running) return { tone: 'info', text: t('console.messaging.email.send.running') };
    if (!status.settings.emailEnabled) return { tone: 'warn', text: t('console.messaging.email.send.switchOff') };
    if (campaign.status !== 'active') return { tone: 'info', text: t('console.messaging.email.send.notActive') };
    if (outcome === 'done') return { tone: 'info', text: t('console.messaging.email.send.done') };
    if (outcome === 'paused') return { tone: 'info', text: t('console.messaging.email.send.paused', { n: n(s?.remaining ?? 0) }) };
    if (outcome === 'daily_ceiling') return { tone: 'warn', text: t('console.messaging.email.send.ceiling', { n: n(s?.remaining ?? 0) }) };
    if (outcome === 'all_failed') return { tone: 'danger', text: t('console.messaging.email.send.allFailed') };
    if (outcome === 'stalled') return { tone: 'warn', text: t('console.messaging.email.send.stalled') };
    return null;
  };
  const note = message();
  const percent = live ? progressPercent(live.done, live.waiting) : 0;
  const retryable = s ? s.retryable : 0;

  return (
    <Section title={t('console.messaging.email.send.title')} description={t('console.messaging.email.send.desc')} className="min-w-0" id="email-send">
      {stats.error && !s ? (
        <ErrorState error={stats.error} onRetry={() => void stats.reload()} />
      ) : (
        <div className="flex flex-col gap-4">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-email-stats>
            {(
              [
                ['eligible', s?.eligible],
                ['sent', s?.sent],
                ['failed', s?.failed],
                ['waiting', s?.remaining],
                ['unsub', s?.unsubscribedAfter],
                ['paid', s?.paidWithin7d],
              ] as const
            ).map(([key, value]) => (
              <div key={key} className="rounded-xl border border-line bg-surface-2/60 px-3.5 py-3">
                <dt className="text-[12.5px] font-semibold text-ink-3">{t(`console.messaging.email.send.stat.${key}`)}</dt>
                <dd className="tnum mt-0.5 text-[20px] font-bold text-ink" data-stat={key}>
                  {value === undefined ? <Skeleton className="h-6 w-12" /> : n(value)}
                </dd>
              </div>
            ))}
          </dl>
          {s && (
            <p className="text-[12.5px] text-ink-3" data-sent-today>
              {t('console.messaging.email.send.today', { n: n(s.sentLast24h), max: n(s.dailyCeiling) })}
            </p>
          )}

          {(running || live) && (
            <div className="flex flex-col gap-1.5" data-send-progress>
              <div className="flex items-center justify-between text-[13px] font-semibold text-ink-2">
                <span>{t('console.messaging.email.send.progress', { done: n(live?.done ?? 0), total: n((live?.done ?? 0) + (live?.waiting ?? 0)) })}</span>
                <span className="tnum">{n(percent)}%</span>
              </div>
              <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={t('console.messaging.email.send.title')} className="h-2.5 overflow-hidden rounded-full bg-surface-3">
                <div className={cx('h-full rounded-full bg-accent transition-[width] duration-300 motion-reduce:transition-none')} style={{ width: `${percent}%` }} />
              </div>
            </div>
          )}

          {note && (
            <div role="status" aria-live="polite">
              <Callout tone={note.tone}>{note.text}</Callout>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {running ? (
              <Button
                variant="secondary"
                disabled={pausing}
                icon={<Pause className="size-4" aria-hidden />}
                onClick={() => {
                  stop.current = true;
                  setPausing(true);
                }}
              >
                {pausing ? t('console.messaging.email.send.pausing') : t('console.messaging.email.send.pause')}
              </Button>
            ) : (
              <>
                <Button variant="primary" disabled={!canSend || !s || s.remaining === 0} icon={s && s.sent + s.failed > 0 ? <Play className="size-4" aria-hidden /> : <Send className="size-4" aria-hidden />} onClick={() => void start('send')}>
                  {s && s.sent + s.failed > 0 ? t('console.messaging.email.send.continue') : t('console.messaging.email.send.start')}
                </Button>
                <Button variant="secondary" disabled={!canSend || !s || retryable === 0} icon={<RotateCcw className="size-4" aria-hidden />} onClick={() => void start('retry')}>
                  {t('console.messaging.email.send.retry', { n: n(retryable) })}
                </Button>
              </>
            )}
          </div>
          {s && s.failed > 0 && <p className="text-[12.5px] text-ink-3">{t('console.messaging.email.send.failedHint', { n: EMAIL_MAX_ATTEMPTS })}</p>}
        </div>
      )}
    </Section>
  );
}
