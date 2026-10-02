import { useEffect, useState } from 'react';
import type { SegmentPreviewInput, SegmentPreviewResponse } from '@casecapture/shared';
import { adminApi } from '../api';

export interface PreviewState {
  data: SegmentPreviewResponse | null;
  loading: boolean;
  error: unknown;
}

/**
 * How many dentists a rule / group / saved segment reaches right now, with the first names. Asks again (after a short pause, so
 * typing does not hammer the server) whenever the input changes; `null` input = nothing to count. A late answer for an older
 * input is ignored. The answer for the previous input stays on screen (dimmed by `loading`) until the new one arrives.
 */
export function usePreview(input: SegmentPreviewInput | null, delay = 450): PreviewState {
  const [state, setState] = useState<PreviewState>({ data: null, loading: input !== null, error: null });
  const key = input ? JSON.stringify(input) : '';
  useEffect(() => {
    if (!input) {
      setState({ data: null, loading: false, error: null });
      return;
    }
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    const timer = window.setTimeout(() => {
      adminApi.messaging.segments
        .preview(input)
        .then((data) => !cancelled && setState({ data, loading: false, error: null }))
        .catch((error) => !cancelled && setState((s) => ({ data: s.data, loading: false, error })));
    }, delay);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, delay]);
  return state;
}
