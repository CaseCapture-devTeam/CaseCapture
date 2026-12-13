import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Dialog, toast } from '@/ui/overlays';
import { Button } from '@/ui/primitives';
import { useEditor } from '@/app/stores';
import { createCase } from '@/features/cases/newCase';

/**
 * What a sample case shows where a real case would share something (a link, a patient page, an invitation to a colleague): one plain line that says why, and the way out:
 * "Make my own" starts a case in the same specialty. Nothing is sent, nothing is charged.
 */
export function SampleBlockedDialog({ open, onOpenChange, kind, specialty }: { open: boolean; onOpenChange: (o: boolean) => void; kind: 'share' | 'invite' | 'page'; specialty: string }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const line = kind === 'share' ? t('sample.noShare') : kind === 'invite' ? t('sample.noInvite') : t('sample.noPage');

  const makeMine = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await useEditor.getState().flush();
      const id = await createCase(specialty);
      onOpenChange(false);
      if (id) nav(`/cases/${id}/photos`);
    } catch (e) {
      console.error(e);
      toast(t('sample.card.failed'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('sample.card.chip')}
      size="sm"
      footer={
        <Button variant="primary" loading={busy} onClick={() => void makeMine()}>
          {t('sample.banner.makeMine')}
        </Button>
      }
    >
      <p data-testid={`sample-blocked-${kind}`} className="py-1 text-[14.5px] leading-relaxed text-ink-2">
        {line}
      </p>
    </Dialog>
  );
}
