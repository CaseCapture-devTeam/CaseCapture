import { describe, expect, it } from 'vitest';
import { CONTENT_ICONS, EXPORT_CATALOG, defaultContentDoc, validateContent } from '@casecapture/shared';
import { BUILT_IN_ORDER, BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { ARRANGES, BGFX, DESIGNS, FONT_NAMES, ISTYLES, MOTIONS, THEMES, TRANSITIONS } from '@/features/export/styles';
import { DEFAULT_OUTPUT } from '@/features/cases/repo';
import { STYLE_IDS } from '@/features/export/looks/exportStyles';
import { CONTENT_ICON_COMPONENTS } from './icons';
import { specialtyFromContent } from './merge';

/**
 * The shared package carries a copy of the built-in content (so the server can serve it as "version 0"). These tests make
 * the two copies impossible to drift apart: change the app's built-in catalogue and this fails until the shared copy follows.
 */
describe('the built-in content equals the shared defaults', () => {
  const doc = defaultContentDoc();

  it('lists the same specialties in the same order', () => {
    expect(doc.specialties.order).toEqual(BUILT_IN_ORDER);
  });

  it.each(BUILT_IN_ORDER)('specialty %s is identical (names, chips, photo categories, shots, widgets)', (id) => {
    const web = BUILT_IN_SPECIALTIES[id]!;
    const fromDoc = specialtyFromContent(doc.specialties.items[id]!);
    // The icon is an emoji in the built-in copy and a Lucide key in the shared copy; everything else must match.
    const { icon: _a, ...webRest } = web;
    const { icon: _b, ...docRest } = fromDoc;
    const normalise = (s: typeof webRest) => ({ ...s, plan: s.plan.map((r) => ({ ...r, why: r.why ?? [] })) });
    expect(normalise(docRest)).toEqual(normalise(webRest));
    expect(doc.specialties.items[id]).toMatchObject({ enabled: true, builtIn: true });
  });

  it('has the same export designs (ids and names) as the export engine', () => {
    const names = (o: Record<string, { name: string } | string>) =>
      Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? v : v.name]));
    expect(EXPORT_CATALOG.themes).toEqual(names(THEMES));
    expect(EXPORT_CATALOG.designs).toEqual(names(DESIGNS));
    expect(EXPORT_CATALOG.webStyles).toEqual(names(ISTYLES));
    expect(EXPORT_CATALOG.fonts).toEqual(names(FONT_NAMES));
    expect(EXPORT_CATALOG.motions).toEqual(names(MOTIONS));
    expect(EXPORT_CATALOG.arranges).toEqual(names(ARRANGES));
    expect(EXPORT_CATALOG.backgrounds).toEqual(names(BGFX));
    expect(EXPORT_CATALOG.transitions).toEqual(TRANSITIONS);
    // the one-tap styles: the catalogue lists exactly the styles the engine knows
    expect(Object.keys(EXPORT_CATALOG.exportStyles)).toEqual([...STYLE_IDS]);
  });

  it('starts new cases with the same design choices the app has always used', () => {
    const { formats: _f, ...design } = DEFAULT_OUTPUT;
    const d = doc.exportDefaults;
    expect({
      theme: d.theme,
      design: d.design,
      transition: d.transition,
      istyle: d.istyle,
      motion: d.motion,
      ifont: d.ifont,
      arrange: d.arrange,
      bgfx: d.bgfx,
      lang: d.lang,
    }).toEqual(design);
  });

  it('is valid, and every icon key has an icon component', () => {
    expect(validateContent(doc)).toEqual([]);
    expect(Object.keys(CONTENT_ICON_COMPONENTS).sort()).toEqual([...CONTENT_ICONS].sort());
    for (const key of CONTENT_ICONS) expect(CONTENT_ICON_COMPONENTS[key], key).toBeTruthy();
  });
});
