import { describe, expect, it } from 'vitest';
import {
  CONTENT_ICONS,
  contentAllows,
  defaultContentDoc,
  diffContent,
  enabledSpecialties,
  newSpecialtyContent,
  parseContent,
  parseContentDraft,
  sameContent,
  validateContent,
  type ContentDoc,
} from './content.js';
import { EXPORT_CATALOG } from './exportCatalog.js';

const clone = (): ContentDoc => defaultContentDoc();
const paths = (doc: unknown) => validateContent(doc).map((i) => `${i.path}:${i.code}`);

describe('the built-in content', () => {
  it('is valid, complete and returned as a fresh copy each time', () => {
    const doc = clone();
    expect(validateContent(doc)).toEqual([]);
    expect(doc.version).toBe(0);
    expect(doc.specialties.order).toHaveLength(14);
    expect(Object.keys(doc.specialties.items).sort()).toEqual([...doc.specialties.order].sort());
    doc.specialties.items.ortho!.name.en = 'Changed';
    expect(clone().specialties.items.ortho!.name.en).toBe('Orthodontics');
  });

  it('opens every design to every plan', () => {
    const doc = clone();
    for (const kind of ['themes', 'designs', 'webStyles', 'fonts', 'motions', 'arranges', 'backgrounds', 'exportStyles'] as const) {
      expect(Object.keys(doc.exportAccess[kind]).sort()).toEqual(Object.keys(EXPORT_CATALOG[kind]).sort());
      expect(Object.values(doc.exportAccess[kind]).every((v) => v === 'all')).toBe(true);
    }
  });

  it('opens every export style to every plan, and a document saved before the styles existed still parses (styles open to all)', () => {
    expect(Object.keys(clone().exportAccess.exportStyles).sort()).toEqual(['brand', 'dark', 'journal', 'patient', 'social']);
    const old = JSON.parse(JSON.stringify(clone())) as { exportAccess: Record<string, unknown> };
    delete old.exportAccess.exportStyles;
    const r = parseContent(old);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.doc.exportAccess.exportStyles).toEqual({});
    expect(contentAllows(r.ok ? r.doc : null, 'exportStyles', 'social', 'trial')).toBe(true);
    // an unknown style id is reported
    const bad = clone();
    bad.exportAccess.exportStyles.sparkle = 'all';
    expect(paths(bad)).toEqual(['exportAccess.exportStyles.sparkle:unknown_id']);
  });

  it('uses only allowed icons', () => {
    for (const sp of Object.values(clone().specialties.items)) expect(CONTENT_ICONS).toContain(sp.icon);
  });
});

