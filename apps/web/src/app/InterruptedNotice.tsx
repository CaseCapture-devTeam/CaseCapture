import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { toast } from '@/ui/overlays';
import { takeInterruptedJobs } from './interruptedJobs';

/** How long the notice stays (it carries a button, so longer than an ordinary toast). */
export const INTERRUPTED_NOTICE_MS = 20 * 1000;

/**
 * Mounted once inside the signed-in app (it draws nothing itself). When the app updated itself while a video or an export was being made, the reload cut the
 * job off; the updater wrote that down just before (app/interruptedJobs.ts). Here, on the page that comes back, the dentist is told in plain words, with a
 * button that takes them to the page where it was started so they can make it again. Read once: the note is used up by the first read.
 */
export function InterruptedNotice() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  useEffect(() => {
    const note = takeInterruptedJobs();
    if (!note) return;
    const named = note.kinds.includes('video') ? 'video' : note.kinds.includes('export') ? 'export' : 'other';
    const message = t(`appUpdate.interrupted${named === 'video' ? 'Video' : named === 'export' ? 'Export' : 'Other'}`);
    toast(message, {
      tone: 'error',
      duration: INTERRUPTED_NOTICE_MS,
      action: named === 'other' ? undefined : { label: t('appUpdate.again'), run: () => navigate(note.path) },
    });
    // Once, at the start: the note is used up by the first read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
