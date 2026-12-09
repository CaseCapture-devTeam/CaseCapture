import { create } from 'zustand';

/**
 * How far the pictures of a share or an update have gone, for the sharing dialog ("Uploading photos 2 of 5"). Only counts: nothing readable about a case, and
 * nothing the engine reads back. Keyed by the LOCAL case id.
 */
export interface UploadProgress {
  done: number;
  total: number;
}

export const useUploadProgress = create<{ cases: Record<string, UploadProgress> }>(() => ({ cases: {} }));

export function reportUpload(caseId: string, progress: UploadProgress | null): void {
  useUploadProgress.setState((s) => {
    const cases = { ...s.cases };
    if (progress && progress.total > 0) cases[caseId] = progress;
    else delete cases[caseId];
    return { cases };
  });
}
