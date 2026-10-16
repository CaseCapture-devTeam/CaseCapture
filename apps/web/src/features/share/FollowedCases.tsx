import { useCallback, useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BellRing, ExternalLink, Link2Off, LoaderCircle, RotateCw } from 'lucide-react';
import type { ShareFollowDto } from '@casecapture/shared';
import { publicOrigin } from '@/app/publicAddress';
import { useSession } from '@/features/auth/session';
import { formatDate } from '@/features/billing/logic';
import { Badge, Button, Card } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { listFollowedShares } from './api';
import { forgetFollow, loadFollows, markSeen, mergeFollows, unfollowCase, type FollowRow } from './follow';
import { shareUrl } from './store';

/**
 * "Followed cases": the shared cases this dentist follows from colleagues, on the Cases page. Each shows the title the dentist's own device kept from the decrypted page (nothing about the case
 * is ever asked from the server), when it was last updated, and Open / Unfollow. A case whose link ended says so and offers Remove. The section is not there at all until the dentist follows a case.
 */
export function FollowedCases() {
  const { t, i18n } = useTranslation();
  const online = useSession((s) => s.online);
  const headingId = useId();
  const [rows, setRows] = useState<FollowRow[] | null>(null);
  const [checking, setChecking] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setChecking(true);
    void (async () => {
      const local = await loadFollows();
      if (!live) return;
      // What this device knows shows at once; the server's word (alive? updated?) joins it a moment later.
      setRows(mergeFollows(local, null));
      let server: ShareFollowDto[] | null = null;
      if (online) {
        try {
          server = await listFollowedShares();
        } catch {
          server = null;
        }
      }
      if (!live) return;
      setFailed(online && server === null);
      if (server) {
        // The first look at a followed case only notes which copy it is, so a case followed after earlier updates is not shown as "Updated".
        for (const l of local) {
          const s = server.find((x) => x.shareId === l.shareId);
          if (s && l.seenRev < 0) {
            await markSeen(l.shareId, s.rev);
            l.seenRev = s.rev;
          }
        }
      }
      if (!live) return;
      setRows(mergeFollows(local, server));
      setChecking(false);
    })();
    return () => {
      live = false;
    };
  }, [online, attempt]);

  const open = useCallback((row: FollowRow) => {
    if (!row.local) return;
    window.open(shareUrl(publicOrigin(), row.shareId, row.local.key), '_blank', 'noopener');
    if (row.server) void markSeen(row.shareId, row.server.rev);
    setRows((all) => all && all.map((r) => (r.shareId === row.shareId ? { ...r, updated: false } : r)));
  }, []);

  const stop = useCallback(
    async (row: FollowRow) => {
      setBusy(row.shareId);
      try {
        await unfollowCase(row.shareId);
        setRows((all) => all && all.filter((r) => r.shareId !== row.shareId));
        toast(t('share.followed.unfollowed'), { tone: 'ok' });
      } catch {
        // A case that is gone is only forgotten here; for a live one the dentist would otherwise keep being told, so the server must hear it.
        if (row.state === 'gone') {
          await forgetFollow(row.shareId);
          setRows((all) => all && all.filter((r) => r.shareId !== row.shareId));
        } else toast(t('share.followed.failed'), { tone: 'error' });
      } finally {
        setBusy(null);
      }
    },
    [t],
  );

  if (!rows || rows.length === 0) return null;
  const lang = i18n.language;

  return (
    <section aria-labelledby={headingId} className="mt-10" data-testid="followed-cases">
      <h2 id={headingId} className="text-[17px] font-bold text-ink">
        {t('share.followed.title')}
      </h2>
      <p className="mt-0.5 text-[13.5px] text-ink-3">{t('share.followed.subtitle')}</p>
      {checking && (
        <p role="status" className="mt-2 flex items-center gap-2 text-[13px] text-ink-3">
          <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
          {t('share.followed.checking')}
        </p>
      )}
      {failed && !checking && (
        <div role="status" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-warn" data-testid="followed-error">
          {t('share.followed.error')}
          <Button size="sm" variant="ghost" icon={<RotateCw className="size-3.5" aria-hidden />} onClick={() => setAttempt((n) => n + 1)}>
            {t('share.followed.retry')}
          </Button>
        </div>
      )}
      <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map((r) => {
          const gone = r.state === 'gone';
          const title = r.local?.title || t('share.followed.fallbackTitle');
          const when = r.server?.updatedAt ? t('share.followed.updatedOn', { date: formatDate(r.server.updatedAt, lang, false) }) : r.local ? t('share.followed.followedOn', { date: formatDate(r.local.followedAt, lang, false) }) : '';
          return (
            <li key={r.shareId}>
              <Card as="article" className="flex h-full flex-col gap-3 p-4" data-follow-id={r.shareId} data-follow-state={r.state}>
                <div className="flex items-start gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-2 text-ink-2">{gone ? <Link2Off className="size-5" aria-hidden /> : <BellRing className="size-5" aria-hidden />}</span>
                  <div className="min-w-0 flex-1">
                    <h3 className="break-words text-[15px] font-bold leading-snug text-ink" dir="auto">
                      {title}
                    </h3>
                    {r.local?.doctor && <p className="mt-0.5 truncate text-[13px] text-ink-3">{t('share.followed.by', { doctor: r.local.doctor })}</p>}
                    <p className={gone ? 'mt-1 text-[13px] font-medium text-warn' : 'mt-1 text-[13px] text-ink-3'} data-follow-status>
                      {gone ? t('share.followed.gone') : when}
                    </p>
                  </div>
                  {r.updated && (
                    <span className="shrink-0" data-follow-updated>
                      <Badge tone="accent">{t('share.followed.updated')}</Badge>
                    </span>
                  )}
                </div>
                {!gone && !r.local && <p className="text-[13px] leading-snug text-ink-3">{t('share.followed.otherDevice')}</p>}
                <div className="mt-auto flex flex-wrap gap-2">
                  {!gone && r.local && (
                    <Button variant="primary" icon={<ExternalLink className="size-4" aria-hidden />} onClick={() => open(r)}>
                      {t('share.followed.open')}
                    </Button>
                  )}
                  <Button variant={gone ? 'secondary' : 'ghost'} loading={busy === r.shareId} onClick={() => void stop(r)}>
                    {gone ? t('share.followed.remove') : t('share.followed.unfollow')}
                  </Button>
                </div>
              </Card>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
