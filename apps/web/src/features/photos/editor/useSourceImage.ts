import { useEffect, useState } from 'react';
import { decode, dims } from '../process';
import type { Size } from './recipe';

/** The longest side of the picture the live preview is drawn from (small enough to repaint at 60 frames a second on a phone). */
export const PREVIEW_MAX = 1600;

export interface SourceImage {
  status: 'loading' | 'ready' | 'error';
  /** The real size of the picture (all the geometry is worked out against this). */
  size: Size | null;
  /** A smaller copy to paint the live preview from. */
  preview: HTMLCanvasElement | null;
}

/** Reads the picture once and keeps a preview-sized copy; the full-size bitmap is released straight away. */
export function useSourceImage(blob: Blob | null): SourceImage {
  const [state, setState] = useState<SourceImage>({ status: 'loading', size: null, preview: null });
  useEffect(() => {
    if (!blob) return;
    let alive = true;
    setState({ status: 'loading', size: null, preview: null });
    (async () => {
      const src = await decode(blob);
      try {
        const size = dims(src);
        const k = Math.min(1, PREVIEW_MAX / Math.max(size.w, size.h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(size.w * k));
        canvas.height = Math.max(1, Math.round(size.h * k));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('no canvas');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
        if (alive) setState({ status: 'ready', size, preview: canvas });
      } finally {
        if ('close' in src) src.close();
      }
    })().catch(() => {
      if (alive) setState({ status: 'error', size: null, preview: null });
    });
    return () => {
      alive = false;
    };
  }, [blob]);
  return state;
}
