import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The payment screenshot is read by an AI service on the server now. Nothing the checkout pulls in may reach the on-device reader (tesseract) any more: it would
 * be dead weight in the app and a way to bring the old, forgeable reading back by accident. The graph is walked from the source text (type-only imports are not
 * edges: they are erased when the app is built).
 */

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const EXTENSIONS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];

function resolve(from: string, spec: string): string | null {
  const base = spec.startsWith('@/') ? path.join(SRC, spec.slice(2)) : spec.startsWith('.') ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  for (const ext of EXTENSIONS) {
    const candidate = base + ext;
    if (existsSync(candidate) && statSync(candidate).isFile() && /\.(ts|tsx)$/.test(candidate)) return candidate;
  }
  return null;
}

/** Every module specifier a file imports for real (`import x from`, `import 'x'`, `export ... from`, `import('x')`), without `import type`. */
function specifiers(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const out: string[] = [];
  for (const m of text.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^'"\n;]*?\s+from\s+['"]([^'"]+)['"]/gm)) out.push(m[1]!);
  for (const m of text.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm)) out.push(m[1]!);
  for (const m of text.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push(m[1]!);
  return out;
}

function graphOf(entry: string): { files: Set<string>; packages: Set<string> } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    for (const spec of specifiers(file)) {
      const next = resolve(file, spec);
      if (next) queue.push(next);
      else if (!spec.startsWith('.') && !spec.startsWith('@/')) packages.add(spec);
    }
  }
  return { files, packages };
}

describe('the checkout does not pull in the on-device screenshot reader', () => {
  const entry = path.join(SRC, 'features/billing/CheckoutDialog.tsx');
  const { files, packages } = graphOf(entry);
  const rel = [...files].map((f) => path.relative(SRC, f).replace(/\\/g, '/'));

  it('walks a real graph (the walk itself works)', () => {
    expect(rel).toContain('features/billing/CheckoutDialog.tsx');
    expect(rel).toContain('features/billing/logic.ts');
    expect(rel.length).toBeGreaterThan(5);
  });

  it('never reaches features/reader/engine (tesseract), nor the old on-device receipt reader', () => {
    // (the app's translations pull in the reader's wording file, which is only text; the engine and the code are what must stay out)
    expect(rel.filter((f) => f.startsWith('features/reader/') && f !== 'features/reader/i18n.ts')).toEqual([]);
    expect(rel).not.toContain('features/reader/engine.ts');
    expect(rel).not.toContain('features/billing/receiptRead.ts');
    expect(rel).not.toContain('features/billing/receiptMerge.ts');
    expect([...packages].filter((p) => /tesseract/i.test(p))).toEqual([]);
  });

  it('the old on-device receipt reader is gone for good (nobody can wire it back by accident)', () => {
    expect(existsSync(path.join(SRC, 'features/billing/receiptRead.ts'))).toBe(false);
    expect(existsSync(path.join(SRC, 'features/billing/receiptMerge.ts'))).toBe(false);
  });

  it('the check would notice: a module that uses the text engine does reach tesseract', () => {
    // The generic text reader (patient details, cephalometric values) still exists and does load the engine: the walk must see that.
    const reader = graphOf(path.join(SRC, 'features/reader/read.ts'));
    const readerRel = [...reader.files].map((f) => path.relative(SRC, f).replace(/\\/g, '/'));
    expect(readerRel).toContain('features/reader/engine.ts');
    expect([...reader.packages].some((p) => /tesseract/i.test(p))).toBe(true);
  });
});
