import { useEffect, useRef, useState } from 'react';
import { kvGet, kvSet } from '@/storage/db';

const key = (caseId: string) => `sample.cue.${caseId}`;

/**
 * The gentle cue on a sample's Export button, on the sample's FIRST open only (a thin slow halo, see `.cta-glow` and `.cue-gentle` in the styles; it never moves the layout).
 * Remembered on this device per case: once the editor has been left, or Export tapped, the cue never shows again for that case. Nothing is sent anywhere.
 */
export function useSampleExportCue(caseId: string, isSampleCase: boolean): { cue: boolean; seen: () => void } {
  const [cue, setCue] = useState(false);
  const shown = useRef(false);
  useEffect(() => {
    if (!isSampleCase) return;
    let live = true;
    shown.current = false;
    void kvGet<boolean>(key(caseId), false).then(
      (done) => {
        if (!live || done) return;
        shown.current = true;
        setCue(true);
      },
      () => undefined,
    );
    return () => {
      live = false;
      if (shown.current) void kvSet(key(caseId), true).catch(() => undefined);
    };
  }, [caseId, isSampleCase]);
  return {
    cue,
    seen: () => {
      setCue(false);
      if (shown.current) {
        shown.current = false;
        void kvSet(key(caseId), true).catch(() => undefined);
      }
    },
  };
}
