import { useEffect, useState } from 'react';

/**
 * False for the first `ms` after the screen appears, then true. A screen that waits for the server's first answer (the pulse's "cases on
 * your other devices", or the preferences) uses it as the longest it will wait, so a slow or missing answer never leaves it blank.
 */
export function useAnswerGrace(ms: number, skip = false): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (skip || over) return;
    const id = window.setTimeout(() => setOver(true), ms);
    return () => window.clearTimeout(id);
  }, [ms, skip, over]);
  return over || skip;
}
