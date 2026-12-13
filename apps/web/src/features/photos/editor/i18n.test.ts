import { describe, expect, it } from 'vitest';
import { ANNOTATION_COLORS, ANNOTATION_TEXT_SIZES, ANNOTATION_WIDTHS } from '@casecapture/shared';
import { photoEditorI18n } from './i18n';
import { ASPECT_PRESETS, CROP_HANDLES } from './recipe';

const get = (o: unknown, path: string) => path.split('.').reduce<unknown>((a, k) => (a as Record<string, unknown> | undefined)?.[k], o);

/** The editor builds some text names from a list (one per handle, colour, tool...): each of those must exist in both languages. */
describe('the photo editor texts that are chosen by name', () => {
  const dynamic = [
    ...CROP_HANDLES.map((h) => `crop.handle.${h}`),
    ...['free', 'original', 'square', 'r43', 'r32', 'r169'].map((a) => `crop.aspect.${a}`),
    ...['select', 'arrow', 'ellipse', 'pen', 'text'].flatMap((t) => [`mark.tool.${t}`, `mark.hint.${t}`]),
    ...['red', 'yellow', 'green', 'blue', 'white', 'black'].map((c) => `mark.colourName.${c}`),
    ...['thin', 'medium', 'thick'].map((w) => `mark.widthName.${w}`),
    ...['small', 'medium', 'large'].map((s) => `mark.sizeName.${s}`),
    ...['arrow', 'ellipse', 'pen', 'text'].map((t) => `mark.name.${t}`),
    ...['crop', 'adjust', 'annotate'].map((t) => `tab.${t}`),
  ];

  it('exist in English and Arabic, and are not empty', () => {
    for (const key of dynamic) {
      for (const lang of ['en', 'ar'] as const) {
        const v = get(photoEditorI18n[lang], key);
        expect(typeof v === 'string' && v.length > 0, `${lang}: ${key}`).toBe(true);
      }
    }
  });

  it('there is one name for each colour, width and text size the editor offers, and for each preset', () => {
    expect(ANNOTATION_COLORS).toHaveLength(6);
    expect(ANNOTATION_WIDTHS).toHaveLength(3);
    expect(ANNOTATION_TEXT_SIZES).toHaveLength(3);
    expect(ASPECT_PRESETS).toHaveLength(6);
  });

  it('every string has the same placeholders in both languages', () => {
    const walk = (a: unknown, b: unknown, path: string) => {
      if (typeof a === 'string') {
        const marks = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
        expect(marks(b as string), path).toEqual(marks(a));
        return;
      }
      for (const k of Object.keys(a as object)) walk((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
    };
    walk(photoEditorI18n.en, photoEditorI18n.ar, 'photoEditor');
  });
});
