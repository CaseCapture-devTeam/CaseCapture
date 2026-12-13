import { describe, expect, it } from 'vitest';
import {
  CONTENT_ICONS,
  CONTENT_LIMITS,
  contentAllows,
  defaultContentDoc,
  diffContent,
  enabledSpecialties,
  KNOWN_WIDGET_IDS,
  PLAN_STEP_WIDGET_IDS,
  WIDGET_CATALOGUE,
  isPlanStepWidget,
  newBuiltInSpecialties,
  newSpecialtyContent,
  ORIGINAL_WIDGET_IDS,
  parseContent,
  parseContentDraft,
  recordsNewSeen,
  sameContent,
  seenToolIds,
  seenWholeCatalogue,
  stampSeenWidgets,
  validateContent,
  withNewBuiltInSpecialties,
  withNewDefaultTools,
  withToolOrder,
  CURRENT_ORDER_REV,
  readablePublished,
  TOOL_ORDER_REVISIONS,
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
    expect(doc.specialties.order).toHaveLength(15);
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
    expect(Object.keys(clone().exportAccess.exportStyles).sort()).toEqual(['atelier', 'brand', 'dark', 'journal', 'navy', 'patient', 'pearl', 'social']);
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

describe('rolling new tools out to published content', () => {
  const original = new Set<string>(ORIGINAL_WIDGET_IDS);
  /** A document published BEFORE the new tools: built-in specialties list only the original twelve, and it has no record of seen tools. */
  const oldDoc = (): ContentDoc => {
    const d = clone();
    for (const sp of Object.values(d.specialties.items)) sp.widgets = sp.widgets.filter((w) => original.has(w));
    return d;
  };
  /** What each built-in specialty should gain: its default tools that are not among the original twelve. */
  const expectedGain = (): Record<string, string[]> => {
    const out: Record<string, string[]> = {};
    for (const [id, sp] of Object.entries(clone().specialties.items)) {
      const gain = sp.widgets.filter((w) => !original.has(w));
      if (gain.length) out[id] = gain;
    }
    return out;
  };

  it('the original twelve are real catalogue tools, listed once', () => {
    expect(ORIGINAL_WIDGET_IDS).toHaveLength(12);
    expect(new Set(ORIGINAL_WIDGET_IDS).size).toBe(12);
    for (const id of ORIGINAL_WIDGET_IDS) expect(KNOWN_WIDGET_IDS).toContain(id);
    expect(KNOWN_WIDGET_IDS.length).toBeGreaterThan(12);
  });

  it('a document without the record has seen only the original twelve', () => {
    expect([...seenToolIds(oldDoc())].sort()).toEqual([...ORIGINAL_WIDGET_IDS].sort());
    expect(seenWholeCatalogue(oldDoc())).toBe(false);
  });

  it('adds the default tools a document has never seen to its built-in specialties, after the owner’s own', () => {
    const doc = oldDoc();
    const before = JSON.stringify(doc);
    const gain = expectedGain();
    expect(Object.keys(gain).length).toBeGreaterThan(0);
    const r = withNewDefaultTools(doc);
    expect(r.added).toEqual(gain);
    for (const [id, sp] of Object.entries(r.doc.specialties.items)) {
      expect(sp.widgets).toEqual([...doc.specialties.items[id]!.widgets, ...(gain[id] ?? [])]);
    }
    expect(JSON.stringify(doc)).toBe(before); // the input is never changed
    expect(validateContent(r.doc)).toEqual([]);
  });

  it('records the whole catalogue as seen, so the same document gets nothing more (and the very same object back)', () => {
    const r = withNewDefaultTools(oldDoc());
    expect(seenWholeCatalogue(r.doc)).toBe(true);
    const again = withNewDefaultTools(r.doc);
    expect(again.added).toEqual({});
    expect(again.doc).toBe(r.doc);
  });

  it('a tool the owner removed stays removed once it has been seen', () => {
    const r = withNewDefaultTools(oldDoc());
    const [id, tools] = Object.entries(r.added)[0]!;
    const removed = tools[0]!;
    const doc: ContentDoc = structuredClone(r.doc);
    doc.specialties.items[id]!.widgets = doc.specialties.items[id]!.widgets.filter((w) => w !== removed);
    // "publish": the server records the catalogue as seen
    const published = stampSeenWidgets(doc);
    const next = withNewDefaultTools(published);
    expect(next.added).toEqual({});
    expect(next.doc.specialties.items[id]!.widgets).not.toContain(removed);
  });

  it('a tool the owner removed is NOT kept removed before it has been seen (the owner never decided)', () => {
    // seen = the original twelve; the owner's list lacks a built-in tool that is new => it is offered
    const doc = oldDoc();
    const gain = expectedGain();
    const id = Object.keys(gain)[0]!;
    expect(withNewDefaultTools(doc).added[id]).toEqual(gain[id]);
  });

  it('never adds a tool twice when the owner already listed it', () => {
    const doc = oldDoc();
    const id = Object.keys(expectedGain())[0]!;
    const tool = expectedGain()[id]![0]!;
    doc.specialties.items[id]!.widgets.push(tool);
    const r = withNewDefaultTools(doc);
    expect(r.doc.specialties.items[id]!.widgets.filter((w) => w === tool)).toHaveLength(1);
    expect(r.added[id] ?? []).not.toContain(tool);
    expect(validateContent(r.doc)).toEqual([]);
  });

  it('leaves custom specialties and specialties the app has no default for untouched', () => {
    const doc = oldDoc();
    doc.specialties.items.mine = { ...newSpecialtyContent('mine'), widgets: ['teeth'] };
    doc.specialties.order.push('mine');
    // flagged built-in but unknown to the app: also left alone
    doc.specialties.items.ghost = { ...newSpecialtyContent('ghost'), builtIn: true, widgets: [] };
    doc.specialties.order.push('ghost');
    // a built-in id that the owner turned into a non-built-in copy is the owner's own list
    doc.specialties.items.endo!.builtIn = false;
    const endoBefore = [...doc.specialties.items.endo!.widgets];
    const r = withNewDefaultTools(doc);
    expect(r.doc.specialties.items.mine!.widgets).toEqual(['teeth']);
    expect(r.doc.specialties.items.ghost!.widgets).toEqual([]);
    expect(r.doc.specialties.items.endo!.widgets).toEqual(endoBefore);
    expect(Object.keys(r.added)).not.toContain('mine');
    expect(Object.keys(r.added)).not.toContain('ghost');
    expect(Object.keys(r.added)).not.toContain('endo');
  });

  it('keeps within the per-specialty limit', () => {
    const doc = oldDoc();
    const id = Object.keys(expectedGain())[0]!;
    doc.specialties.items[id]!.widgets = Array.from({ length: CONTENT_LIMITS.widgets.max }, (_, i) => `custom${i}`);
    const r = withNewDefaultTools(doc);
    expect(r.doc.specialties.items[id]!.widgets).toHaveLength(CONTENT_LIMITS.widgets.max);
  });

  it('recordsNewSeen tells whether a draft records tools the published version has not', () => {
    expect(recordsNewSeen(stampSeenWidgets(oldDoc()), oldDoc())).toBe(true);
    expect(recordsNewSeen(oldDoc(), stampSeenWidgets(oldDoc()))).toBe(false);
    expect(recordsNewSeen(oldDoc(), oldDoc())).toBe(false);
  });
});

describe('rolling a new built-in specialty out to published content (Full-mouth rehabilitation)', () => {
  /** A document published BEFORE Full-mouth rehabilitation existed: the same content without it, every tool already seen. */
  const withoutFullrehab = (): ContentDoc => {
    const d = clone();
    delete d.specialties.items.fullrehab;
    d.specialties.order = d.specialties.order.filter((id) => id !== 'fullrehab');
    d.version = 4;
    return stampSeenWidgets(d);
  };

  it('is the 15th built-in specialty, right after Prosthodontics, with wording, valid and complete', () => {
    const doc = clone();
    expect(doc.specialties.order.indexOf('fullrehab')).toBe(doc.specialties.order.indexOf('prostho') + 1);
    const sp = doc.specialties.items.fullrehab!;
    expect(sp).toMatchObject({ enabled: true, builtIn: true, icon: 'shield-check' });
    expect(sp.name.ar).toBe('إعادة تأهيل الفم الكامل');
    expect(sp.steps.map((c) => c.label)).toEqual([
      'Stabilisation & disease control',
      'Endodontic & periodontal treatment',
      'Surgery & implants',
      'Provisional restorations',
      'Definitive prosthetics',
      'Occlusion check & maintenance',
    ]);
    expect(sp.steps).toHaveLength(CONTENT_LIMITS.stepColumns.max);
    for (const c of sp.steps) expect(c.presets.length, c.label).toBeGreaterThanOrEqual(6);
    for (const c of sp.steps) expect(c.presets.length, c.label).toBeLessThanOrEqual(10);
    expect(sp.problem.map((c) => c.label)).toEqual(['Teeth & restorations', 'Occlusion & TMJ', 'Periodontium', 'Aesthetics & function']);
    expect(sp.plan.map((r) => r.label)).toEqual(['Diagnosis', 'Vertical dimension', 'Occlusal scheme', 'Prosthesis type', 'Sequence & provisionals', 'Maintenance']);
    for (const r of sp.plan) expect(r.why.length, r.label).toBeGreaterThan(0);
    expect(sp.widgets).toEqual(['teeth', 'shade', 'prosthoDiagnosis', 'abutmentEval', 'teethPlan']);
    expect(validateContent(doc)).toEqual([]);
  });

  it('a published document without it is missing exactly that one, and not once it has it', () => {
    expect(newBuiltInSpecialties(withoutFullrehab())).toEqual(['fullrehab']);
    expect(newBuiltInSpecialties(clone())).toEqual([]);
  });

  it('is added whole and enabled, in its place after Prosthodontics, without touching the owner\'s content or order', () => {
    const doc = withoutFullrehab();
    doc.specialties.items.ortho!.findings = ['Owner finding'];
    doc.specialties.items.endo!.enabled = false; // a specialty the owner switched off stays off
    doc.specialties.order = ['general', ...doc.specialties.order.filter((id) => id !== 'general')]; // the owner moved one
    const before = JSON.stringify(doc);
    const r = withNewBuiltInSpecialties(doc);
    expect(JSON.stringify(doc)).toBe(before); // the input is never changed
    expect(r.added).toEqual(['fullrehab']);
    const order = r.doc.specialties.order;
    expect(order.indexOf('fullrehab')).toBe(order.indexOf('prostho') + 1);
    expect(order.filter((id) => id !== 'fullrehab')).toEqual(doc.specialties.order);
    expect(r.doc.specialties.items.fullrehab).toEqual(clone().specialties.items.fullrehab);
    expect(r.doc.specialties.items.ortho!.findings).toEqual(['Owner finding']);
    expect(r.doc.specialties.items.endo!.enabled).toBe(false);
    expect(validateContent(r.doc)).toEqual([]);
    // once: the same object comes back the next time
    const again = withNewBuiltInSpecialties(r.doc);
    expect(again.added).toEqual([]);
    expect(again.doc).toBe(r.doc);
  });

  it('goes to the start when none of the specialties before it is in the document, and next to the nearest one that is', () => {
    const doc = withoutFullrehab();
    for (const id of ['prostho', 'perio', 'endo', 'aligner', 'ortho']) {
      delete doc.specialties.items[id];
      doc.specialties.order = doc.specialties.order.filter((x) => x !== id);
    }
    // all of its predecessors are in the (default) order of the app, so it is also those that are missing now: 6 added, in the app's order
    const r = withNewBuiltInSpecialties(doc);
    expect(r.added).toEqual(['ortho', 'aligner', 'endo', 'perio', 'prostho', 'fullrehab']);
    expect(r.doc.specialties.order.slice(0, 6)).toEqual(['ortho', 'aligner', 'endo', 'perio', 'prostho', 'fullrehab']);
    expect(validateContent(r.doc)).toEqual([]);
  });

  it('withNewDefaultTools adds it too, reports it, and gives it its tools once (never twice)', () => {
    const r = withNewDefaultTools(withoutFullrehab());
    expect(r.specialtiesAdded).toEqual(['fullrehab']);
    expect(r.doc.specialties.items.fullrehab!.widgets).toEqual(clone().specialties.items.fullrehab!.widgets);
    expect(r.added.fullrehab).toBeUndefined();
    expect(validateContent(r.doc)).toEqual([]);
    const again = withNewDefaultTools(r.doc);
    expect(again.specialtiesAdded).toEqual([]);
    expect(again.doc).toBe(r.doc);
  });

  it('a document that already has it, even switched off or reordered, is left exactly as it is', () => {
    const doc = clone();
    doc.specialties.items.fullrehab!.enabled = false;
    doc.specialties.order = ['fullrehab', ...doc.specialties.order.filter((id) => id !== 'fullrehab')];
    const r = withNewDefaultTools(stampSeenWidgets(doc));
    expect(r.specialtiesAdded).toEqual([]);
    expect(r.doc.specialties.items.fullrehab!.enabled).toBe(false);
    expect(r.doc.specialties.order[0]).toBe('fullrehab');
  });

  it('never adds a custom specialty, or one the app does not know', () => {
    const doc = withoutFullrehab();
    doc.specialties.items.mine = newSpecialtyContent('mine');
    doc.specialties.order.push('mine');
    expect(newBuiltInSpecialties(doc)).toEqual(['fullrehab']);
  });
});

describe('the planning tooth chart (teethPlan)', () => {
  /** A document published just before the chart existed: it has seen every tool but this one, and its specialties do not list it. */
  const before = (): ContentDoc => {
    const d = clone();
    for (const sp of Object.values(d.specialties.items)) sp.widgets = sp.widgets.filter((w) => w !== 'teethPlan');
    d.seenWidgets = KNOWN_WIDGET_IDS.filter((w) => w !== 'teethPlan');
    return d;
  };
  const withTeeth = () => Object.entries(clone().specialties.items).filter(([, sp]) => sp.builtIn && sp.widgets.includes('teeth')).map(([id]) => id);

  it('is in the catalogue as a tool of the Treatment plan step, known without loading it', () => {
    const entry = WIDGET_CATALOGUE.find((w) => w.id === 'teethPlan') as { step?: string; name: { en: string; ar: string }; help: { en: string; ar: string } };
    expect(entry.step).toBe('plan');
    expect(entry.name.en && entry.name.ar && entry.help.en && entry.help.ar).toBeTruthy();
    expect(PLAN_STEP_WIDGET_IDS).toEqual(['teethPlan']);
    expect(isPlanStepWidget('teethPlan')).toBe(true);
    expect(isPlanStepWidget('teeth')).toBe(false);
    expect(isPlanStepWidget('unknown')).toBe(false);
    expect((ORIGINAL_WIDGET_IDS as readonly string[]).includes('teethPlan')).toBe(false); // so existing dentists get it through the rollout
  });

  it('is a default of every built-in specialty that lists the tooth chart, and of no other', () => {
    const items = clone().specialties.items;
    const listing = Object.entries(items).filter(([, sp]) => sp.widgets.includes('teethPlan')).map(([id]) => id).sort();
    expect(listing).toEqual(withTeeth().sort());
    expect(listing.length).toBeGreaterThanOrEqual(11);
    for (const id of listing) expect(items[id]!.widgets.indexOf('teethPlan')).toBeGreaterThan(items[id]!.widgets.indexOf('teeth'));
  });

  it('reaches a published document once, on exactly the specialties with a tooth chart', () => {
    const doc = before();
    const r = withNewDefaultTools(doc);
    expect(Object.keys(r.added).sort()).toEqual(withTeeth().sort());
    for (const tools of Object.values(r.added)) expect(tools).toEqual(['teethPlan']);
    for (const id of withTeeth()) expect(r.doc.specialties.items[id]!.widgets.filter((w) => w === 'teethPlan')).toHaveLength(1);
    expect(withNewDefaultTools(r.doc).added).toEqual({}); // once
    expect(validateContent(r.doc)).toEqual([]);
  });

  it('is not added again after the owner removes it and publishes', () => {
    const r = withNewDefaultTools(before());
    const doc: ContentDoc = structuredClone(r.doc);
    doc.specialties.items.endo!.widgets = doc.specialties.items.endo!.widgets.filter((w) => w !== 'teethPlan');
    const next = withNewDefaultTools(stampSeenWidgets(doc));
    expect(next.added).toEqual({});
    expect(next.doc.specialties.items.endo!.widgets).not.toContain('teethPlan');
    expect(next.doc.specialties.items.ortho!.widgets).toContain('teethPlan');
  });

  it('never touches an owner list that already holds it, or a custom specialty', () => {
    const doc = before();
    doc.specialties.items.endo!.widgets.push('teethPlan');
    doc.specialties.items.mine = { ...newSpecialtyContent('mine'), widgets: ['teeth'] };
    doc.specialties.order.push('mine');
    const r = withNewDefaultTools(doc);
    expect(r.doc.specialties.items.endo!.widgets.filter((w) => w === 'teethPlan')).toHaveLength(1);
    expect(r.doc.specialties.items.mine!.widgets).toEqual(['teeth']);
    expect(Object.keys(r.added)).not.toContain('endo');
    expect(Object.keys(r.added)).not.toContain('mine');
  });
});

describe('the seen-tools record in the schema', () => {
  it('old documents without it are accepted and stay without it', () => {
    const r = parseContent(clone());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.doc.seenWidgets).toBeUndefined();
  });

  it('accepts a document with it, as a published document and as a draft', () => {
    const doc = { ...clone(), seenWidgets: [...KNOWN_WIDGET_IDS] };
    const r = parseContent(doc);
    expect(r.ok && r.doc.seenWidgets).toEqual([...KNOWN_WIDGET_IDS]);
    const d = parseContentDraft({ specialties: doc.specialties, exportAccess: doc.exportAccess, exportDefaults: doc.exportDefaults, seenWidgets: ['teeth'] });
    expect(d.ok && d.doc.seenWidgets).toEqual(['teeth']);
    const plain = parseContentDraft({ specialties: doc.specialties, exportAccess: doc.exportAccess, exportDefaults: doc.exportDefaults });
    expect(plain.ok && 'seenWidgets' in plain.doc).toBe(false);
  });

  it('rejects repeated or badly written ids, and a runaway list', () => {
    expect(paths({ ...clone(), seenWidgets: ['teeth', 'Teeth'] })).toEqual(['seenWidgets.1:duplicate']);
    expect(paths({ ...clone(), seenWidgets: ['not a tool!'] })).toEqual(['seenWidgets.0:invalid_format']);
    expect(paths({ ...clone(), seenWidgets: Array.from({ length: CONTENT_LIMITS.seenWidgets.max + 1 }, (_, i) => `t${i}`) })).toEqual(['seenWidgets:too_many']);
    expect(paths({ ...clone(), seenWidgets: 'teeth' })).toEqual(['seenWidgets:invalid_type']);
  });

  it('does not reject ids this version of the app has never heard of (a newer server may know more tools)', () => {
    expect(paths({ ...clone(), seenWidgets: ['teeth', 'someFutureTool'] })).toEqual([]);
  });

  it('is ignored when comparing content', () => {
    const stamped: ContentDoc = { ...clone(), seenWidgets: [...KNOWN_WIDGET_IDS] };
    expect(sameContent(clone(), stamped)).toBe(true);
  });
});

