// Write docs/patient-wording-review.md: every preset chip with its plain-words twin for the patient, in English and Arabic, for the owner to review.
//
//   node --import tsx scripts/patientWordingDoc.mjs            writes the file
//   node --import tsx scripts/patientWordingDoc.mjs --check    writes nothing; exits 1 when the file is out of date with the wording
//
// (`--import tsx` is only there so node can read the TypeScript sources of packages/shared; tsx is already a dependency of the API. It works the
// same on Windows, macOS and Linux.) Run it again after the wording files in packages/shared/src/patientWording change, and commit the result.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const say = (msg) => process.stdout.write(`${msg}\n`);
const warn = (msg) => process.stderr.write(`${msg}\n`);
const OUT = path.join(ROOT, 'docs', 'patient-wording-review.md');
const shared = (file) => pathToFileURL(path.join(ROOT, 'packages', 'shared', 'src', file)).href;

let defaults;
let wording;
try {
  defaults = await import(shared('contentDefaults.ts'));
  wording = await import(shared('patientWording/index.ts'));
} catch (e) {
  warn('Could not read the TypeScript sources. Run this with:  node --import tsx scripts/patientWordingDoc.mjs');
  warn(e instanceof Error ? e.message : e);
  process.exit(2);
}
const { DEFAULT_SPECIALTY_ITEMS, DEFAULT_SPECIALTY_ORDER } = defaults;
const { loadPatientLabels, loadPatientWording, wordingKey, plainToothOption } = wording;
const roots = await import(pathToFileURL(path.join(ROOT, 'apps', 'web', 'src', 'features', 'specialties', 'widgets', 'teeth', 'builtinRoots.ts')).href);

/** A table cell: no line breaks, and a pipe is escaped so it cannot split the cell. */
const cell = (s) => String(s).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');

/** The three lists of a specialty as { title, rows: [{ chip, where }] } (a chip's column / row name says where it sits). */
function listsOf(sp) {
  const rows = (groups) => groups.flatMap((g) => g.presets.map((chip) => ({ chip, where: g.label })));
  return [
    { title: 'Problem list', rows: rows(sp.problem) },
    { title: 'Plan', rows: rows(sp.plan) },
    { title: 'Steps', rows: rows(sp.steps) },
  ];
}

const sections = [];
const counts = [];
let total = 0;
let labelTotal = 0;
for (const id of DEFAULT_SPECIALTY_ORDER) {
  const sp = DEFAULT_SPECIALTY_ITEMS[id];
  const map = await loadPatientWording(id);
  if (!map) throw new Error(`No patient wording for the specialty "${id}"`);
  const seen = new Set();
  const lines = [`## ${sp.name.en} / ${sp.name.ar}`, ''];
  const repeats = [];
  let n = 0;
  for (const list of listsOf(sp)) {
    const rows = [];
    for (const { chip, where } of list.rows) {
      const key = wordingKey(chip);
      if (seen.has(key)) {
        repeats.push(`${chip} (${list.title})`);
        continue;
      }
      seen.add(key);
      const words = map[key];
      if (!words) throw new Error(`Missing wording: ${id} / ${chip}`);
      rows.push(`| ${cell(chip)}${where ? `<br>_${cell(where)}_` : ''} | ${cell(words.en)} | ${cell(words.ar)} |`);
      n += 1;
    }
    if (rows.length === 0) continue;
    lines.push(`### ${list.title}`, '', '| Chip | English for the patient | Arabic for the patient |', '| --- | --- | --- |', ...rows, '');
  }
  // The names of the stages (steps columns) and of the plan rows: the patient reads these as the headings of the plan and of the journey.
  const labels = await loadPatientLabels(id);
  if (!labels) throw new Error(`No patient label wording for the specialty "${id}"`);
  const labelTable = (title, kind, list) => {
    const seenLabels = new Set();
    const rows = [];
    for (const label of list.map((x) => x.label).filter((l) => l.trim() !== '')) {
      const key = wordingKey(label);
      if (seenLabels.has(key)) continue;
      seenLabels.add(key);
      const words = labels[kind][key];
      if (!words) throw new Error(`Missing label wording: ${id} / ${label}`);
      rows.push(`| ${cell(label)} | ${cell(words.en)} | ${cell(words.ar)} |`);
    }
    labelTotal += rows.length;
    if (rows.length) lines.push(`### ${title}`, '', '| Name | English for the patient | Arabic for the patient |', '| --- | --- | --- |', ...rows, '');
  };
  labelTable('Stage names', 'stage', sp.steps);
  labelTable('Plan rows', 'planRow', sp.plan);
  if (repeats.length) lines.push(`_Also used again, with the same words as above: ${repeats.join(', ')}._`, '');
  sections.push(lines.join('\n'));
  counts.push({ name: sp.name.en, n });
  total += n;
}

