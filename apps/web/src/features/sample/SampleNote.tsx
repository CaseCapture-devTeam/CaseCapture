import { useTranslation } from 'react-i18next';
import { Info } from 'lucide-react';
import { cx } from '@/ui/primitives';

/**
 * One plain line, wherever a sample case cannot do what a real case does: sharing a link, inviting a colleague, making a patient page ("This is a sample. Make your own
 * case to share it."), and the line under the export button that says the sample's files are free and carry the SAMPLE mark.
 */
export function SampleNote({ kind, className }: { kind: 'share' | 'invite' | 'page' | 'export'; className?: string }) {
  const { t } = useTranslation();
  const text = kind === 'share' ? t('sample.noShare') : kind === 'invite' ? t('sample.noInvite') : kind === 'page' ? t('sample.noPage') : t('sample.exportNote');
  return (
    <p data-testid={`sample-note-${kind}`} role="note" className={cx('flex items-start gap-1.5 rounded-lg bg-surface-2 px-3 py-2 text-[12.5px] leading-snug text-ink-2', className)}>
      <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      {text}
    </p>
  );
}