describe('validateContent', () => {
  it('reports duplicate chips (case-insensitive) with the exact path', () => {
    const doc = clone();
    doc.specialties.items.ortho!.problem[0]!.presets.push('  mouth BREATHER ');
    const i = doc.specialties.items.ortho!.problem[0]!.presets.length - 1;
    expect(paths(doc)).toEqual([`specialties.items.ortho.problem.0.presets.${i}:duplicate`]);
  });

  it('reports duplicates in case types, findings and plan reasons', () => {
    const doc = clone();
    const sp = doc.specialties.items.endo!;
    sp.caseTypes.push('retreatment');
    sp.findings.push(sp.findings[0]!.toUpperCase());
    sp.plan[0]!.why.push(sp.plan[0]!.why[0]!);
    const codes = paths(doc);
    expect(codes).toContain(`specialties.items.endo.caseTypes.${sp.caseTypes.length - 1}:duplicate`);
    expect(codes).toContain(`specialties.items.endo.findings.${sp.findings.length - 1}:duplicate`);
    expect(codes).toContain(`specialties.items.endo.plan.0.why.${sp.plan[0]!.why.length - 1}:duplicate`);
  });

  it('rejects a shot that points at a photo category that does not exist', () => {
    const doc = clone();
    doc.specialties.items.endo!.shots[0]!.cat = 'nope';
    expect(paths(doc)).toEqual(['specialties.items.endo.shots.0.cat:unknown_ref']);
  });

  it('checks the order: unknown ids, missing ids and repeated ids', () => {
    const doc = clone();
    doc.specialties.order.push('ghost');
    expect(paths(doc)).toContain(`specialties.order.${doc.specialties.order.length - 1}:unknown_ref`);

    const missing = clone();
    missing.specialties.order = missing.specialties.order.filter((x) => x !== 'perio');
    expect(paths(missing)).toEqual(['specialties.order:order_mismatch']);

    const twice = clone();
    twice.specialties.order.push('ortho');
    expect(paths(twice)).toEqual([`specialties.order.${twice.specialties.order.length - 1}:duplicate`]);
  });

  it('rejects unknown keys, everywhere', () => {
    const doc = clone() as unknown as Record<string, any>;
    doc.surprise = 1;
    doc.specialties.items.ortho.extra = true;
    doc.exportDefaults.color = 'red';
    expect(paths(doc).sort()).toEqual(
      ['exportDefaults.color:unknown_key', 'specialties.items.ortho.extra:unknown_key', 'surprise:unknown_key'].sort(),
    );
  });

  it('enforces text and list limits', () => {
    const doc = clone();
    const sp = doc.specialties.items.ortho!;
    sp.name.en = 'x'.repeat(121);
    sp.problem[0]!.presets[0] = 'y'.repeat(81);
    sp.findings[0] = '   ';
    sp.caseTypes = [];
    sp.steps = Array.from({ length: 7 }, (_, i) => ({ label: `S${i}`, presets: [] }));
    const got = paths(doc);
    expect(got).toContain('specialties.items.ortho.name.en:too_long');
    expect(got).toContain('specialties.items.ortho.problem.0.presets.0:too_long');
    expect(got).toContain('specialties.items.ortho.findings.0:required');
    expect(got).toContain('specialties.items.ortho.caseTypes:too_few');
    expect(got).toContain('specialties.items.ortho.steps:too_many');
  });

  it('allows an unnamed problem column but not an unnamed step column', () => {
    const doc = clone();
    doc.specialties.items.aligner!.problem.push({ label: '', presets: [] });
    expect(paths(doc)).toEqual([]);
    doc.specialties.items.aligner!.steps[0]!.label = '';
    expect(paths(doc)).toEqual(['specialties.items.aligner.steps.0.label:required']);
  });

  it('rejects bad ids, icons and photo kinds, and the app-reserved category ids', () => {
    const doc = clone();
    const sp = doc.specialties.items.perio!;
    (sp as any).icon = 'rocket';
    sp.photoCats[0]!.kind = 'profile' as never;
    const got = paths(doc);
    expect(got).toContain('specialties.items.perio.icon:invalid_value');
    expect(got).toContain('specialties.items.perio.photoCats.0.kind:invalid_value');

    const reserved = clone();
    reserved.specialties.items.perio!.photoCats[1]!.id = 'unused';
    expect(paths(reserved)).toEqual(['specialties.items.perio.photoCats.1.id:reserved']);

    const bad = clone();
    const moved = { ...bad.specialties.items.ortho!, id: 'Bad Id!' };
    delete bad.specialties.items.ortho;
    bad.specialties.items['Bad Id!'] = moved;
    bad.specialties.order = bad.specialties.order.map((x) => (x === 'ortho' ? 'Bad Id!' : x));
    expect(paths(bad)).toContain('specialties.items.Bad Id!.id:invalid_format');
  });

  it('needs the key to match the item id, and at least one enabled specialty', () => {
    const doc = clone();
    doc.specialties.items.ortho!.id = 'aligner';
    expect(paths(doc)).toContain('specialties.items.ortho.id:id_mismatch');
    const off = clone();
    for (const sp of Object.values(off.specialties.items)) sp.enabled = false;
    expect(paths(off)).toEqual(['specialties.order:no_enabled_specialty']);
  });

  it('checks export access and defaults against the designs the app has', () => {
    const doc = clone();
    doc.exportAccess.themes.neon = 'all';
    doc.exportAccess.designs.luxe = ['pro', 'pro'];
    doc.exportDefaults.theme = 'nope';
    expect(paths(doc).sort()).toEqual([
      'exportAccess.designs.luxe.1:duplicate',
      'exportAccess.themes.neon:unknown_id',
      'exportDefaults.theme:unknown_id',
    ]);

    // Shape problems are reported first (the cross-checks need a well-formed document).
    const shape = clone();
    shape.exportAccess.fonts.lora = ['Bad Code'];
    shape.exportDefaults.lang = 'fr' as never;
    expect(paths(shape).sort()).toEqual(['exportAccess.fonts.lora.0:invalid_format', 'exportDefaults.lang:invalid_value']);
  });

  it('accepts "trial" as a plan code, an empty plan list and the empty transition (None)', () => {
    const doc = clone();
    doc.exportAccess.themes.gold = ['trial', 'pro'];
    doc.exportAccess.themes.rose = [];
    doc.exportDefaults.transition = '';
    expect(validateContent(doc)).toEqual([]);
  });

  it('rejects non-objects without throwing', () => {
    for (const bad of [null, 5, 'x', [], {}]) expect(validateContent(bad).length).toBeGreaterThan(0);
  });

  it('trims strings in the parsed result', () => {
    const doc = clone();
    doc.specialties.items.ortho!.name.en = '  Ortho  ';
    const r = parseContent(doc);
    expect(r.ok && r.doc.specialties.items.ortho!.name.en).toBe('Ortho');
  });

  it('accepts a brand new specialty from the editor helper', () => {
    const doc = clone();
    doc.specialties.items.newone = newSpecialtyContent('newone');
    doc.specialties.order.push('newone');
    expect(validateContent(doc)).toEqual([]);
    expect(enabledSpecialties(doc).map((s) => s.id)).not.toContain('newone');
  });
});

