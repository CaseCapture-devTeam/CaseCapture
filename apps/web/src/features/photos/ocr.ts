import type { Patient } from '@/domain/types';

/** Parse the patient header printed on an X-ray (name, DOB, age, gender). Ported from v1. */
export function parsePatient(t: string): Partial<Patient> {
  const out: Partial<Patient> = {};
  const T = (t || '').replace(/\r/g, ' ');
  let m: RegExpMatchArray | null;
  const titleCase = (s: string) => s.toLowerCase().replace(/\b([a-z])/g, (_, c: string) => c.toUpperCase());
  if ((m = T.match(/name\s*[:.-]?\s*([A-Za-z][A-Za-z .'-]{2,60}?)(?=\s*(?:gender|sex|date|dob|age|chart|id|\n|$))/i)))
    out.name = titleCase(m[1].trim().replace(/\s+/g, ' '));
  if (
    (m = T.match(/date\s*of\s*birth\s*[:.-]?\s*(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4})/i)) ||
    (m = T.match(/\bd\.?o\.?b\.?\s*[:.-]?\s*(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4})/i))
  ) {
    const parts = m[1].split(/[-/.]/);
    let dd: string, mm: string, yy: string;
    if (parts[0].length === 4) [yy, mm, dd] = parts;
    else [dd, mm, yy] = parts;
    out.dob = `${dd.padStart(2, '0')}-${mm.padStart(2, '0')}-${yy}`;
  }
  if ((m = T.match(/\bage\s*[:.-]?\s*(\d{1,3})\s*(y|yr|yrs|years|m|mo)?/i)))
    out.age = m[1] + (m[2] ? (/^m/i.test(m[2]) ? ' M' : ' Y') : ' Y');
  if ((m = T.match(/\b(?:gender|sex)\s*[:.-]?\s*(male|female|m|f)\b/i))) out.gender = m[1][0].toLowerCase() === 'm' ? 'Male' : 'Female';
  return out;
}

async function cropTop(blob: Blob, frac: number): Promise<Blob> {
  const bmp = await createImageBitmap(blob);
  const w = bmp.width;
  const h = Math.max(1, Math.round(bmp.height * frac));
  const scale = Math.min(2, Math.max(1, 1500 / w));
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0, w, h, 0, 0, c.width, c.height);
  bmp.close();
  return new Promise((res) => c.toBlob((b) => res(b ?? blob), 'image/png'));
}

/**
 * Read the patient header from radiographs. Tesseract (and its language data) is loaded on demand the
 * first time this runs, then cached by the service worker.
 */
export async function readPatientFromImages(
  images: Blob[],
  onStatus: (msg: string) => void,
): Promise<Partial<Patient> | null> {
  const { createWorker } = await import('tesseract.js');
  onStatus('loading');
  const worker = await createWorker('eng');
  try {
    for (let k = 0; k < images.length; k++) {
      onStatus(`reading:${k + 1}/${images.length}`);
      for (const frac of [0.28, 1]) {
        const crop = await cropTop(images[k], frac);
        const { data } = await worker.recognize(crop);
        const p = parsePatient(data.text || '');
        if (p.name || p.dob || p.age) return p;
      }
    }
    return null;
  } finally {
    await worker.terminate();
  }
}
