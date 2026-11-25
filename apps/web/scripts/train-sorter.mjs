#!/usr/bin/env node
/**
 * Train and TEST the photo sorter's small brain from the numbers dentists saved ("Save sorter numbers" on the Photos page; never pictures).
 *
 *   node scripts/train-sorter.mjs <numbers.json> [more.json ...] [--out src/features/photos/sorter/brain.json] [--check]
 *
 * 1. Whole CASES are held back for the test (a case's photos look alike: testing on a case the brain trained on would flatter it).
 * 2. The brain is a softmax (multinomial logistic) model over the photo's fingerprint (64 numbers) + the sorter's measurements + the face check + the frame's shape.
 *    A few kilobytes of numbers, read instantly by the app.
 * 3. It is tested on the held-back cases: accuracy, every kind's own accuracy, the mix-ups, and the CONFIDENCE line: below it the app asks the dentist with one tap.
 *    The line is the lowest one at which the brain is "confidently wrong" on at most 1% of the photos.
 * 4. TRUST GATE: the brain is written only if, above its confidence line, it is right on at least 97% of the test photos and answers at least 70% of them by itself.
 *    `--check` only tests (for the automatic check on every update) and fails when the gate fails.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const files = args.filter((a) => !a.startsWith('--') && !args[args.indexOf(a) - 1]?.startsWith('--out'));
const outAt = args.indexOf('--out');
const out = outAt >= 0 ? args[outAt + 1] : 'src/features/photos/sorter/brain.json';
const checkOnly = args.includes('--check');
const GATE = { accuracy: 0.97, answered: 0.7, wrongMax: 0.01 };

if (!files.length) {
  console.error('Give the numbers file(s): node scripts/train-sorter.mjs casecapture-sorter-numbers-2026-11-26.json');
  process.exit(2);
}

// ---------------------------------------------------------------- read
let rows = [];
let caseBase = 0;
for (const f of files) {
  const data = JSON.parse(readFileSync(f, 'utf8'));
  const maxG = Math.max(0, ...data.rows.map((r) => r.g));
  rows.push(...data.rows.map((r) => ({ ...r, g: r.g + caseBase })));
  caseBase += maxG;
}
rows = rows.filter((r) => Array.isArray(r.embed) && r.embed.length === 64 && Array.isArray(r.stats));
const classes = [...new Set(rows.map((r) => r.label))].sort();
console.log(`${rows.length} photos, ${new Set(rows.map((r) => r.g)).size} cases, kinds: ${classes.map((c) => `${c} ${rows.filter((r) => r.label === c).length}`).join(', ')}`);

/** One photo as the brain reads it. */
const featuresOf = (r) => [...r.embed.map((v) => v / 127), ...r.stats, ...r.face, Math.log(Math.max(0.05, r.ar)), r.camera, r.gray];

// ---------------------------------------------------------------- split by case (seeded, so the same files give the same test)
let seed = 20261126;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const cases = [...new Set(rows.map((r) => r.g))].sort((a, b) => a - b);
for (let i = cases.length - 1; i > 0; i--) {
  const j = Math.floor(rand() * (i + 1));
  [cases[i], cases[j]] = [cases[j], cases[i]];
}
const testCases = new Set(cases.slice(0, Math.max(1, Math.round(cases.length * 0.25))));
const train = rows.filter((r) => !testCases.has(r.g));
const test = rows.filter((r) => testCases.has(r.g));

// ---------------------------------------------------------------- scale
const X0 = train.map(featuresOf);
const D = X0[0].length;
const mean = Array.from({ length: D }, (_, d) => X0.reduce((s, x) => s + x[d], 0) / X0.length);
const std = Array.from({ length: D }, (_, d) => Math.sqrt(X0.reduce((s, x) => s + (x[d] - mean[d]) ** 2, 0) / X0.length) || 1);
const scale = (x) => x.map((v, d) => (v - mean[d]) / std[d]);

