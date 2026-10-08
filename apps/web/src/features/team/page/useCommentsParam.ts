import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { TEAM_STAGE_ID_RE } from '@casecapture/shared';

/**
 * The bell's "a colleague mentioned you" link ends in `?tab=journey&comments=<stageId>`. This hook reads that `comments` value, takes it off the address (replacing
 * the entry, so Back still leaves the page) and hands the stage id to the page ONCE: the page opens that stage's comments in an effect that depends on the id.
 *
 *   const mentioned = useCommentsParam();
 *   useEffect(() => { if (mentioned) setCommentsFor(mentioned); }, [mentioned]);
 *
 * The id is returned for one commit and then goes back to null, so the same link followed a second time (the page is still open) opens the comments again.
 * Anything that is not a structural stage id (`p:1`, `x:abc`) is dropped and ignored.
 */
export function useCommentsParam(): string | null {
  const [params, setParams] = useSearchParams();
  const asked = params.get('comments');
  const [stageId, setStageId] = useState<string | null>(null);

  useEffect(() => {
    if (asked === null) return;
    if (TEAM_STAGE_ID_RE.test(asked)) setStageId(asked);
    const next = new URLSearchParams(params);
    next.delete('comments');
    setParams(next, { replace: true });
    // `params` changes with every address change; only the arrival of a `comments` value matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);

  useEffect(() => {
    if (stageId === null) return;
    const timer = setTimeout(() => setStageId(null), 0);
    return () => clearTimeout(timer);
  }, [stageId]);

  return stageId;
}
