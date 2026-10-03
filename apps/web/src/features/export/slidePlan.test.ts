import { describe, expect, it } from 'vitest';
import { buildLivePreviewContext } from './context';
import { defaultSlides, orderIds, slidePlan } from './slidePlan';
import { fakeThumbs, fixtureCase } from './preview/fixtures';

describe('orderIds', () => {
  it('keeps the default order when the user has not reordered anything', () => {
    expect(orderIds(['cover', 'a', 'b', 'c'], [])).toEqual(['cover', 'a', 'b', 'c']);
  });

  it('respects the order the user chose', () => {
    expect(orderIds(['cover', 'a', 'b', 'c'], ['cover', 'c', 'a', 'b'])).toEqual(['cover', 'c', 'a', 'b']);
  });

  it('slots a new id in right after its default predecessor when the user order omits it', () => {
    // "b" never made it into the user's saved order (e.g. it appeared after the case gained a new
    // photo category) — it should reappear right after "a", its default predecessor.
    expect(orderIds(['cover', 'a', 'b', 'c'], ['cover', 'a', 'c'])).toEqual(['cover', 'a', 'b', 'c']);
  });

  it('always forces the cover slide back to the front', () => {
    expect(orderIds(['cover', 'a', 'b'], ['a', 'cover', 'b'])).toEqual(['cover', 'a', 'b']);
  });

  it('drops ids from the user order that are no longer valid', () => {
    expect(orderIds(['cover', 'a', 'b'], ['cover', 'ghost', 'b', 'a'])).toEqual(['cover', 'b', 'a']);
  });

  it('puts a clinical slide that is missing from a saved order right after the last photos slide', () => {
    const defaults = ['cover', 'notes', 'photos:a', 'photos:b', 'widget:x', 'widget:y', 'problem', 'plan', 'steps'];
    // an order saved before the widgets had data: the two widgets arrive together, in order, before the problem list
    expect(orderIds(defaults, ['cover', 'notes', 'photos:a', 'photos:b', 'problem', 'plan', 'steps'])).toEqual(defaults);
    // the dentist had also moved a photo slide to the end: the widgets follow the photo slide that is their default predecessor
    expect(orderIds(defaults, ['cover', 'photos:b', 'problem', 'plan', 'steps', 'photos:a'])).toEqual([
      'cover', 'notes', 'photos:b', 'widget:x', 'widget:y', 'problem', 'plan', 'steps', 'photos:a',
    ]);
  });

  describe('a clinical slide missing from an order that already holds another clinical slide', () => {
    const defaults = ['cover', 'photos:a', 'widget:x', 'widget:y', 'problem', 'plan', 'steps'];

    it('slots in right before the later clinical slide the order holds', () => {
      expect(orderIds(defaults, ['cover', 'photos:a', 'problem', 'plan', 'steps', 'widget:y'])).toEqual(['cover', 'photos:a', 'problem', 'plan', 'steps', 'widget:x', 'widget:y']);
    });

    it('slots in right after the earlier clinical slide the order holds', () => {
      expect(orderIds(defaults, ['cover', 'photos:a', 'problem', 'plan', 'steps', 'widget:x'])).toEqual(['cover', 'photos:a', 'problem', 'plan', 'steps', 'widget:x', 'widget:y']);
      // wherever the dentist put that slide, the new one follows it and not the slide before it by default
      expect(orderIds(defaults, ['cover', 'widget:x', 'photos:a', 'problem', 'plan', 'steps'])).toEqual(['cover', 'widget:x', 'widget:y', 'photos:a', 'problem', 'plan', 'steps']);
    });

    it('keeps three clinical slides together when only the middle one was saved', () => {
      const three = ['cover', 'photos:a', 'widget:x', 'widget:y', 'widget:z', 'problem', 'plan', 'steps'];
      expect(orderIds(three, ['cover', 'photos:a', 'problem', 'plan', 'steps', 'widget:y'])).toEqual(['cover', 'photos:a', 'problem', 'plan', 'steps', 'widget:x', 'widget:y', 'widget:z']);
      // only the last one saved: the other two arrive before it, in their order
      expect(orderIds(three, ['cover', 'photos:a', 'problem', 'plan', 'steps', 'widget:z'])).toEqual(['cover', 'photos:a', 'problem', 'plan', 'steps', 'widget:x', 'widget:y', 'widget:z']);
    });

    it('does not move other missing slides next to the clinical ones', () => {
      const withNotes = ['cover', 'notes', 'photos:a', 'widget:x', 'widget:y', 'problem', 'plan', 'steps'];
      // notes follows the cover; the missing widget:x still sits before the saved widget:y
      expect(orderIds(withNotes, ['cover', 'photos:a', 'problem', 'plan', 'steps', 'widget:y'])).toEqual(['cover', 'notes', 'photos:a', 'problem', 'plan', 'steps', 'widget:x', 'widget:y']);
    });

    it('still uses the nearest default predecessor when the order holds no clinical slide', () => {
      expect(orderIds(defaults, ['cover', 'photos:a', 'problem', 'plan', 'steps'])).toEqual(defaults);
    });
  });
});

