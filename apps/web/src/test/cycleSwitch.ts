import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import { useAppConfig } from '@/features/appconfig/store';

/** The owner's switch "Connected case flow" for a test: on (the default) or off (the earlier ten steps). `null` forgets the setting. */
export function setCycle(on: boolean | null): void {
  useAppConfig.setState({ config: on === null ? null : ({ globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, cycle: on } } as never) });
}
