import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Sparkles } from 'lucide-react';
import { create } from 'zustand';
import { Button } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { useEditor } from '@/app/stores';
import { createCase } from '@/features/cases/newCase';
import type { StepId } from '@/features/cases/editor/steps';
import { bannerLineKey } from './bannerRules';

/** Whether the export step has files on screen (the banner's line changes then). The export step writes it; nothing else does. */
export const useSampleExportShown = create<{ shown: boolean; set: (v: boolean) => void }>((set) => ({ shown: false, set: (shown) => set({ shown }) }));

/**
 * The slim band under the editor's top bar of a sample case, on every step: what this case is, one line that follows the step, and "Make my own" (a new case in the same
 * specialty). It sits in the page flow (never over the content) and has the same height whatever the line says.
 */
export function SampleBanner({ step, specialty }: { step: StepId; specialty: string }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const exportShown = useSampleExportShown((s) => s.shown);
  const [busy, setBusy] = useState(false);
  const line = t(`sample.banner.${bannerLineKey(step, exportShown)}`);

  const makeMine = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await useEditor.getState().flush();
      const id = await createCase(specialty);
      if (id) nav(`/cases/${id}/photos`);
    } catch (e) {
      console.error(e);
      toast(t('sample.card.failed'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="sample-banner" className="flex h-[4.5rem] items-center gap-2.5 border-t border-line/60 bg-accent-soft px-3 py-2 sm:h-14 sm:px-4">
      <Sparkles className="size-5 shrink-0 text-accent-text" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-bold leading-tight text-accent-text">{t('sample.banner.title')}</p>
        <p className="mt-0.5 line-clamp-2 text-[12.5px] leading-snug text-ink-2 sm:line-clamp-1">{line}</p>
      </div>
      <Button size="sm" variant="secondary" className="shrink-0" loading={busy} onClick={() => void makeMine()}>
        {t('sample.banner.makeMine')}
      </Button>
    </div>
  );
}
