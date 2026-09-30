import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * Filter state kept in the address bar (`?status=active&q=mona`), so a filtered table can be bookmarked, shared with a
 * colleague, and linked to from the Overview cards. Every value is a string; a value equal to its default is left out.
 */
export function useUrlState<T extends Record<string, string>>(defaults: T): [T, (patch: Partial<T>) => void, () => void] {
  const [params, setParams] = useSearchParams();
  const defaultsKey = JSON.stringify(defaults);

  const state = useMemo(() => {
    const d = JSON.parse(defaultsKey) as T;
    const out: Record<string, string> = { ...d };
    for (const key of Object.keys(d)) {
      const v = params.get(key);
      if (v !== null) out[key] = v;
    }
    return out as T;
  }, [params, defaultsKey]);

  const patch = useCallback(
    (change: Partial<T>) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          const d = JSON.parse(defaultsKey) as T;
          for (const [k, v] of Object.entries(change)) {
            if (v === undefined || v === '' || v === d[k]) next.delete(k);
            else next.set(k, v as string);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setParams, defaultsKey],
  );

  const clear = useCallback(() => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const k of Object.keys(JSON.parse(defaultsKey))) next.delete(k);
        return next;
      },
      { replace: true },
    );
  }, [setParams, defaultsKey]);

  return [state, patch, clear];
}
