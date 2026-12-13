import { useLiveQuery } from 'dexie-react-hooks';
import { kvGet } from '@/storage/db';
import { SEEN_STORY_VERSION_KEY, SEEN_TEAM_SCENES_KEY, cleanVersion, teamSeenFrom } from './logic';

/** The two device notes of what the dentist has seen of the story (see the header of logic.ts): the story version, and the version of the team-only scenes. */
export interface SeenStory {
  version: number;
  team: number;
}

/**
 * What this dentist has seen of the story, read from the device notes in their own database. `null` while the notes are being read (callers wait instead of
 * flashing). A missing or damaged note counts as the earliest version (1), a missing second note as the first one capped at 5, see `teamSeenFrom`.
 */
export function useSeenStory(): SeenStory | null {
  const seen = useLiveQuery(
    async (): Promise<SeenStory> => {
      try {
        const version = cleanVersion(await kvGet<unknown>(SEEN_STORY_VERSION_KEY, 0));
        return { version, team: teamSeenFrom(version, await kvGet<unknown>(SEEN_TEAM_SCENES_KEY, null)) };
      } catch {
        return { version: 1, team: 1 };
      }
    },
    [],
    undefined,
  );
  return seen ?? null;
}
