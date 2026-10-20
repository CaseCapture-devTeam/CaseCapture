import { useTranslation } from 'react-i18next';
import type { PhotoPhase } from '@/domain/types';
import type { AlbumBox, VisitInfo } from '@/features/photos/phase/phases';
import { useEditorWords } from '../useEditorWords';

/** The words of the photo phases, in the language in use: a day, a visit's title, a box's title, a phase. Display only. */
export function usePhaseWords() {
  const { t, i18n } = useTranslation();
  const { say } = useEditorWords();
  /** "12 Mar" (with the year when it is not this year). */
  const day = (ms: number): string => {
    const y = new Date(ms).getFullYear() !== new Date().getFullYear();
    return new Date(ms).toLocaleDateString(i18n.language, { day: 'numeric', month: 'short', ...(y ? { year: 'numeric' } : {}) });
  };
  /** "Visit 2" or "Visit 2 · Bonding". */
  const visitTitle = (v: Pick<VisitInfo, 'n' | 'label'>): string => (v.label ? t('photoPhase.visitNamed', { n: v.n, name: say(v.label) }) : t('photoPhase.visit', { n: v.n }));
  const phaseWord = (p: PhotoPhase): string => t(p === 's' ? 'photoPhase.phaseStart' : p === 'd' ? 'photoPhase.phaseDuring' : 'photoPhase.phaseFinal');
  const boxTitle = (b: Pick<AlbumBox, 'kind' | 'visit'>): string =>
    b.kind === 's' ? t('photoPhase.startRecords') : b.kind === 'f' ? t('photoPhase.finalRecords') : b.kind === 'u' ? t('photoPhase.notPlaced') : visitTitle(b.visit!);
  return { day, visitTitle, phaseWord, boxTitle };
}
