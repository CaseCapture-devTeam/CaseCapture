// Write docs/tooth-options-review.md: every option of the two tooth charts (what is found today, what is planned) with its English and
// Arabic names and its mark, indented by level, for the owner to review.
//
//   node --import tsx scripts/toothOptionsDoc.mjs            writes the file
//   node --import tsx scripts/toothOptionsDoc.mjs --check    writes nothing; exits 1 when the file is out of date with the built-in tree
//
// (`--import tsx` is only there so node can read the TypeScript source of the tree; tsx is already a dependency of the API. It works the
// same on Windows, macOS and Linux.) Run it again after apps/web/src/features/specialties/widgets/teeth/builtinTree.ts (or builtinRoots.ts)
// changes, and commit the result.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const say = (msg) => process.stdout.write(`${msg}\n`);
const warn = (msg) => process.stderr.write(`${msg}\n`);
const OUT = path.join(ROOT, 'docs', 'tooth-options-review.md');
const TEETH = path.join(ROOT, 'apps', 'web', 'src', 'features', 'specialties', 'widgets', 'teeth');

let tree;
try {
  ({ BUILTIN_TREE: tree } = await import(pathToFileURL(path.join(TEETH, 'builtinTree.ts')).href));
} catch (e) {
  warn('Could not read the TypeScript sources. Run this with:  node --import tsx scripts/toothOptionsDoc.mjs');
  warn(e instanceof Error ? e.message : e);
  process.exit(2);
}

/** A table cell / inline text: no line breaks, and a pipe or backtick cannot break the line. */
const text = (s) => String(s).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
/** The Arabic name wrapped so a right-to-left run does not pull the neighbouring text around in a markdown viewer. */
const ar = (s) => `<span dir="rtl">${text(s)}</span>`;

const markText = (node, depth) => {
  if (!node.mark) return depth === 1 ? 'like its main option' : 'like the option above';
  const colour = node.mark.color ? `, ${node.mark.color}` : '';
  return 'badge' in node.mark ? `letters “${node.mark.badge}”${colour}` : `${node.mark.shape}${colour}`;
};

const countOf = (nodes) => nodes.reduce((n, o) => n + 1 + countOf(o.children ?? []), 0);

function lines(nodes, depth = 0) {
  const out = [];
  for (const n of nodes) {
    const pad = '  '.repeat(depth);
    const short = n.short && (n.short.en.toLowerCase() !== n.label.en.toLowerCase() || n.short.ar !== n.label.ar) ? ` · in a path: ${text(n.short.en)} / ${ar(n.short.ar)}` : '';
    const plain = n.plain ? ` · on its own: ${text(n.plain.en)} / ${ar(n.plain.ar)}` : '';
    out.push(`${pad}- \`${n.id}\` · ${text(n.label.en)} · ${ar(n.label.ar)} · mark: ${markText(n, depth)}${short}${plain}`);
    out.push(...lines(n.children ?? [], depth + 1));
  }
  return out;
}

const firstTable = (side) => {
  const rows = Object.entries(tree.firstBySpecialty)
    .filter(([, v]) => v[side])
    .map(([sp, v]) => `| ${sp} | ${v[side].map((id) => `\`${id}\``).join(', ')} |`);
  return ['| Specialty | Shown first (then the rest, in the order of the tree) |', '| --- | --- |', ...rows];
};

const findingCount = countOf(tree.findings);
const planCount = countOf(tree.plan);

const head = `# Tooth chart options: review list

The two tooth charts of a case (the one that records what is in the mouth today, and the one that plans the treatment) choose from lists of options. Each list is a tree: a main option such as "Extraction" can have sub-options ("simple", "surgical", and under "surgical": "with cyst removal"), up to three levels. This file lists every option the app ships with, so you can read it the way a dentist will see it.

## How to read it

- Each line is one option: its code (the id stored inside saved cases; it never changes), its English name, its Arabic name, and its mark (the small picture drawn on the tooth).
- A level of indentation is one level of sub-option. Pick the main option, then a kind, then (sometimes) a more exact kind. Several sub-options of one main option can be ticked on the same tooth (caries on the mesial AND the distal surface), but a tooth never holds an option together with its own main option or its own sub-option: choosing "Just Extraction" clears the kinds below it, and choosing a kind clears the bare main option.
- "like its main option" (or "like the option above") means the sub-option is drawn exactly like it, so pictures of older cases do not change. A dentist can give an option of their own a different mark later.
- "in a path" is the short name used inside a line such as "Extraction · surgical · with cyst" (the summary table, the chart legend and the plan chips); it is shown only where it is more than the full name written in small letters.
- "on its own" is how a finding is named where it stands alone (the problem list, the key findings, the Records summary), when the path would read oddly ("Calculus" instead of "Pocket · calculus"). An option without it reads as its path.
- Caries-risk (DMFT) count: "M" means a tooth lost to decay. "Missing" and "Missing · extracted" count as M; "Congenitally missing" and "Not erupted yet" are not counted at all (not as M, D or F).
- The 13 findings and the 21 planned items at the top level are the ones that have always been in the app: their codes, names and marks are unchanged.

## How to review

1. Read the English and Arabic names: are they the words a dentist uses, in both languages? Is anything missing from a branch, or in the wrong place?
2. Write your change next to the line (or tell me the code and the new words). Each branch is one short block in \`apps/web/src/features/specialties/widgets/teeth/builtinTree.ts\`, and this list is rebuilt from it.
3. Arabic follows the words the charts already used (for example caries تسوس, restoration حشوة, crown تاج, implant زرعة, extraction خلع, mobile متحرك).

## Counts

${findingCount} findings options (${tree.findings.length} main) and ${planCount} planned options (${tree.plan.length} main).

To rebuild this file after the tree changes: \`node --import tsx scripts/toothOptionsDoc.mjs\` (from the repo root).

`;

const body = [
  '## Findings (what is in the mouth today)',
  '',
  ...lines(tree.findings),
  '',
  '### Findings shown first, per specialty',
  '',
  ...firstTable('findings'),
  '',
  '## Plan (what the dentist plans to do)',
  '',
  ...lines(tree.plan),
  '',
  '### Planned options shown first, per specialty',
  '',
  ...firstTable('plan'),
  '',
].join('\n');

const out = `${head}${body}`.replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';

if (process.argv.includes('--check')) {
  let current = '';
  try {
    current = readFileSync(OUT, 'utf8');
  } catch {
    /* missing file counts as out of date */
  }
  if (current.replace(/\r\n/g, '\n') !== out) {
    warn('docs/tooth-options-review.md is out of date. Run:  node --import tsx scripts/toothOptionsDoc.mjs');
    process.exit(1);
  }
  say(`docs/tooth-options-review.md is up to date (${findingCount} findings options, ${planCount} planned options).`);
} else {
  writeFileSync(OUT, out, 'utf8');
  say(`Wrote docs/tooth-options-review.md: ${findingCount} findings options and ${planCount} planned options.`);
}
