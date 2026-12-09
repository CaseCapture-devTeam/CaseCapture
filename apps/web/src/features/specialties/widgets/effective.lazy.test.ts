import { describe, expect, it, vi } from 'vitest';

/**
 * A tool a dentist's template adds (one the specialty does not start with) is loaded on demand like any other: the registry loads
 * what the template lists, the effective tool does not exist before that, and loading one tool never loads the others.
 */
describe('tools added by a template load on demand', () => {
  it('ensureCaseTools loads the template’s own tools; the effective tool appears once its base is loaded', async () => {
    (globalThis as { __LAZY_TOOLS__?: boolean }).__LAZY_TOOLS__ = true;
    vi.resetModules();
    try {
      const reg = await import('./registry');
      const eff = await import('./effective');
      const { resolveSpecialty } = await import('@/features/content/merge');
      const { BUILT_IN_SPECIALTIES } = await import('@/features/specialties/catalog');

      expect(reg.TOOLS).toHaveLength(0);
      const std = BUILT_IN_SPECIALTIES.endo!; // teeth, canals, medicalRisk: no shade, no ceph
      const clinical = {
        v: 1 as const,
        baseTools: std.widgets,
        tools: [
          { id: 'canals', on: true },
          { id: 'shade', on: true, own: [{ id: 'cf_aaaa1111', kind: 'text' as const, label: 'Remark' }] },
          { id: 'caseComplexity', on: true }, // reads the cephalometric table and the orthodontic analysis
        ],
      };
      const row = { ...std, baseId: 'endo', updatedAt: 1, baseVersion: 0, clinical, widgets: ['canals', 'shade', 'caseComplexity'] };
      const sp = resolveSpecialty('endo', null, [row]);
      expect(sp.widgets).toEqual(['canals', 'shade', 'caseComplexity']);

      // nothing is loaded, so there is no effective tool yet (and nothing throws)
      expect(eff.effectiveTool(sp, 'shade')).toBeUndefined();
      expect(eff.toolHasData(sp, 'shade', { cf_aaaa1111: 'x' })).toBe(false);

      await reg.ensureCaseTools({ widgets: {} }, sp.widgets);
      const loaded = reg.TOOLS.map((t) => t.id);
      expect(loaded).toEqual(expect.arrayContaining(['canals', 'shade', 'caseComplexity', 'ceph', 'orthoAnalysis'])); // the tools a calculation reads come along
      expect(loaded).not.toContain('tmdExam');
      expect(loaded).not.toContain('perioChart');
      expect(loaded.length).toBeLessThan(10);

      const shade = eff.effectiveTool(sp, 'shade')!;
      expect(shade).toBeDefined();
      expect(shade).not.toBe(reg.toolOf('shade')); // built for this template revision, from the shared tool
      expect(shade.schema!.sections.at(-1)!.fields.map((f) => f.key)).toEqual(['cf_aaaa1111']);
      expect(reg.toolOf('shade')!.schema!.sections.at(-1)!.id).not.toBe(shade.schema!.sections.at(-1)!.id); // the shared schema is untouched
      expect(eff.toolHasData(sp, 'shade', { cf_aaaa1111: 'x' })).toBe(true);
      expect(eff.effectiveTool(sp, 'shade')).toBe(shade); // once per revision

      // a case that holds data for a tool the template does not list loads that tool too
      expect(reg.caseToolIds({ widgets: { tmdExam: {} } }, sp.widgets)).toContain('tmdExam');
    } finally {
      delete (globalThis as { __LAZY_TOOLS__?: boolean }).__LAZY_TOOLS__;
      vi.resetModules();
    }
  }, 60_000);
});