// ---------------------------------------------------------------- train (softmax regression, L2, class-balanced, full-batch gradient descent)
const K = classes.length;
const W = Array.from({ length: K }, () => new Float64Array(D));
const b = new Float64Array(K);
const Xs = X0.map(scale);
const Y = train.map((r) => classes.indexOf(r.label));
const weightOf = classes.map((_, k) => train.length / (K * Math.max(1, Y.filter((y) => y === k).length)));
const softmax = (z) => {
  const m = Math.max(...z);
  const e = z.map((v) => Math.exp(v - m));
  const s = e.reduce((a, v) => a + v, 0);
  return e.map((v) => v / s);
};
const predict = (xs) => softmax(W.map((w, k) => w.reduce((s, v, d) => s + v * xs[d], b[k])));
const LR = 0.5, L2 = 0.003, EPOCHS = 600;
for (let ep = 0; ep < EPOCHS; ep++) {
  const gW = Array.from({ length: K }, () => new Float64Array(D));
  const gb = new Float64Array(K);
  let wsum = 0;
  for (let i = 0; i < Xs.length; i++) {
    const p = predict(Xs[i]);
    const w = weightOf[Y[i]];
    wsum += w;
    for (let k = 0; k < K; k++) {
      const g = (p[k] - (k === Y[i] ? 1 : 0)) * w;
      gb[k] += g;
      const row = gW[k];
      const x = Xs[i];
      for (let d = 0; d < D; d++) row[d] += g * x[d];
    }
  }
  for (let k = 0; k < K; k++) {
    b[k] -= (LR * gb[k]) / wsum;
    for (let d = 0; d < D; d++) W[k][d] -= LR * (gW[k][d] / wsum + L2 * W[k][d]);
  }
}

// ---------------------------------------------------------------- test on the held-back cases
const results = test.map((r) => {
  const p = predict(scale(featuresOf(r)));
  const k = p.indexOf(Math.max(...p));
  return { truth: r.label, guess: classes[k], conf: p[k] };
});
const acc = results.filter((x) => x.truth === x.guess).length / Math.max(1, results.length);
// the confidence line: the lowest at which "confidently wrong" stays at or under 1% of all test photos
let tau = 1;
for (const t of [...new Set(results.map((x) => x.conf))].sort((a, b) => a - b)) {
  const wrong = results.filter((x) => x.conf >= t && x.truth !== x.guess).length / Math.max(1, results.length);
  if (wrong <= GATE.wrongMax) {
    tau = t;
    break;
  }
}
const answered = results.filter((x) => x.conf >= tau);
const answeredRate = answered.length / Math.max(1, results.length);
const answeredAcc = answered.filter((x) => x.truth === x.guess).length / Math.max(1, answered.length);
const pct = (v) => `${(v * 100).toFixed(1)}%`;

console.log(`\nTEST on ${results.length} photos from ${testCases.size} cases the brain never saw`);
console.log(`  right overall: ${pct(acc)}`);
console.log(`  confidence line: ${tau.toFixed(3)}  ->  answers by itself: ${pct(answeredRate)}, right when it answers: ${pct(answeredAcc)}, the rest it asks you`);
console.log('  per kind (right / all):');
for (const c of classes) {
  const of = results.filter((x) => x.truth === c);
  if (of.length) console.log(`    ${c.padEnd(8)} ${of.filter((x) => x.guess === c).length} / ${of.length}`);
}
const mix = new Map();
for (const x of results) if (x.truth !== x.guess) mix.set(`${x.truth} -> ${x.guess}`, (mix.get(`${x.truth} -> ${x.guess}`) ?? 0) + 1);
if (mix.size) console.log(`  mix-ups: ${[...mix].map(([k, v]) => `${k} (${v})`).join(', ')}`);

const pass = answeredAcc >= GATE.accuracy && answeredRate >= GATE.answered;
console.log(`\nTRUST GATE (right >= ${pct(GATE.accuracy)} when answering, answers >= ${pct(GATE.answered)}): ${pass ? 'PASSED' : 'NOT PASSED'}`);
if (checkOnly) process.exit(pass ? 0 : 1);
if (!pass) {
  console.log('The brain is NOT written: more sorted cases are needed (especially of the kinds listed with mix-ups).');
  process.exit(1);
}
writeFileSync(
  out,
  JSON.stringify({
    version: 1,
    made: new Date().toISOString().slice(0, 10),
    classes,
    tau: Math.round(tau * 1000) / 1000,
    mean: mean.map((v) => +v.toFixed(5)),
    std: std.map((v) => +v.toFixed(5)),
    W: W.map((w) => Array.from(w, (v) => +v.toFixed(4))),
    b: Array.from(b, (v) => +v.toFixed(4)),
    report: { photos: rows.length, cases: cases.length, testPhotos: results.length, accuracy: +acc.toFixed(4), answered: +answeredRate.toFixed(4), answeredAccuracy: +answeredAcc.toFixed(4) },
  }),
);
console.log(`Brain written to ${out}`);
