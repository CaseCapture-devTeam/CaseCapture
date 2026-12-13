import { describe, expect, it, vi } from 'vitest';
import { closeDocument, openDocument, pageFromPlainText, sniff } from './open';
import type { RasterSource } from './raster';
import type { DocPage } from './types';

const enc = new TextEncoder();
const blobOf = (bytes: Uint8Array | string, type = '') => new Blob([(typeof bytes === 'string' ? enc.encode(bytes) : bytes) as BlobPart], { type });

/** A DICOM file with an explicit-VR patient name. */
function dicom(): Uint8Array {
  const out: number[] = new Array(128).fill(0);
  out.push(...enc.encode('DICM'));
  const ui = '1.2.840.10008.1.2.1\0';
  out.push(0x02, 0x00, 0x10, 0x00, ...enc.encode('UI'), ui.length, 0, ...enc.encode(ui));
  const pn = 'DOE^JANE';
  out.push(0x10, 0x00, 0x10, 0x00, ...enc.encode('PN'), pn.length, 0, ...enc.encode(pn));
  return Uint8Array.from(out);
}

const fakeRaster = (): RasterSource => ({ width: 640, height: 480, render: vi.fn(), strip: vi.fn(), close: vi.fn() }) as unknown as RasterSource;

describe('sniff', () => {
  it('decides from the first bytes, not the name', () => {
    expect(sniff(enc.encode('%PDF-1.4\n'), 'x.png', 'image/png')).toBe('pdf');
    expect(sniff(enc.encode('junk\n\n%PDF-1.7'), 'scan.jpg')).toBe('pdf');
    expect(sniff(dicom(), 'IMG0001')).toBe('dicom');
    expect(sniff(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]), 'a.txt', 'image/png')).toBe('image');
    expect(sniff(enc.encode('SNA 82'), 'values.txt')).toBe('text');
    expect(sniff(enc.encode('SNA 82'), 'blob', 'text/plain')).toBe('text');
    expect(sniff(Uint8Array.from([0xff, 0xd8, 0xff]), 'photo')).toBe('image');
    expect(sniff(new Uint8Array(0))).toBe('image');
  });
});

describe('openDocument', () => {
  it('opens a picture as one page without words, holding a raster', async () => {
    const raster = fakeRaster();
    const createRaster = vi.fn(async () => raster);
    const doc = await openDocument(blobOf(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]), 'image/png'), 'a.png', { createRaster });
    expect(doc.kind).toBe('image');
    expect(doc.pages).toHaveLength(1);
    expect(doc.pages[0]).toMatchObject({ width: 640, height: 480, words: [], source: 'ocr' });
    expect(doc.pages[0].raster).toBe(raster);
    closeDocument(doc);
    expect(raster.close).toHaveBeenCalled();
  });

  it('opens a PDF through the PDF reader (and only then)', async () => {
    const page: DocPage = { width: 2400, height: 3400, words: [], source: 'pdf-text' };
    const readPdf = vi.fn(async () => [page]);
    const createRaster = vi.fn();
    const doc = await openDocument(blobOf('%PDF-1.7\n1 0 obj'), 'report.pdf', { readPdf, createRaster });
    expect(doc.kind).toBe('pdf');
    expect(doc.pages).toEqual([page]);
    expect(readPdf).toHaveBeenCalledTimes(1);
    expect(createRaster).not.toHaveBeenCalled();
  });

  it('opens a DICOM file as its patient tags and no pages', async () => {
    const createRaster = vi.fn();
    const doc = await openDocument(blobOf(dicom()), 'IM001', { createRaster });
    expect(doc.kind).toBe('dicom');
    expect(doc.pages).toEqual([]);
    expect(doc.tags).toMatchObject({ name: 'JANE DOE', nameRaw: 'DOE^JANE' });
    expect(createRaster).not.toHaveBeenCalled();
  });

  it('opens a DICOM file without patient tags as a DICOM with no tags', async () => {
    const bare = new Uint8Array(200);
    bare.set(enc.encode('DICM'), 128);
    const doc = await openDocument(blobOf(bare), 'x');
    expect(doc.kind).toBe('dicom');
    expect(doc.tags).toBeUndefined();
  });

  it('opens plain text as one page of words with positions', async () => {
    const doc = await openDocument(blobOf('SNA   82.0\nSNB 79.5', 'text/plain'), 'values.txt');
    expect(doc.kind).toBe('text');
    const page = doc.pages[0];
    expect(page.source).toBe('pdf-text');
    expect(page.words.map((w) => w.text)).toEqual(['SNA', '82.0', 'SNB', '79.5']);
    expect(page.words[1].x0).toBeGreaterThan(page.words[0].x1);
    expect(page.words[2].y0).toBeGreaterThan(page.words[0].y1);
  });

  it('uses the file name when no name is given', async () => {
    const f = new File(['SNA 82'], 'values.txt');
    expect((await openDocument(f)).kind).toBe('text');
  });
});

describe('pageFromPlainText', () => {
  it('strips a byte-order mark and handles all line endings and empty text', () => {
    expect(pageFromPlainText('﻿a b\r\nc\rd').words.map((w) => w.text)).toEqual(['a', 'b', 'c', 'd']);
    expect(pageFromPlainText('').words).toEqual([]);
  });
});
