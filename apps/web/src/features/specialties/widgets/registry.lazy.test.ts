import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

/**
 * The registry loads a tool only when a case needs it (the editor chunk used to carry all 27 tools: 472 kB). These tests keep it that
 * way: the lazy behaviour itself, and a scan that nothing in the app imports a tool file statically (which would pull it, and all
 * it imports, back into the main chunks).
 */
describe('tools load on demand', () => {
  it('a case loads its own tools, and the tools they read, and nothing else', async () => {
    (globalThis as { __LAZY_TOOLS__?: boolean }).__LAZY_TOOLS__ = true;
    vi.resetModules();
    try {
      const reg = await import('./registry');
      expect(reg.TOOLS).toHaveLength(0);
      expect(reg.toolOf('ceph')).toBeUndefined();
      expect(reg.TOOL_IDS.length).toBeGreaterThanOrEqual(27); // the ids are known without loading anything
      expect(reg.toolsLoaded(['shade'])).toBe(false);

      // case complexity reads values of the cephalometric table (and others), so asking for it loads those too
      await reg.ensureCaseTools({ widgets: { shade: { formatVersion: 1 } } }, ['caseComplexity']);
      const loaded = reg.TOOLS.map((t) => t.id);
      expect(loaded).toEqual(expect.arrayContaining(['caseComplexity', 'ceph', 'shade']));
      expect(loaded.length).toBeLessThan(8);
      expect(reg.toolOf('ceph')?.def).toBe(reg.WIDGET_DEFS.ceph);
      expect(reg.toolsLoaded(['shade', 'ceph'])).toBe(true);
      expect(reg.toolOf('tmdExam')).toBeUndefined();

      // asking again, or for an unknown id, costs nothing and changes nothing
      await reg.ensureTools(['ceph', 'nonsense', 'constructor']);
      expect(reg.TOOLS.map((t) => t.id)).toEqual(loaded);
      expect(reg.toolOf('constructor')).toBeUndefined();
    } finally {
      delete (globalThis as { __LAZY_TOOLS__?: boolean }).__LAZY_TOOLS__;
      vi.resetModules();
    }
  }, 60_000);

  it('the tool ids of the registry are the file names, and the catalogue agrees', async () => {
    const { TOOL_IDS, TOOLS } = await import('./registry');
    for (const t of TOOLS) expect(TOOL_IDS, t.id).toContain(t.id);
    expect(TOOLS.map((t) => t.id)).toEqual([...TOOL_IDS]); // every tool loaded: file name = id for all of them
  }, 30_000);
});

/** Every non-test source file of the app. */
function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.(test|testkit)\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

describe('nothing pulls the tools back into the main chunks', () => {
  const root = join(__dirname, '..', '..', '..'); // apps/web/src
  const files = sources(root);

  it('the registry reads the tool files lazily', () => {
    const text = readFileSync(join(__dirname, 'registry.ts'), 'utf8');
    expect(text).toMatch(/import\.meta\.glob/);
    expect(text, 'registry.ts must not load the tool files eagerly').not.toMatch(/eager:\s*true/);
  });

  it('only the schema editors of the tools themselves import a tool file statically', () => {
    // These load lazily with the forms (or the review document), so a static import there does not reach the main chunks.
    const allowed = new Set(['features/specialties/widgets/schemas.ts', 'features/specialties/widgets/CephEditor.tsx', 'features/specialties/widgets/CephReadDialog.tsx', 'features/photos/cephParse.ts', 'features/photos/ceph/model.ts', 'features/photos/ceph/norms.ts']);
    const offenders: string[] = [];
    for (const f of files) {
      const rel = relative(root, f).replace(/\\/g, '/');
      if (rel.startsWith('features/specialties/widgets/tools/')) continue; // tools may use each other
      const text = readFileSync(f, 'utf8');
      if (/(?:from|import\()\s*['"][^'"]*\/tools\/[A-Za-z0-9]+\.tool['"]/.test(text) && !allowed.has(rel)) offenders.push(rel);
    }
    expect(offenders, 'import a tool through registry.ensureTools, not by file').toEqual([]);
  }, 30_000);

  it('the app never reads the owner’s review text, so the production build can leave it out of the tool chunks (vite.stripClinicalDocs.ts)', () => {
    const readers: string[] = [];
    for (const f of files) {
      const rel = relative(root, f).replace(/\\/g, '/');
      // the review document and its helpers are the only readers; a tool file only declares the text
      if (/(^|\/)(norms[^/]*|normsKit|normsDoc)\.ts$/.test(rel) || rel.includes('widgets/tools/')) continue;
      if (/\.docRules\b|\.norms\b|\bdocRules\s*[,:)]/.test(readFileSync(f, 'utf8'))) readers.push(rel);
    }
    // the type declarations name these properties; they are not reads
    expect(readers.filter((r) => !/\/(schema|tool)\.ts$/.test(r))).toEqual([]);
  }, 30_000);

  it('the case store (main chunk) does not import the registry statically', () => {
    for (const rel of ['app/stores.ts']) {
      const text = readFileSync(join(root, rel), 'utf8');
      expect(text, rel).not.toMatch(/^import .* from '@\/features\/specialties\/widgets\/(registry|defs)'/m);
    }
  }, 30_000);
});