describe('parseContentDraft', () => {
  it('lets an editor omit the version fields and fills them in', () => {
    const { version: _v, publishedAt: _p, note: _n, ...body } = clone();
    const r = parseContentDraft(body, 7);
    expect(r.ok && [r.doc.version, r.doc.publishedAt, r.doc.note]).toEqual([7, null, '']);
  });
  it('still rejects unknown keys', () => {
    expect(parseContentDraft({ ...clone(), hack: 1 }).ok).toBe(false);
  });
});

describe('helpers', () => {
  it('contentAllows: missing doc, missing id and "all" allow everyone; a list allows only its plans', () => {
    const doc = clone();
    doc.exportAccess.themes.gold = ['pro'];
    doc.exportAccess.themes.rose = [];
    expect(contentAllows(null, 'themes', 'gold', 'trial')).toBe(true);
    expect(contentAllows(doc, 'themes', 'teal', 'trial')).toBe(true);
    expect(contentAllows(doc, 'themes', 'gold', 'pro')).toBe(true);
    expect(contentAllows(doc, 'themes', 'gold', 'basic')).toBe(false);
    expect(contentAllows(doc, 'themes', 'gold', 'trial')).toBe(false);
    expect(contentAllows(doc, 'themes', 'rose', 'pro')).toBe(false);
    expect(contentAllows(doc, 'themes', 'unheard-of', 'trial')).toBe(true);
  });

  it('enabledSpecialties follows the order and hides disabled ones', () => {
    const doc = clone();
    doc.specialties.items.endo!.enabled = false;
    doc.specialties.order = ['general', ...doc.specialties.order.filter((x) => x !== 'general')];
    const ids = enabledSpecialties(doc).map((s) => s.id);
    expect(ids[0]).toBe('general');
    expect(ids).not.toContain('endo');
  });

  it('diffContent counts added, removed and changed specialties', () => {
    const a = clone();
    const b = clone();
    b.specialties.items.ortho!.findings.push('Something new');
    delete b.specialties.items.tmd;
    b.specialties.order = b.specialties.order.filter((x) => x !== 'tmd');
    b.specialties.items.extra = newSpecialtyContent('extra');
    b.specialties.order.push('extra');
    b.exportAccess.themes.gold = ['pro'];
    const d = diffContent(a, b);
    expect([d.specialtiesAdded, d.specialtiesRemoved, d.specialtiesChanged]).toEqual([1, 1, 1]);
    expect([d.added, d.removed, d.changed]).toEqual([['extra'], ['tmd'], ['ortho']]);
    expect([d.orderChanged, d.accessChanged, d.defaultsChanged]).toEqual([true, true, false]);
    expect(diffContent(a, clone())).toMatchObject({
      specialtiesAdded: 0,
      specialtiesRemoved: 0,
      specialtiesChanged: 0,
      orderChanged: false,
    });
  });

  it('sameContent ignores version, time and note', () => {
    const a = clone();
    const b = { ...clone(), version: 9, note: 'x', publishedAt: '2026-01-01T00:00:00.000Z' };
    expect(sameContent(a, b)).toBe(true);
    b.exportDefaults.lang = 'ar';
    expect(sameContent(a, b)).toBe(false);
  });
});
