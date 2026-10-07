import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditor } from '@/app/stores';
import { Button } from '@/ui/primitives';
import { toothJourney } from '../toothJourney';
import { setToothFinished, viewOf } from './journeyActions';

/**
 * One tooth's "finished / not finished" control, for the chart panel (beside the tooth's state chip). A tooth finishes by itself when every step about it
 * is ticked; this lets the dentist correct that by hand:
 * - not finished: "Mark finished";
 * - finished by its steps: "Not finished yet";
 * - corrected by the dentist: the opposite action, and a quiet "Follow the steps" that takes the correction away ("Set by you").
 * Each tap is one undoable editor update. Renders nothing when no case is open.
 */
export function ToothStateControl({ fdi }: { fdi: string }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c);
  const entry = useMemo(() => (c ? toothJourney(c, viewOf(c)).teeth.find((x) => x.fdi === fdi) : undefined), [c, fdi]);
  if (!c) return null;
  const override = entry?.override;
  const finished = (entry?.state ?? 'none') === 'done';
  return (
    <span className="inline-flex flex-wrap items-center gap-1" data-testid="tooth-state-control" data-fdi={fdi} data-override={override}>
      <Button
        variant="secondary"
        size="sm"
        className="min-h-11"
        onClick={() => setToothFinished(fdi, finished ? 'open' : 'done')}
        data-testid="tooth-state-toggle"
      >
        {t(finished ? 'toothState.notFinished' : 'toothState.markFinished')}
      </Button>
      {override && (
        <Button variant="ghost" size="sm" className="min-h-11" title={t('toothState.setByYou')} onClick={() => setToothFinished(fdi, null)} data-testid="tooth-state-follow">
          {t('toothState.followSteps')}
          <span className="sr-only"> ({t('toothState.setByYou')})</span>
        </Button>
      )}
    </span>
  );
}