/** The ids of the whole plan for a fixture case, after an optional change to the case. */
function planOf(specialty: string, mutate?: (f: ReturnType<typeof fixtureCase>) => void, opts: { photoCount?: number } = {}) {
  const f = fixtureCase(specialty, opts);
  mutate?.(f);
  const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
  return { ctx, defaults: defaultSlides(ctx).map((d) => d.id), plan: slidePlan(ctx).map((e) => e.id) };
}

describe('the default slide order', () => {
  it('puts the clinical records after the photos and before the problem list', () => {
    const { defaults, plan } = planOf('ortho');
    expect(defaults).toEqual([
      'cover',
      'notes',
      'photos:extraoral',
      'photos:intraoral',
      'photos:opg',
      'photos:ceph',
      'photos:tracing',
      'widget:teeth',
      'widget:orthoAnalysis',
      'widget:ceph',
      'widget:caseComplexity',
      'problem',
      'plan',
      'justify',
      'steps',
      'record:during',
      'record:final',
    ]);
    // without a saved order the plan is the default order
    expect(plan).toEqual(defaults);
  });

  it('is the same for the other specialties: cover, notes, photos, clinical records, then problem, plan, rationale, steps, records', () => {
    for (const sp of ['endo', 'perio', 'prostho', 'implant', 'general']) {
      const { defaults } = planOf(sp);
      const photosEnd = Math.max(...defaults.map((id, i) => (id.startsWith('photos:') ? i : -1)));
      const widgets = defaults.filter((id) => id.startsWith('widget:'));
      expect(widgets.length, sp).toBeGreaterThan(0);
      expect(defaults.slice(0, 2), sp).toEqual(['cover', 'notes']);
      expect(defaults.slice(photosEnd + 1), sp).toEqual([...widgets, 'problem', 'plan', 'justify', 'steps', 'record:during', 'record:final']);
    }
  });

  it('has no slide of its own for the key findings (they are on the cover), so the clinical records stay before every findings-derived slide', () => {
    const { defaults, ctx } = planOf('ortho');
    expect(ctx.c.findings.some((f) => f.text)).toBe(true);
    expect(defaults.filter((id) => /finding/i.test(id))).toEqual([]);
    expect(defaults[0]).toBe('cover');
    expect(defaultSlides(ctx)[0].note).toContain('findings');
    expect(defaults.indexOf('widget:ceph')).toBeLessThan(defaults.indexOf('problem'));
  });

  it('has no clinical slides for a case without clinical data, and the rest keeps its order', () => {
    const { defaults } = planOf('ortho', (f) => {
      f.c.widgets = {};
    });
    expect(defaults).toEqual(['cover', 'notes', 'photos:extraoral', 'photos:intraoral', 'photos:opg', 'photos:ceph', 'photos:tracing', 'problem', 'plan', 'justify', 'steps', 'record:during', 'record:final']);
  });

  it('leaves the notes slide out unless the notes page is included, and the clinical records still follow the photos', () => {
    const { defaults } = planOf('endo', (f) => {
      f.c.notes.include = false;
    });
    expect(defaults[0]).toBe('cover');
    expect(defaults).not.toContain('notes');
    expect(defaults.slice(1)).toEqual(['photos:intraoral', 'photos:preop', 'photos:worklen', 'photos:postop', 'widget:teeth', 'widget:canals', 'widget:medicalRisk', 'problem', 'plan', 'justify', 'steps', 'record:during', 'record:final']);
  });

  it('puts the clinical records straight after the cover (and the notes) when there are no photos', () => {
    const none = planOf('endo', (f) => {
      f.c.notes.include = false;
    }, { photoCount: 0 });
    expect(none.defaults).toEqual(['cover', 'widget:teeth', 'widget:canals', 'widget:medicalRisk', 'problem', 'plan', 'justify', 'steps', 'record:during', 'record:final']);
    const notes = planOf('endo', undefined, { photoCount: 0 });
    expect(notes.defaults.slice(0, 4)).toEqual(['cover', 'notes', 'widget:teeth', 'widget:canals']);
  });

  it('leaves the rationale slide out when no plan choice has a reason, without moving anything else', () => {
    const { defaults } = planOf('ortho', (f) => {
      f.c.justify = {};
    });
    expect(defaults).not.toContain('justify');
    expect(defaults.slice(defaults.indexOf('widget:ceph'))).toEqual(['widget:ceph', 'widget:caseComplexity', 'problem', 'plan', 'steps', 'record:during', 'record:final']);
  });

  it('only changes the plan entries, not the page counts: a widget with several pages still counts them', () => {
    const f = fixtureCase('perio');
    const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
    const entry = slidePlan(ctx).find((e) => e.id === 'widget:perioChart')!;
    expect(entry.pages).toBe(4); // the summary (two parts) and one slide per arch
    const ids = slidePlan(ctx).map((e) => e.id);
    expect(ids.indexOf('widget:perioChart')).toBeLessThan(ids.indexOf('problem'));
  });
});

