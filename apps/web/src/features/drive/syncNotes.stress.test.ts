// @vitest-environment node
import { writeFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { buildSampleCase } from '@/features/sample/build';
import { loadRecipe } from '@/features/sample/recipes';
import { World, defaultOptions, heavyCase, oracle, type WorldOptions, type WorldResult } from '@/features/syncnotes/rig';
import { canonicalCase } from '@/features/syncnotes/digest';

/**
 * THE STRESS TEST OF CHANGE NOTES (docs/sync-notes-stress-report.md).
 *
 * Three devices of one dentist, the real `NotesDevice` on each (the rules, the clock, the vector, the fingerprint), a simulated live line and a simulated Google Drive (catch-up
 * segments), and an ORACLE that works out what the case must be from all the notes ever made by a different and much simpler program. Every scenario makes random edits of every kind a
 * dentist makes (ticks and un-ticks, steps added, removed and moved, typed words, findings, plan rows and values, reasons, added stages, tooth charts, numbers, tags, photo links, undo and
 * redo) while something goes wrong:
 *
 *   lost / repeated / late messages, clocks wrong by 10 minutes, a device off for a whole day, removals of every kind mixed with edits, an 80 KB case, two devices changing the same point
 *   in the same millisecond, undo and redo, the app closed in the middle of a save (and in the middle of taking a note), the whole case in the trash and back, deleted for good.
 *
 * PASS = at the end every device holds the same case, equal to the oracle's; no tick is lost (the newest mark of every step is on every device); nothing removed has come back; no list holds a
 * member twice; every device has applied every note of every other device; and the fingerprint check never complained.
 *
 * Size: a normal run is 3 devices x 300 edits per scenario (a few seconds each). `CC_STRESS=1` runs the heavy version: 3 devices x 5,000 edits. `CC_STRESS_OUT=<file.json>` writes the numbers.
 */

const HEAVY = process.env.CC_STRESS === '1';
const PER_DEVICE = Number(process.env.CC_STRESS_EDITS) || (HEAVY ? 5_000 : 300);
const DEVICES = 3;
const EDITS = PER_DEVICE * DEVICES;
const MIN = 600_000; // ten minutes
vi.setConfig({ testTimeout: 3_600_000 });

interface Scenario {
  name: string;
  /** What the scenario does, in plain words (the report uses it). */
  what: string;
  over: Partial<WorldOptions>;
  seeds: number;
}

const chaos: Partial<WorldOptions> = {
  lose: 0.15,
  dup: 0.2,
  maxLatencyMs: 20_000,
  skewMs: [0, MIN, -MIN],
  offline: { device: 1, from: Math.floor(EDITS * 0.25), to: Math.floor(EDITS * 0.7), days: 1 },
  crash: 0.02,
  crashOnReceive: 0.02,
  sameMs: 0.05,
  undo: 0.06,
  trash: 0.02,
  removalBias: 2,
  coalesce: 0.3,
  secondCase: true,
  driveFail: 0.05,
  diagnosis: 3,
};

const SCENARIOS: Scenario[] = [
  { name: 'clean', what: 'a perfect line, random edits on three devices', over: {}, seeds: 1 },
  { name: 'lost', what: '15 % of the messages never arrive', over: { lose: 0.15 }, seeds: 1 },
  { name: 'repeated', what: '30 % of the messages arrive twice', over: { dup: 0.3 }, seeds: 1 },
  { name: 'late', what: 'messages arrive up to 30 seconds late, in any order', over: { maxLatencyMs: 30_000, dup: 0.1 }, seeds: 1 },
  { name: 'clocks', what: 'one clock 10 minutes fast, one 10 minutes slow', over: { skewMs: [0, MIN, -MIN], maxLatencyMs: 5_000 }, seeds: 1 },
  { name: 'off for a day', what: 'one device is off for a whole day, then comes back and catches up from Google Drive', over: { offline: { device: 2, from: Math.floor(EDITS * 0.25), to: Math.floor(EDITS * 0.7), days: 1 }, lose: 0.1 }, seeds: 1 },
  { name: 'removals', what: 'three times as many removals (steps, stages, plan rows, teeth) mixed with the edits', over: { removalBias: 3, lose: 0.1 }, seeds: 1 },
  { name: 'big case', what: 'a case of 80 KB (the samples are 8 to 22 KB)', over: { heavy: true, lose: 0.1, dup: 0.1 }, seeds: 1 },
  { name: 'same moment', what: 'two devices change the same point in the same millisecond', over: { sameMs: 0.2, skewMs: [0, 0, MIN] }, seeds: 1 },
  { name: 'undo and redo', what: '12 % of the actions are undo or redo', over: { undo: 0.12, lose: 0.1 }, seeds: 1 },
  { name: 'closed mid-save', what: 'the app is closed after the notes are written down and before the case is saved, and in the middle of taking a note', over: { crash: 0.03, crashOnReceive: 0.03, lose: 0.1 }, seeds: 1 },
  { name: 'trash', what: 'the whole case goes to the trash and comes back, a second case on two devices only', over: { trash: 0.05, secondCase: true }, seeds: 1 },
  { name: 'deleted for good', what: 'the case is deleted for good on one device while the others are still editing it', over: { deleteAt: Math.floor(EDITS / 2), trash: 0.03, lose: 0.2 }, seeds: 1 },
  { name: 'diagnosis rows', what: 'groups of teeth chosen together, split rows and photo links carried between keys (fields the whole-case merge owns) mixed with ordinary edits: notes must never carry them, and nothing else may suffer', over: { diagnosis: 10, lose: 0.1, dup: 0.1, removalBias: 2 }, seeds: 1 },
  { name: 'joined messages', what: 'half of the edits follow the previous one closely and go out in the same message', over: { coalesce: 0.5, lose: 0.1 }, seeds: 1 },
  { name: 'everything at once', what: 'all of the above together, and Google Drive fails one request in twenty', over: chaos, seeds: 3 },
];

let sample: Record<string, unknown> | null = null;
async function sampleCase(): Promise<Record<string, unknown>> {
  if (sample) return sample;
  const recipe = (await loadRecipe('ortho'))!;
  sample = (await buildSampleCase(recipe, { lang: 'en', now: Date.UTC(2026, 9, 14), untitled: (n) => `Stage ${n}` })) as unknown as Record<string, unknown>;
  return sample;
}

const report: Record<string, unknown> = { heavy: HEAVY, devices: DEVICES, editsPerDevice: PER_DEVICE, scenarios: [] as unknown[] };
const total = { runs: 0, passed: 0, edits: 0, notes: 0, frames: 0, lost: 0, repeated: 0, segmentsRead: 0, tickChecks: 0, removalChecks: 0, digestChecks: 0, digestMismatches: 0, crashes: 0 };

describe(`change notes under stress (${DEVICES} devices x ${PER_DEVICE} edits${HEAVY ? ', HEAVY' : ''})`, () => {
  for (const scenario of SCENARIOS) {
    it(`${scenario.name}: ${scenario.what}`, async () => {
      const base = await sampleCase();
      const results: WorldResult[] = [];
      for (let seed = 1; seed <= scenario.seeds; seed++) {
        const started = Date.now();
        const result = new World(base, defaultOptions({ seed: seed * 7919 + scenario.name.length, devices: DEVICES, edits: EDITS, ...scenario.over })).run();
        results.push(result);
        total.runs++;
        total.edits += EDITS;
        if (result.ok) total.passed++;
        total.notes += result.stats.notesMade ?? 0;
        total.frames += result.stats.framesSent ?? 0;
        total.lost += result.stats.framesLost ?? 0;
        total.repeated += result.stats.framesRepeated ?? 0;
        total.segmentsRead += result.stats.segmentsRead ?? 0;
        total.tickChecks += result.stats.tickChecks ?? 0;
        total.removalChecks += result.stats.removalChecks ?? 0;
        total.digestChecks += (result.stats.digestOk ?? 0) + (result.stats.digestMismatch ?? 0);
        total.digestMismatches += result.stats.digestMismatch ?? 0;
        total.crashes += result.stats.crashes ?? 0;
        (report.scenarios as unknown[]).push({ name: scenario.name, what: scenario.what, seed, ok: result.ok, ms: Date.now() - started, stats: result.stats, kinds: result.kinds, problems: result.problems.slice(0, 5) });
      }
      for (const [i, r] of results.entries()) expect(r.problems, `seed ${i + 1}`).toEqual([]);
      if (scenario.name === 'diagnosis rows') for (const r of results) expect(r.stats.uncoveredEdits ?? 0, 'the diagnosis-row edits were seen as changes notes do not carry').toBeGreaterThan(0);
    });
  }

  it('the judge can fail: with no delivery and no catch-up at the end the devices differ and it says so', async () => {
    const base = await sampleCase();
    const result = new World(base, defaultOptions({ seed: 3, devices: DEVICES, edits: 200, lose: 0.4, repair: false })).run();
    expect(result.ok).toBe(false);
    expect(result.problems.length).toBeGreaterThan(0);
  });

  it('the case built for the "big case" scenario really is about 80 KB or more', async () => {
    const base = await sampleCase();
    const text = JSON.stringify(heavyCase(base));
    expect(text.length).toBeGreaterThan(80_000);
    expect(JSON.stringify(base).length).toBeLessThan(25_000);
  });

  it('the oracle of nothing is the base case', async () => {
    const base = await sampleCase();
    expect(canonicalCase(oracle(base, [], 'C'))).toBe(canonicalCase(base));
  });

  it('writes the numbers for the report', () => {
    (report as { total?: unknown }).total = total;
    if (process.env.CC_STRESS_OUT) writeFileSync(process.env.CC_STRESS_OUT, JSON.stringify(report, null, 2));
    expect(total.passed).toBe(total.runs);
  });
});
