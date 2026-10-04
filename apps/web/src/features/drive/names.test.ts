import { describe, expect, it } from 'vitest';
import { caseFolderBase, exportFileName, extensionOf, looksMachineNamed, meaningfulOwnName, nameTag, photoFileNames, specialtyTag, suffixed, tidyName } from './names';

describe('names in Drive', () => {
  it('the patient\'s folder is the tidied name (no file number), "Unnamed case <6>" without one, capped at 80', () => {
    expect(caseFolderBase({ id: 'abcdefghijkl', patient: { name: 'Ahmed  Mohamed / Ali' } })).toBe('Ahmed Mohamed Ali');
    expect(caseFolderBase({ id: 'abcdefghijkl', patient: { name: '   ' } })).toBe('Unnamed case abcdef');
    expect(caseFolderBase({ id: 'abcdefghijkl', patient: { name: null } })).toBe('Unnamed case abcdef');
    expect(caseFolderBase({ id: 'x', patient: { name: 'علي حسن محمود' } })).toBe('علي حسن محمود');
    expect(caseFolderBase({ id: 'x', patient: { name: 'y'.repeat(200) } })).toHaveLength(80);
    expect(tidyName('a:b*c?"d"<e>|f\\g\nh', 50)).toBe('a b c d e f g h');
  });

  it('exported files are "<Patient name>.<ext>" and a suffix is " (2)", " (3)"', () => {
    expect(exportFileName('Ahmed Ali', 'pptx')).toBe('Ahmed Ali.pptx');
    expect(exportFileName('Ahmed Ali', '.pdf')).toBe('Ahmed Ali.pdf');
    expect(extensionOf('Ali_CaseCapture.PPTX', 'x')).toBe('pptx');
    expect(extensionOf('noext', 'html')).toBe('html');
    expect(extensionOf('weird.name with space', 'pdf')).toBe('pdf');
    expect([1, 2, 3].map((n) => suffixed('Ali', n))).toEqual(['Ali', 'Ali (2)', 'Ali (3)']);
  });

  it('a name tag is short, stable, ignores outer spaces but NOT letter case (ali -> Ali is a rename), and fits an appProperty', () => {
    expect(nameTag(' Ali ')).toBe(nameTag('Ali'));
    expect(nameTag('ali')).not.toBe(nameTag('Ali'));
    expect(nameTag('Ali')).not.toBe(nameTag('Ali H'));
    expect(nameTag('علي حسن')).toMatch(/^[0-9a-f]{8}$/);
    expect(specialtyTag('ortho')).toBe('ortho');
    const long = specialtyTag('x'.repeat(200));
    expect(long.length).toBeLessThan(20);
    expect(long).toBe(specialtyTag('x'.repeat(200)));
    expect(long).not.toBe(specialtyTag('x'.repeat(201)));
  });

  it('a machine-named file is "<photo id>" or "<photo id>.<ext>"', () => {
    expect(looksMachineNamed('p1.jpg', 'p1')).toBe(true);
    expect(looksMachineNamed('p1', 'p1')).toBe(true);
    expect(looksMachineNamed('01 Smile.jpg', 'p1')).toBe(false);
    expect(looksMachineNamed('p10.jpg', 'p1')).toBe(false);
  });
});

describe('picture names', () => {
  it('a camera name is not worth keeping; a name that says something is', () => {
    for (const n of ['IMG_1234.JPG', 'DSC00042.jpg', 'PXL_20260101_123.jpg', 'Screenshot 2026-01-01.png', '20260101_123456.jpg', '1234.jpg', 'a1b2c3d4e5f6a7b8.jpg', 'photo (3).jpg', 'ab.jpg']) expect(meaningfulOwnName(n), n).toBeNull();
    expect(meaningfulOwnName('Smile before treatment.jpg')).toBe('Smile before treatment');
    expect(meaningfulOwnName('ابتسامة قبل العلاج.png')).toBe('ابتسامة قبل العلاج');
  });

  const cats = new Map([
    ['extraoral', 'Extraoral (face)'],
    ['opg', 'Panoramic (OPG)'],
    ['intraoral', 'Intraoral'],
  ]);
  const p = (id: string, order: number, category: string, name = 'IMG_0001.jpg', more: object = {}) => ({ id, name, category, order, createdAt: order, ...more });

  it('"<2-digit position> <category label>" in the order of the case; a repeated label gets " 2", " 3"', () => {
    const names = photoFileNames([p('c', 2, 'opg'), p('a', 0, 'extraoral'), p('b', 1, 'extraoral'), p('d', 3, 'extraoral')], cats);
    expect(names.get('a')).toBe('01 Extraoral (face)');
    expect(names.get('b')).toBe('02 Extraoral (face) 2');
    expect(names.get('c')).toBe('03 Panoramic (OPG)');
    expect(names.get('d')).toBe('04 Extraoral (face) 3');
  });

  it('a meaningful own name wins over the category; a before/after picture says so; an unknown category is still named', () => {
    const names = photoFileNames([p('a', 0, 'extraoral', 'Frontal smile.jpg'), p('b', 1, 'extraoral', 'IMG_2.jpg', { composite: { leftId: 'a', rightId: 'c' } }), p('c', 2, 'weird_cat'), p('d', 3, '')], cats);
    expect(names.get('a')).toBe('01 Frontal smile');
    expect(names.get('b')).toBe('02 Before and after');
    expect(names.get('c')).toBe('03 Weird cat');
    expect(names.get('d')).toBe('04 Photo');
  });

  it('is stable: the same photos in any array order give the same names; ties break by creation time then id', () => {
    const list = [p('z', 1, 'opg'), p('y', 1, 'opg'), p('x', 0, 'opg')];
    const a = photoFileNames(list, cats);
    const b = photoFileNames([...list].reverse(), cats);
    expect(Object.fromEntries(a)).toEqual(Object.fromEntries(b));
    expect(b.get('x')).toBe('01 Panoramic (OPG)');
    expect(new Set([...b.values()]).size).toBe(3);
  });

  it('works with category labels given as a plain record, and with 100+ pictures (three digits are not truncated)', () => {
    const many = Array.from({ length: 105 }, (_, i) => p(`p${i}`, i, 'opg'));
    const names = photoFileNames(many, { opg: 'Pano' });
    expect(names.get('p0')).toBe('01 Pano');
    expect(names.get('p104')).toBe('105 Pano 105');
  });
});
