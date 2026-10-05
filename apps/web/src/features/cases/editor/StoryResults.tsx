import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, FolderDown, ShieldAlert, Share2 } from 'lucide-react';
import {
  detectPlatform,
  isDelivered,
  releaseFor,
  resolveStrategy,
  runAction,
  shareFiles,
  urlFor,
  zipFiles,
  type DeliverEnv,
  type DeliverFile,
  type DeliverResult,
} from '@/features/export/deliver';
import { saveAllToFolder } from '@/features/export/generate';
import type { StoryFile } from '@/features/export/stories/makeStories';
import { Button, Card, SectionTitle } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { trackFeature } from '@/features/sync/caseEvents';

/** "Jane_story_cover.png" -> "Jane_stories.zip" */
export function storiesZipName(stories: readonly StoryFile[]): string {
  const base = stories[0]?.name.replace(/_story_[^_.]+\.[a-z]+$/i, '');
  return `${base && base !== stories[0]?.name ? base : 'CaseCapture'}_stories.zip`;
}

/**
 * The finished story pictures (9:16, 1080 x 1920) with share / download buttons. Before anything leaves the app, pictures that show the
 * patient's photos need a reminder about consent: the dentist confirms once per action.
 *  - "Share all": ONE share sheet with every picture, where the device can do that.
 *  - "Download all": ONE zip file (never a burst of downloads, which phones and in-app browsers swallow).
 */
export function StoryResults({ stories, onShared, env }: { stories: StoryFile[]; onShared: () => void; env?: DeliverEnv }) {
  const { t } = useTranslation();
  const platform = useMemo(() => detectPlatform(env), [env]);
  const [pending, setPending] = useState<null | (() => Promise<void> | void)>(null);
  const [urls, setUrls] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<DeliverResult | null>(null);
  useEffect(() => {
    setUrls(stories.map((s) => urlFor(s)));
    return () => releaseFor(stories);
  }, [stories]);
  // The zip is made ahead of the tap: phones only allow "share" / "save" very soon after a tap, and making it takes a moment.
  const [zip, setZip] = useState<DeliverFile | null>(null);
  useEffect(() => {
    let live = true;
    let made: DeliverFile | null = null;
    setZip(null);
    zipFiles(stories, storiesZipName(stories)).then(
      (z) => {
        made = z;
        if (live) setZip(z);
      },
      () => undefined,
    );
    return () => {
      live = false;
      if (made) releaseFor([made]);
    };
  }, [stories]);
  const canShareAll = platform.canShareFiles(stories);
  const withFaces = stories.some((s) => s.hasPhotos);

  /** Run an action that takes the pictures out of the app, after the consent reminder when they show the patient. */
  const guard = (action: () => Promise<void> | void) => {
    if (withFaces) setPending(() => action);
    else void action();
  };
  const confirm = () => {
    const action = pending;
    setPending(null);
    if (action) void action();
  };

  const finish = (r: DeliverResult) => {
    setLine(r);
    if (isDelivered(r)) onShared();
  };
  const run = async (work: () => Promise<DeliverResult>) => {
    setBusy(true);
    setLine(null);
    try {
      finish(await work());
    } catch (e) {
      console.error(e);
      finish({ how: 'failed' });
    } finally {
      setBusy(false);
    }
  };

  const share = () =>
    run(async () => {
      const r = await shareFiles(stories, env);
      if (r.how === 'shared') void trackFeature('export_share_sheet');
      return r;
    });
  const downloadAll = () =>
    run(async () => {
      const file = zip ?? (await zipFiles(stories, storiesZipName(stories)));
      return runAction(resolveStrategy(platform, file).primary, file, env);
    });
  const saveFolder = () =>
    run(async () => {
      try {
        return (await saveAllToFolder(stories)) ? { how: 'saved' } : { how: 'failed' };
      } catch (e) {
        return (e as Error)?.name === 'AbortError' ? { how: 'cancelled' } : { how: 'failed' };
      }
    });

  if (!stories.length) return null;
  return (
    <Card className="p-4 sm:p-5" data-testid="story-results">
      <SectionTitle title={t('exportStyle.storiesTitle')} subtitle={t('exportStyle.storiesCount', { count: stories.length })} />
      <ul className="mb-3 flex gap-2 overflow-x-auto pb-1">
        {stories.map((s, i) => (
          <li key={s.id} className="w-20 shrink-0">
            <img src={urls[i]} alt={t('exportStyle.storyAlt', { n: i + 1 })} width={s.width / 10} height={s.height / 10} className="aspect-[9/16] w-full rounded-md border border-line object-cover" />
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        {canShareAll && (
          <Button variant="primary" icon={<Share2 className="size-4" aria-hidden />} disabled={busy} onClick={() => guard(share)}>
            {t('exportStyle.storiesShare')}
          </Button>
        )}
        <Button variant={canShareAll ? 'secondary' : 'primary'} icon={<Download className="size-4" aria-hidden />} loading={busy} onClick={() => guard(downloadAll)}>
          {t('exportStyle.storiesDownload')}
        </Button>
        {platform.canPickFolder && (
          <Button variant="secondary" icon={<FolderDown className="size-4" aria-hidden />} disabled={busy} onClick={() => guard(saveFolder)}>
            {t('exportStyle.storiesFolder')}
          </Button>
        )}
      </div>
      <p className="mt-2 text-[12.5px] leading-snug text-ink-3">{t('exportDelivery.storiesZipNote')}</p>
      <p className="mt-1.5 min-h-0 text-[12.5px] leading-snug text-ink-2 empty:hidden" role="status" aria-live="polite">
        {line ? (line.hint ? t(line.hint) : t(`exportDelivery.status.${line.how}`)) : ''}
      </p>

      <Dialog
        open={pending !== null}
        onOpenChange={(o) => !o && setPending(null)}
        title={t('exportStyle.consentTitle')}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setPending(null)}>
              {t('exportStyle.consentCancel')}
            </Button>
            <Button variant="primary" autoFocus onClick={confirm}>
              {t('exportStyle.consentContinue')}
            </Button>
          </>
        }
      >
        <p className="flex items-start gap-2 pt-1 text-[14.5px] leading-relaxed text-ink-2">
          <ShieldAlert className="mt-0.5 size-5 shrink-0 text-warn" aria-hidden />
          {t('exportStyle.consentBody')}
        </p>
      </Dialog>
    </Card>
  );
}
