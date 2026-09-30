/** Hand a Blob to the browser as a file download. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Give the browser a moment to start the download before the address is freed.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** "casecapture-content-draft-2026-09-30.json" */
export function contentFileName(source: 'draft' | 'published', now = new Date()): string {
  return `casecapture-content-${source}-${now.toISOString().slice(0, 10)}.json`;
}
