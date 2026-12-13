import { useMemo } from 'react';
import { useSession } from '@/features/auth/session';
import { useAppConfig, useGlobalFeatures } from '@/features/appconfig/store';
import { combineFeatures } from '@/features/appconfig/features';
import type { StoryFlags } from './logic';

/**
 * The owner's switches that change the story for THIS dentist (today: Team cases adds the team-only scenes 22 and 26). On only when both the licence card and the public
 * config say so (see `combineFeatures`), so a signed-out visitor on the sign-in pages never gets it.
 */
export function useStoryFlags(): StoryFlags {
  const { teams } = useGlobalFeatures();
  return useMemo(() => ({ teams }), [teams]);
}

/** The same switches read once, outside React (for the note of the seen version). */
export function currentStoryFlags(): StoryFlags {
  const { teams } = combineFeatures(useSession.getState().licence?.globalFeatures, useAppConfig.getState().config?.globalFeatures);
  return { teams };
}
