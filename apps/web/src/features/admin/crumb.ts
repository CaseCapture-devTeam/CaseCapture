import { useEffect } from 'react';
import { create } from 'zustand';

/** The name of the thing a detail page is showing (e.g. the dentist), used by the top bar's breadcrumb. */
export const useCrumb = create<{ label: string | null }>(() => ({ label: null }));

export function useSetCrumb(label: string | null | undefined): void {
  useEffect(() => {
    useCrumb.setState({ label: label ?? null });
    return () => useCrumb.setState({ label: null });
  }, [label]);
}
