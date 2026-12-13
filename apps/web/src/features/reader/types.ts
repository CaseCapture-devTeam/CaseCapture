/** Shared shapes of the on-device document reader. Nothing here touches the network: pictures and text stay on the device. */
import type { RasterSource } from './raster';

/** One word the reader found, with its box in the page's own pixel space (origin top-left, y down). */
export interface Word {
  text: string;
  /** 0-100 (words that come from a PDF text layer are 100). */
  conf: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface DocPage {
  /** Size of the page's pixel space (the source picture, or the PDF page at the reader's working resolution). */
  width: number;
  height: number;
  words: Word[];
  /** 'pdf-text': a real text layer (exact, no reading mistakes). 'ocr': words come from the text reader, or are not read yet. */
  source: 'pdf-text' | 'ocr';
  /** The pixels behind the page, when there are some to read (pictures, scanned PDF pages). Free it with `raster.close()`. */
  raster?: RasterSource;
}

/** Patient tags found in a DICOM file's header (no image data is read). Dates are ISO (YYYY-MM-DD). */
export interface DicomPatientTags {
  /** Display order: "John M Doe". */
  name?: string;
  /** Exactly as stored ("DOE^JOHN^M"). */
  nameRaw?: string;
  id?: string;
  birthDate?: string;
  /** 'M' | 'F' | 'O' as stored. */
  sex?: string;
  /** As stored ("035Y"). */
  age?: string;
  /** Whole years worked out from `age` (months and days count as 0 years). */
  ageYears?: number;
  studyDate?: string;
  charset?: string;
}

export interface ReadDoc {
  kind: 'image' | 'pdf' | 'dicom' | 'text';
  pages: DocPage[];
  tags?: DicomPatientTags;
}
