// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { arFull as ar, enFull as en } from '@/test/fullText';
import { AUDIT_ACTIONS, actionKey } from './labels';

/**
 * The Owner Console shows every staff action in plain words. This test reads the SERVER's source and collects every audit action id it writes,
 * so a new action without a sentence (English and Arabic) fails here, whatever else changed.
 * (Ids that reach the helper through a variable are covered by the helper's own type: it only accepts ids from the shared list, and that list is checked below.)
 */

const API_SRC = fileURLToPath(new URL('../../../../api/src', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return full.endsWith('.ts') && !full.endsWith('.test.ts') ? [full] : [];
  });
}

/** The arguments of the call that opens just after `from` (balanced brackets, string-aware). */
function callArgs(src: string, from: number): string[] {
  const args: string[] = [];
  let depth = 1;
  let cur = '';
  let quote: string | null = null;
  for (let i = from; i < src.length && depth > 0; i++) {
    const ch = src[i]!;
    if (quote) {
      cur += ch;
      if (ch === '\\') cur += src[++i] ?? '';
      else if (ch === quote) quote = null;
    } else if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      cur += ch;
    } else if (ch === '(' || ch === '[' || ch === '{') {
      depth++;
      cur += ch;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      depth--;
      if (depth > 0) cur += ch;
    } else if (ch === ',' && depth === 1) {
      args.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  return args;
}

const ID = /^[a-z_]+(\.[a-z_]+)+$/;

function writtenActions(): { ids: Set<string>; calls: number } {
  const ids = new Set<string>();
  let calls = 0;
  for (const file of sourceFiles(API_SRC)) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\baudit(?:Stmt)?\(/g)) {
      if (/function\s+$/.test(src.slice(Math.max(0, m.index! - 20), m.index))) continue; // the helper's own declaration
      const third = callArgs(src, m.index! + m[0].length)[2];
      if (third === undefined) continue;
      calls++;
      for (const lit of third.matchAll(/'([^'\\]*)'|"([^"\\]*)"/g)) {
        const id = lit[1] ?? lit[2] ?? '';
        if (ID.test(id)) ids.add(id);
      }
    }
    // The one place that writes a row with raw SQL.
    for (const m of src.matchAll(/insert into admin_audit_log[\s\S]*?'([a-z_]+(?:\.[a-z_]+)+)'/g)) ids.add(m[1]!);
  }
  return { ids, calls };
}

const get = (tree: unknown, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), tree);

describe('every audit action the server writes has a plain label', () => {
  const { ids, calls } = writtenActions();

  it('the scan really finds the server calls (so it cannot pass by finding nothing)', () => {
    expect(calls).toBeGreaterThan(50);
    expect(ids.size).toBeGreaterThan(50);
  });

  it('each id is in the shared list and has an English and an Arabic sentence', () => {
    const problems: string[] = [];
    for (const id of [...ids].sort()) {
      if (!AUDIT_ACTIONS.includes(id)) problems.push(`${id}: missing from AUDIT_ACTION_IDS (packages/shared/src/auditActions.ts)`);
      for (const [lang, tree] of [['en', en], ['ar', ar]] as const) {
        if (typeof get(tree, `console.auditActions.${actionKey(id)}`) !== 'string') problems.push(`${id}: no ${lang} label (console.auditActions.${actionKey(id)})`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('every id in the shared list has a label too (the list feeds the audit-log filter)', () => {
    const problems = AUDIT_ACTIONS.filter((id) => ['en', 'ar'].some((_, i) => typeof get(i === 0 ? en : ar, `console.auditActions.${actionKey(id)}`) !== 'string'));
    expect(problems).toEqual([]);
  });

  it('a label is a real sentence, not the raw id', () => {
    for (const id of AUDIT_ACTIONS) {
      const label = get(en, `console.auditActions.${actionKey(id)}`) as string;
      expect(label, id).not.toBe(id);
      expect(label.length, id).toBeGreaterThan(8);
    }
  });
});
