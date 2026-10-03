/**
 * The contract between the ceph report reader (cephRead.ts, pure of any UI) and its review dialog (widgets/cephRead/**).
 * Types only, so the dialog and its tests never load the engine.
 */
import type { Rect } from '@/features/reader/raster';
import type { ReadDoc } from '@/features/reader/types';
import type { CephBox, CephParse } from '../cephParse';

/** What the reader is doing now (the dialog turns it into a plain sentence, `cephReader.step.<step>`). */
export type CephStep = 'loading' | 'survey' | 'table' | 'second' | 'sheet' | 'check';

export interface CephProgress {
  step: CephStep;
  /** 1-based number of the engine pass that is starting, and the most that can run (the budget). */
  pass: number;
  total: number;
}

export interface CephReadOptions {
  /** Aborts the read at the next safe point (the engine call in flight is ended too). Rejects with `CephReadCancelled`. */
  signal?: AbortSignal;
  onProgress?: (p: CephProgress) => void;
  /** Read only this part of the picture (page pixels). Default: the table the survey found, or the whole picture. */
  rect?: Rect | CephBox;
  /** Readings found earlier (another picture): merged with this read, a verified value is never replaced by an unverified one. */
  previous?: CephParse;
}

export interface CephSurvey {
  /** The table's bounding box (page pixels) when one was found, else null. */
  box: CephBox | null;
  /** Tilt of the page in degrees (0 when unknown). */
  skew: number;
}

/**
 * Everything the review dialog needs from the reader. The default implementation lives in cephRead.ts (`defaultCephReader`); tests
 * inject a fake. Nothing here sends anything anywhere.
 */
export interface CephReader {
  /** Open a file or a case picture (picture, PDF, text). Pictures keep their pixels in `pages[i].raster` (free with `close`). */
  open(file: Blob, name?: string): Promise<ReadDoc>;
  /** Cheap first look at a PICTURE page: where the table is (for the crop step). Never throws for "no table": box is null. */
  survey(doc: ReadDoc, options?: Pick<CephReadOptions, 'signal' | 'onProgress'>): Promise<CephSurvey>;
  /** Read all pages of the document. */
  read(doc: ReadDoc, options?: CephReadOptions): Promise<CephParse>;
  /** Free the pixels of an opened document. */
  close(doc: ReadDoc): void;
}