describe('the default order of tools (orderRev)', () => {
  const oldOrder = ['teeth', 'orthoAnalysis', 'ceph', 'caseComplexity', 'teethPlan'];
  const ortho = (doc: ContentDoc) => doc.specialties.items.ortho!.widgets;

  it('the built-in order has the cephalogram before the orthodontic analysis', () => {
    expect(ortho(defaultContentDoc())).toEqual(['teeth', 'ceph', 'orthoAnalysis', 'caseComplexity', 'teethPlan']);
    expect(CURRENT_ORDER_REV).toBe(Math.max(...TOOL_ORDER_REVISIONS.map((r) => r.rev)));
  });

  it('swaps the pair of a document that still has the old order, and stamps it', () => {
    const doc = clone();
    doc.specialties.items.ortho!.widgets = [...oldOrder];
    const before = JSON.stringify(doc);
    const out = withToolOrder(doc);
    expect(ortho(out)).toEqual(['teeth', 'ceph', 'orthoAnalysis', 'caseComplexity', 'teethPlan']);
    expect(out.orderRev).toBe(CURRENT_ORDER_REV);
    expect(JSON.stringify(doc)).toBe(before); // the input is never changed
    expect(validateContent(out)).toEqual([]);
  });

  it('does not touch any other specialty', () => {
    const doc = clone();
    doc.specialties.items.ortho!.widgets = [...oldOrder];
    const out = withToolOrder(doc);
    for (const [id, item] of Object.entries(out.specialties.items)) if (id !== 'ortho') expect(item).toBe(doc.specialties.items[id]);
  });

  it('leaves an order the owner chose alone: the two tools are not next to each other, or the order is already new', () => {
    const apart = clone();
    apart.specialties.items.ortho!.widgets = ['teeth', 'orthoAnalysis', 'caseComplexity', 'ceph', 'teethPlan'];
    expect(ortho(withToolOrder(apart))).toEqual(['teeth', 'orthoAnalysis', 'caseComplexity', 'ceph', 'teethPlan']);
    const already = clone();
    expect(ortho(withToolOrder(already))).toEqual(['teeth', 'ceph', 'orthoAnalysis', 'caseComplexity', 'teethPlan']);
    const missing = clone();
    missing.specialties.items.ortho!.widgets = ['teeth', 'orthoAnalysis', 'caseComplexity'];
    expect(ortho(withToolOrder(missing))).toEqual(['teeth', 'orthoAnalysis', 'caseComplexity']);
  });

  it('only for the built-in specialty: a copy the owner made under the same id is his own', () => {
    const doc = clone();
    doc.specialties.items.ortho!.widgets = [...oldOrder];
    doc.specialties.items.ortho!.builtIn = false;
    expect(ortho(withToolOrder(doc))).toEqual(oldOrder);
  });

  it('orderRev stops a second swap: an owner who put the old order back keeps it', () => {
    const doc = clone();
    doc.specialties.items.ortho!.widgets = [...oldOrder];
    const once = withToolOrder(doc);
    const back: ContentDoc = structuredClone(once);
    back.specialties.items.ortho!.widgets = [...oldOrder]; // his own choice, after the swap
    const twice = withToolOrder(back);
    expect(twice).toBe(back); // already up to date: the very same object
    expect(ortho(twice)).toEqual(oldOrder);
  });

  it('a stamped document is returned as it is', () => {
    const doc = { ...clone(), orderRev: CURRENT_ORDER_REV };
    doc.specialties.items.ortho!.widgets = [...oldOrder];
    expect(withToolOrder(doc)).toBe(doc);
  });

  it('orderRev is a valid optional key of a document and of a draft, and a wrong one is refused', () => {
    expect(validateContent({ ...clone(), orderRev: 1 })).toEqual([]);
    expect(validateContent({ ...clone(), orderRev: -1 })).not.toEqual([]);
    expect(validateContent({ ...clone(), orderRev: 1.5 })).not.toEqual([]);
    const draft = parseContentDraft({ ...clone(), orderRev: 1 });
    expect(draft.ok && draft.doc.orderRev).toBe(1);
    const none = parseContentDraft(clone());
    expect(none.ok && 'orderRev' in none.doc).toBe(false);
  });

  it('the app reads a document that carries a top-level key it does not know', () => {
    const future = { ...clone(), brandNewKey: { a: 1 } };
    expect(parseContent(future).ok).toBe(false); // the strict check (the server, the editor) still refuses it
    const r = parseContent(readablePublished(future));
    expect(r.ok).toBe(true);
    expect(readablePublished('nope')).toBe('nope');
  });
});