// The tooth chart options: one friendly line per root, used on the "Your teeth" part of the patient page.
const toothTable = (title, side, list) => {
  const rows = list.map((d) => {
    const en = plainToothOption(side, d.id, 'en');
    const ar = plainToothOption(side, d.id, 'ar');
    if (!en || !ar) throw new Error(`Missing tooth option wording: ${side} / ${d.id}`);
    return `| ${cell(d.label.en)} | ${cell(en)} | ${cell(ar)} |`;
  });
  return [`### ${title}`, '', '| Option | English for the patient | Arabic for the patient |', '| --- | --- | --- |', ...rows, ''].join('\n');
};
const toothIntro = 'On the patient page, under "Your teeth", every tooth the treatment is about shows what was found on it and what is planned. Each option of the tooth charts has one friendly line here; a more detailed choice under it (for example "surgical") is added after the line, in its own short words. An option the dentist made themself has no line and shows its own name.';
sections.push(['## Tooth chart options', '', toothIntro, '', toothTable('What was found', 'findings', roots.TOOTH_STATUSES), toothTable('What is planned', 'plan', roots.PLAN_ITEMS)].join('\n'));

const head = `# Patient wording: review list

Every ready-made phrase (chip) a dentist can pick in the problem list, the treatment plan and the treatment steps has a plain-words twin that the patient sees on the page "Your treatment journey", in English and in Arabic. This file lists all of them, specialty by specialty, so you can read them the way a patient will.

## How to review

1. Read the two right-hand columns of each table. The left column is the chip exactly as the dentist sees it (in italics underneath: the column or plan row it sits in, because a chip like "Minimum" only makes sense there).
2. Ask yourself: would a patient understand this without asking me? Is it true to the chip, and kind? It must not promise results, mention prices, blame the patient, or hide that a tooth will be removed or that something is an operation.
3. Write your change next to the line (or tell me the chip and the new words). Small wording changes are easy: each specialty is one short file in \`packages/shared/src/patientWording/\`, and this list is rebuilt from those files.
4. The two tables "Stage names" and "Plan rows" of each specialty are the headings: the names of the treatment stages and the titles of the plan rows.
5. Where a chip has no twin (a phrase a dentist types freely), the patient simply sees the dentist's own words.

How the words are written: second person ("your teeth"), warm and neutral; at most 90 characters per language; no unexplained jargon. For children (Pedodontics) the words speak to the parent ("your child"). Arabic is simple Modern Standard Arabic, avoids gendered verbs, and uses 0-9 digits for tooth numbers. The same idea has the same words in every specialty (for example a crown is always "a cap (crown) that covers the tooth").

## Counts

${total} plain-words twins in total (one per distinct chip of each specialty, each in English and Arabic), plus ${labelTotal} names of stages and plan rows (the headings the patient reads above the chips):

| Specialty | Chips |
| --- | ---: |
${counts.map((c) => `| ${c.name} | ${c.n} |`).join('\n')}
| **Total** | **${total}** |

To rebuild this file after the wording changes: \`node --import tsx scripts/patientWordingDoc.mjs\` (from the repo root).

`;

const out = `${head}${sections.join('\n')}`.replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';

if (process.argv.includes('--check')) {
  let current = '';
  try {
    current = readFileSync(OUT, 'utf8');
  } catch {
    /* missing file counts as out of date */
  }
  if (current.replace(/\r\n/g, '\n') !== out) {
    warn('docs/patient-wording-review.md is out of date. Run:  node --import tsx scripts/patientWordingDoc.mjs');
    process.exit(1);
  }
  say(`docs/patient-wording-review.md is up to date (${total} entries).`);
} else {
  writeFileSync(OUT, out, 'utf8');
  say(`Wrote docs/patient-wording-review.md: ${total} entries in ${counts.length} specialties.`);
}