describe('a saved custom slide order', () => {
  it('is replayed as saved, even when it still has the clinical records after the treatment steps', () => {
    const saved = ['cover', 'notes', 'photos:extraoral', 'photos:intraoral', 'photos:opg', 'photos:ceph', 'photos:tracing', 'problem', 'plan', 'justify', 'steps', 'widget:teeth', 'widget:orthoAnalysis', 'widget:ceph', 'widget:caseComplexity', 'record:during', 'record:final'];
    const { plan } = planOf('ortho', (f) => {
      f.c.slides.order = [...saved];
    });
    expect(plan).toEqual(saved);
  });

  it('is replayed as saved when the dentist reordered the slides freely, clinical slides included', () => {
    const saved = ['cover', 'plan', 'photos:opg', 'widget:ceph', 'widget:caseComplexity', 'problem', 'notes', 'photos:extraoral', 'photos:intraoral', 'photos:ceph', 'photos:tracing', 'widget:teeth', 'widget:orthoAnalysis', 'justify', 'steps', 'record:during', 'record:final'];
    const { plan } = planOf('ortho', (f) => {
      f.c.slides.order = [...saved];
    });
    expect(plan).toEqual(saved);
  });

  it('slots a clinical slide filled in later after the last photos slide, before the problem list', () => {
    // saved when the case had no clinical data yet, so the order holds no widget slide
    const saved = ['cover', 'notes', 'photos:extraoral', 'photos:intraoral', 'photos:opg', 'photos:ceph', 'photos:tracing', 'problem', 'plan', 'justify', 'steps', 'record:during', 'record:final'];
    const { plan } = planOf('ortho', (f) => {
      f.c.slides.order = [...saved];
    });
    expect(plan).toEqual([
      'cover', 'notes', 'photos:extraoral', 'photos:intraoral', 'photos:opg', 'photos:ceph', 'photos:tracing',
      'widget:teeth', 'widget:orthoAnalysis', 'widget:ceph', 'widget:caseComplexity',
      'problem', 'plan', 'justify', 'steps', 'record:during', 'record:final',
    ]);
  });

  it('slots it in after the slide that comes before it by default, wherever the dentist moved that slide', () => {
    // the dentist had moved the last photos slide (the tracing) up to the front of the photos; the clinical slides follow it
    const saved = ['cover', 'notes', 'photos:tracing', 'photos:extraoral', 'photos:intraoral', 'photos:opg', 'photos:ceph', 'problem', 'plan', 'steps', 'record:during', 'record:final'];
    const { plan } = planOf('ortho', (f) => {
      f.c.slides.order = [...saved];
    });
    expect(plan).toEqual([
      'cover', 'notes', 'photos:tracing', 'widget:teeth', 'widget:orthoAnalysis', 'widget:ceph', 'widget:caseComplexity', 'photos:extraoral', 'photos:intraoral', 'photos:opg', 'photos:ceph',
      'problem', 'plan', 'justify', 'steps', 'record:during', 'record:final',
    ]);
  });

  it('keeps the clinical records together when only some of them were in the saved order', () => {
    // saved when only the cephalometric table had data: the dentist left it after the steps; the analysis filled in later joins it
    const saved = ['cover', 'notes', 'photos:extraoral', 'photos:intraoral', 'photos:opg', 'photos:ceph', 'photos:tracing', 'problem', 'plan', 'justify', 'steps', 'widget:ceph', 'record:during', 'record:final'];
    const { plan } = planOf('ortho', (f) => {
      f.c.slides.order = [...saved];
    });
    expect(plan).toEqual([
      'cover', 'notes', 'photos:extraoral', 'photos:intraoral', 'photos:opg', 'photos:ceph', 'photos:tracing',
      'problem', 'plan', 'justify', 'steps', 'widget:teeth', 'widget:orthoAnalysis', 'widget:ceph', 'widget:caseComplexity', 'record:during', 'record:final',
    ]);
  });

  it('keeps a hidden clinical slide in place (hidden, not dropped) and in the order it was saved', () => {
    const f = fixtureCase('ortho');
    f.c.slides.hidden = ['widget:ceph'];
    f.c.slides.order = ['cover', 'steps', 'widget:ceph'];
    const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
    const entries = slidePlan(ctx);
    expect(entries.find((e) => e.id === 'widget:ceph')).toMatchObject({ hidden: true });
    expect(entries.map((e) => e.id).indexOf('widget:ceph')).toBeGreaterThan(entries.map((e) => e.id).indexOf('steps'));
  });
});
