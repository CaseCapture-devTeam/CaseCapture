import { useTranslation } from 'react-i18next';
import { Lock, Trash2 } from 'lucide-react';
import type { ShareDto } from '@casecapture/shared';
import { Button } from '@/ui/primitives';
import { OpenWithPassword } from '@/features/team/OpenWithPassword';
import { useShareStatus } from './ShareLinkCard';

/**
 * A live link of this case that this device cannot show: it was made on another device and its key could not be opened here. The row says so and offers only "Remove".
 * When the link has a locked key on the server (`dto.keyBox`), the dentist can type the account password right here: that unlocks this device, and the SAME link then shows in full.
 * A link without a locked key (made before links had one) can only be shown by the device that made it.
 */
export function ShareLockedCard({ dto, onRemove, removing, onUnlocked }: { dto: ShareDto; onRemove: () => void; removing?: boolean; onUnlocked: () => void }) {
  const { t } = useTranslation();
  const status = useShareStatus();
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-line p-3" data-testid="share-locked-card" data-share-id={dto.id}>
      <div className="text-[13px] font-semibold text-ink-2">{t('share.existingTitle')}</div>
      <p className="flex items-start gap-2 text-[13.5px] leading-snug text-ink">
        <Lock className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
        <span>{dto.keyBox ? t('share.lockedHere') : t('share.otherDevice')}</span>
      </p>
      <p className="text-[12.5px] leading-snug text-ink-3">{status(null, dto)}</p>
      {dto.keyBox && <OpenWithPassword leadName="" acceptedText={t('share.unlocked')} onOpened={onUnlocked} />}
      <div>
        <Button variant="ghost" className="text-danger hover:text-danger" icon={<Trash2 className="size-4" aria-hidden />} loading={removing} onClick={onRemove}>
          {t('share.link.remove')}
        </Button>
      </div>
    </div>
  );
}
