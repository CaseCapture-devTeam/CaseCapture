import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CloudOff, Layers, TriangleAlert } from 'lucide-react';
import type { CaseRecord } from '@/domain/types';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { Button, cx } from '@/ui/primitives';
import { syncNow, useCaseSync } from './lead/engine';

/**
 * A small bar under the editor's header while the shared copy of this case cannot be kept up: offline, an update that failed, or another device of the
 * dentist holding a newer copy. Draws nothing when everything is fine, the case is not shared, or the owner's team switch is off. Lazy: the editor only
 * loads it for a shared case.
 */
export default function TeamSyncBar({ c }: { c: Pick<CaseRecord, 'id' | 'team'> }) {
  const { t } = useTranslation();
  const on = useGlobalFeatures().teams;
  const sync = useCaseSync(c.id);
  const [busy, setBusy] = useState(false);
  if (!on || !c.team || (sync.state !== 'waiting' && sync.state !== 'error' && sync.state !== 'ahead-elsewhere')) return null;
  const Icon = sync.state === 'waiting' ? CloudOff : sync.state === 'error' ? TriangleAlert : Layers;
  const retry = async () => {
    setBusy(true);
    try {
      await syncNow(c.id);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      role="status"
      aria-live="polite"
      data-team-bar={sync.state}
      className={cx('flex items-center gap-2.5 border-b px-3 py-2 text-[13px] leading-snug sm:px-4', sync.state === 'error' ? 'border-danger/30 bg-danger-soft text-ink' : 'border-line bg-surface-2 text-ink-2')}
    >
      <Icon className={cx('size-4 shrink-0', sync.state === 'error' ? 'text-danger' : 'text-ink-3')} aria-hidden />
      <span className="min-w-0 flex-1">{t(sync.state === 'waiting' ? (sync.why === 'pictures' ? 'team.bar.pictures' : 'team.bar.waiting') : sync.state === 'error' ? 'team.bar.error' : 'team.bar.ahead')}</span>
      {sync.state !== 'ahead-elsewhere' && (
        <Button size="sm" variant="secondary" loading={busy} onClick={() => void retry()}>
          {t('team.bar.retry')}
        </Button>
      )}
    </div>
  );
}
