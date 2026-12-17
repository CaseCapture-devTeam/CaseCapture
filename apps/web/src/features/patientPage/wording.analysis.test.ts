import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_SPECIALTY_ITEMS, plainShort, shortened, SHORT_NAME_MAX } from '@casecapture/shared';
import { CEPH_SCHEMA } from '@/features/specialties/widgets/tools/ceph.tool';
import { ORTHO_SCHEMA } from '@/features/specialties/widgets/tools/orthoAnalysis.tool';
import { loadWordingOf } from './build';
import { chipShortName, chipTwin, type PageWording } from './wording';

/**
 * Every problem the cephalometric and orthodontic analyses can suggest is a chip the patient page names ("for <problem>", "What we found"): it must have plain words and a short name in BOTH
 * languages, so an Arabic page never falls back to the English chip. The chips are found two ways, so a new one cannot slip in: by walking the tools' schemas, and by reading the tool files for `problem(..., 'text')`.
 */
const TOOL_FILES = ['ceph.tool.tsx', 'orthoAnalysis.tool.ts', 'incisorBands.ts', 'orthoSpace.ts'];
const toolSource = (file: string) => readFileSync(resolve(__dirname, '../specialties/widgets/tools', file), 'utf8');

function walk(v: unknown, out: Set<string>, seen = new Set<unknown>()): void {
  if (!v || typeof v !== 'object' || seen.has(v)) return;
  seen.add(v);
  const o = v as Record<string, unknown>;
  if (o.target === 'problem' && typeof o.text === 'string') out.add(o.text);
  for (const x of Object.values(o)) walk(x, out, seen);
}

function toolChips(): string[] {
  const out = new Set<string>();
  walk(CEPH_SCHEMA, out);
  walk(ORTHO_SCHEMA, out);
  const literal = /problem\(\s*[^,()]+(?:\([^)]*\))?[^,()]*,\s*'([^']+)'\s*\)/g;
  for (const f of TOOL_FILES) for (const m of toolSource(f).matchAll(literal)) out.add(m[1]!);
  return [...out].sort();
}

let wording: PageWording | null = null;
beforeAll(async () => {
  wording = await loadWordingOf('ortho', ['ortho']);
});

describe('the problems the ceph and orthodontic analyses suggest', () => {
  it('finds a believable number of them (so the scan is not empty)', () => {
    expect(toolChips().length).toBeGreaterThanOrEqual(30);
  });

  it('every one has plain words in English and in Arabic, and a short name in both', () => {
    for (const chip of toolChips()) {
      for (const lang of ['en', 'ar'] as const) {
        const twin = chipTwin(wording, 'ortho', chip, lang);
        expect(twin, `${chip} has no ${lang} words`).toBeTruthy();
        expect(twin!.length, `${chip} ${lang} words are long`).toBeLessThanOrEqual(90);
        const short = plainShort(chip, lang);
        expect(short, `${chip} has no ${lang} short name`).toBeTruthy();
        expect(short!.length, `${chip} ${lang} short name is long`).toBeLessThanOrEqual(40);
        expect(chipShortName(wording, 'ortho', chip, lang)).toBe(short);
      }
      expect(plainShort(chip, 'ar')!, `${chip} Arabic short name has Latin letters`).not.toMatch(/[A-Za-z]/);
      expect(chipTwin(wording, 'ortho', chip, 'ar')!, `${chip} Arabic words have Latin letters`).not.toMatch(/[A-Za-z]/);
    }
  });

  it('every preset of the orthodontic problem list has a short name in both languages too', () => {
    const presets = DEFAULT_SPECIALTY_ITEMS.ortho!.problem.flatMap((c) => c.presets);
    expect(presets.length).toBeGreaterThan(30);
    for (const chip of presets) {
      for (const lang of ['en', 'ar'] as const) {
        const short = plainShort(chip, lang);
        expect(short, `${chip} has no ${lang} short name`).toBeTruthy();
        expect(short!.length).toBeLessThanOrEqual(40);
      }
    }
  });
});

describe('a short name from a sentence, for a problem with none of its own', () => {
  it('stops where the sentence starts to explain, in English and in Arabic', () => {
    expect(shortened('Your lower jaw is flatter, which tends to give a shorter face')).toBe('Your lower jaw is flatter');
    expect(shortened('الفك السفلي أقل انحدارًا، وهذا يميل إلى قِصَر الوجه')).toBe('الفك السفلي أقل انحدارًا');
  });
  it('keeps a short sentence whole, and cuts a long one at a word with an ellipsis', () => {
    expect(shortened('Gaps between teeth')).toBe('Gaps between teeth');
    expect(shortened('Seen from the side, your face curves outwards')).toBe('Seen from the side, your face curves outwards');
    const long = shortened('A very long description of a problem that goes on and on without any pause at all');
    expect(long.length).toBeLessThanOrEqual(SHORT_NAME_MAX + 1);
    expect(long.endsWith('…')).toBe(true);
  });
});
