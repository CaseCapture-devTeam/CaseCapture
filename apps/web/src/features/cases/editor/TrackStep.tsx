import { useGlobalFeatures } from '@/features/appconfig/store';
import { ColumnsStep } from './ColumnsStep';
import { CycleBar } from './CycleBar';
import { JourneyStep } from './JourneyStep';

/**
 * The third chapter of the connected flow: following the treatment. It is the treatment journey as it always was (stages, owners, steps ticked off), under the bar
 * of the three chapters; with the owner's journey switch off it is the plain list of phases.
 */
export function TrackStep() {
  const journeyOn = useGlobalFeatures().journey;
  return (
    <div className="flex flex-col gap-6">
      <CycleBar current="track" />
      {journeyOn ? <JourneyStep /> : <ColumnsStep kind="steps" />}
    </div>
  );
}
