import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mail, Send } from 'lucide-react';
import { Button, Card, Switch } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { adminApi } from '../api';
import { useAdmin } from '../access';
import { errorText } from '../errors';
import { formatNumber, formatStamp } from '../format';
import { Skeleton } from '../ui/States';
import { useLoader } from '../ui/hooks';

/**
 * The weekly Insights e-mail, in one compact row under the page header: the switch (only the owner may change it), who it goes to and when
 * it last went, and "Send me this now" (to your own address, so you can read what the owners get on Sunday). When the server has no mail key
 * the e-mail is only written to its log: a quiet note says so, and so does the toast after "Send me this now".
 */
export function DigestControls({ lang }: { lang: string }) {
  const { t } = useTranslation();
  const isOwner = useAdmin((s) => s.me?.role) === 'owner';
  const { data, error, loading, reload, setData } = useLoader(() => adminApi.insightsDigest.status(), []);
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);

  const flip = async (enabled: boolean) => {
    setSaving(true);
    try {
      const next = await adminApi.insightsDigest.setEnabled(enabled);
      setData(next);
      toast(t(next.enabled ? 'console.insights.digest.switchedOn' : 'console.insights.digest.switchedOff'), { tone: 'ok' });
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const send = async () => {
    setSending(true);
    try {
      const r = await adminApi.insightsDigest.send();
      toast(r.delivered ? t('console.insights.digest.sent', { email: r.to }) : t('console.insights.digest.logOnly'), { tone: r.delivered ? 'ok' : 'default' });
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setSending(false);
    }
  };

  let body;
  if (!data && loading) {
    body = (
      <div role="status" aria-busy aria-label={t('common.loading')} className="flex flex-wrap items-center gap-4">
        <Skeleton className="h-6 w-52" />
        <Skeleton className="h-4 w-40" />
      </div>
    );
  } else if (!data) {
    body = (
      <p role="alert" className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px] text-danger">
        <span>{error ? errorText(t, error) : t('console.insights.digest.loadFailed')}</span>
        <button type="button" className="min-h-11 font-bold underline" onClick={() => void reload()}>
          {t('common.retry')}
        </button>
      </p>
    );
  } else {
    const who = data.owners === 0 ? t('console.insights.digest.ownersNone') : t('console.insights.digest.owners', { count: data.owners, n: formatNumber(data.owners, lang) });
    const when = data.lastSentAt ? t('console.insights.digest.lastSent', { date: formatStamp(data.lastSentAt, lang) }) : t('console.insights.digest.neverSent');
    body = (
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <Switch id="digest-switch" checked={data.enabled} disabled={!isOwner || saving} onChange={(v) => void flip(v)} label={t('console.insights.digest.title')} />
          {!isOwner && <p className="m-0 mt-1 text-[12.5px] text-ink-3">{t('console.insights.digest.ownerOnly')}</p>}
          {!data.mailReady && (
            <p data-testid="digest-mail-note" className="m-0 mt-1 max-w-[60ch] text-[12.5px] text-ink-3">
              {t('console.insights.digest.logOnly')}
            </p>
          )}
        </div>
        <p className="m-0 flex flex-col text-[13px] text-ink-3">
          <span>{who}</span>
          <span>{when}</span>
        </p>
        <Button variant="secondary" className="min-h-11" loading={sending} icon={<Send className="size-4" aria-hidden />} onClick={() => void send()}>
          {t('console.insights.digest.send')}
        </Button>
      </div>
    );
  }

  return (
    <Card as="section" aria-label={t('console.insights.digest.title')} className="flex items-start gap-3 px-4 py-3">
      <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text" aria-hidden>
        <Mail className="size-[18px]" />
      </span>
      <div className="min-w-0 flex-1">{body}</div>
    </Card>
  );
}
