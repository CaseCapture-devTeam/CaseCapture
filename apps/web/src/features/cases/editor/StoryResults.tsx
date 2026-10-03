import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, FolderDown, ShieldAlert, Share2 } from 'lucide-react';
import { downloadBlob, saveAllToFolder, shareOrDownloadMany } from '@/features/export/generate';
import type { StoryFile } from '@/features/export/stories/makeStories';
import { Button, Card, SectionTitle } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';

/**
 * The finished story pictures (9:16, 1080 x 1920) with share / download buttons. Before anything leaves the app, pictures that show the
 * patient's photos need a reminder about consent: the dentist confirms once per action.
 */
export function StoryResults({ stories, onShared }: { stories: StoryFile[]; onShared: () => void }) {
  const { t } = useTranslation();
  const [pending, setPending] = useState<null | (() => Promise<void> | void)>(null);
  const urls = useMemo(() => stories.map((s) => URL.createObjectURL(s.data)), [stories]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.canShare === 'function';
  const hasDirPicker = typeof window !== 'undefined' && 'showDirectoryPicker' in window;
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

  const share = async () => {
    onShared();
    await shareOrDownloadMany(stories);
  };
  const downloadAll = () => {
    onShared();
    stories.forEach((s, i) => setTimeout(() => downloadBlob(s.data, s.name), i * 350));
  };
  const saveFolder = async () => {
    try {
      if (await saveAllToFolder(stories)) onShared();
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') toast(String((e as Error)?.message ?? e), { tone: 'error' });
    }
  };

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
        {canShare && (
          <Button variant="primary" icon={<Share2 className="size-4" />} onClick={() => guard(share)}>
            {t('exportStyle.storiesShare')}
          </Button>
        )}
        <Button variant="secondary" icon={<Download className="size-4" />} onClick={() => guard(downloadAll)}>
          {t('exportStyle.storiesDownload')}
        </Button>
        {hasDirPicker && (
          <Button variant="secondary" icon={<FolderDown className="size-4" />} onClick={() => guard(saveFolder)}>
            {t('exportStyle.storiesFolder')}
          </Button>
        )}
      </div>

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