describe('neutral chips of a problem column (a finding, not a problem)', () => {
  const paths = (d: ContentDoc) => validateContent(d).map((i) => `${i.path}:${i.code}`);

  it('the built-in document marks "Straight profile" and "Competent lips" as findings in the ortho Soft tissue column, and stays valid', () => {
    const doc = clone();
    const soft = doc.specialties.items.ortho!.problem.find((c) => c.label === 'Soft tissue')!;
    expect(soft.neutral).toEqual(['Straight profile', 'Competent lips']);
    expect(validateContent(doc)).toEqual([]);
  });

  it('every neutral word of every built-in column is one of that column\'s presets', () => {
    for (const sp of Object.values(clone().specialties.items)) {
      for (const c of sp.problem) for (const w of c.neutral ?? []) expect(c.presets, `${sp.id} / ${c.label}`).toContain(w);
    }
  });

  it('a document without the key (saved before it existed) is valid, and so is an explicit empty list', () => {
    const doc = clone();
    for (const c of doc.specialties.items.ortho!.problem) delete c.neutral;
    expect(validateContent(doc)).toEqual([]);
    doc.specialties.items.ortho!.problem[3]!.neutral = [];
    expect(validateContent(doc)).toEqual([]);
    expect(parseContent(JSON.parse(JSON.stringify(doc))).ok).toBe(true);
  });

  it('a neutral word that is not a preset of its column, or is listed twice, is refused with the exact path', () => {
    const doc = clone();
    const col = doc.specialties.items.ortho!.problem[3]!;
    col.neutral = ['Straight profile', 'Not a chip of this column', ' straight PROFILE '];
    expect(paths(doc).sort()).toEqual([
      'specialties.items.ortho.problem.3.neutral.1:unknown_ref',
      'specialties.items.ortho.problem.3.neutral.2:duplicate',
    ]);
  });

  it('only problem columns have it: a step column with a neutral key is not allowed', () => {
    const doc = clone();
    (doc.specialties.items.ortho!.steps[0] as Record<string, unknown>).neutral = ['Extractions'];
    expect(paths(doc)).toEqual(['specialties.items.ortho.steps.0.neutral:unknown_key']);
  });

  it('too long a word is refused like any chip', () => {
    const doc = clone();
    doc.specialties.items.ortho!.problem[3]!.neutral = ['y'.repeat(CONTENT_LIMITS.chip + 1)];
    expect(paths(doc)).toContain('specialties.items.ortho.problem.3.neutral.0:too_long');
  });
});
