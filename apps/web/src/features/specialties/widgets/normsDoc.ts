/** Writes docs/clinical-norms.md from the norm files, so the document the owner signs off is always exactly what the app uses. */
import { CEPH_STANDARD, CLINICAL_NORMS, CONFIRM_LIST, NORM_REVIEW_NOTES, type NormRow, type NormWidget } from './norms';

/** The widgets in the order of the document, with their titles. */
export const NORM_WIDGETS: readonly { id: NormWidget; title: string }[] = [
  { id: 'ceph', title: 'Cephalometric analysis (`ceph`)' },
  { id: 'orthoAnalysis', title: 'Orthodontic analysis (`orthoAnalysis`)' },
  { id: 'perioChart', title: 'Periodontal chart (`perioChart`)' },
  { id: 'implantSite', title: 'Implant site record (`implantSite`)' },
  { id: 'canals', title: 'Root canal record (`canals`)' },
  { id: 'shade', title: 'Shade guide (`shade`)' },
  { id: 'medicalRisk', title: 'Medical risk (`medicalRisk`)' },
  { id: 'pedoRisk', title: 'Children’s risk (`pedoRisk`)' },
  { id: 'smileDesign', title: 'Smile design (`smileDesign`)' },
  { id: 'tmdExam', title: 'Jaw joint exam (`tmdExam`)' },
  { id: 'sleepScreen', title: 'Sleep screening (`sleepScreen`)' },
];

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

function rulesCell(r: NormRow): string {
  if (!r.rules.length) return '—';
  return r.rules.map((x) => `${cell(x.when || '—')} → **${cell(x.text)}**${x.status ? ` (${x.status})` : ''}`).join('<br>');
}
const chipsCell = (r: NormRow) => {
  const chips = [...new Set(r.rules.flatMap((x) => x.chips))];
  return chips.length ? chips.map(cell).join('<br>') : '—';
};

/** Review notes of one row: the widget-specific note first (`widget.key`), else the plain key. */
const noteFor = (r: NormRow): string | undefined => NORM_REVIEW_NOTES[`${r.widget}.${r.key}`] ?? NORM_REVIEW_NOTES[r.key];

export function renderNormsMarkdown(): string {
  const out: string[] = [];
  out.push('# Clinical norms and wording: for the owner’s review', '');
  out.push('> **Status: NOT YET SIGNED OFF.** This file lists every number and every sentence the clinical widgets use to describe a reading. It is generated from `apps/web/src/features/specialties/widgets/norms*.ts` (a test fails if the two drift apart). Please read it as a dentist, mark anything you disagree with, and the numbers will be changed in those files.', '');
  out.push('## How the app uses these values', '');
  out.push(
    '- **Normal** is either `mean ± 1 SD` or a `low to high` range. A reading outside it is shown as **High** or **Low**; more than 2 SD (or more than one extra range-width) outside is shown as **marked**.',
    '- **Rules** are tried top to bottom, the first that fits gives the wording. “below / above” means below or above the normal range. The status in brackets overrides the normal/high/low the range would give.',
    '- **Suggested chips** are only offered, never added by themselves. A chip is added to the problem list column, plan row or key findings named in it, and only if the specialty has that column or row.',
    '- **Quiet prompts** (for example “MB2 not recorded: confirm”) appear only in the form to help you finish a record. They are never written on a slide or the web page.',
    '- All values are for **adults** unless stated. Clinical terms stay in English in the Arabic version (your decision); the sentences around them are Arabic.',
    '- Where authorities differ the most widely taught value is used, and the difference is written in the review note.',
    '- The app **describes** the numbers; it does not diagnose. Where a classification needs information the form does not hold (a periodontal grade, for example), it says so instead of guessing.',
    '',
  );
  out.push(`Cephalometric standard: ${CEPH_STANDARD.en}.`, '');

  if (CONFIRM_LIST.length) {
    out.push('## Please confirm these first', '');
    out.push('These values or rules are rules of thumb, differ between authors, or are conventions of this app rather than published limits. Each is also marked “Please confirm” in its table below.', '');
    out.push('| Widget | Item | Question |', '|---|---|---|');
    for (const c of CONFIRM_LIST) out.push(`| ${cell(NORM_WIDGETS.find((w) => w.id === c.widget)?.title ?? c.widget)} | ${cell(c.item)} | ${cell(c.question)} |`);
    out.push('');
  }

  for (const w of NORM_WIDGETS) {
    const rows = CLINICAL_NORMS.filter((r) => r.widget === w.id);
    if (!rows.length) continue;
    out.push(`## ${w.title}`, '');
    out.push('| Measure | Unit | Normal | How a reading is worded | Suggested chips | Source | Review note |', '|---|---|---|---|---|---|---|');
    for (const r of rows) {
      const own = noteFor(r);
      const notes = [...r.notes, ...(own ? [own] : [])];
      out.push(`| ${cell(r.measure)} | ${cell(r.unit) || '—'} | ${cell(r.normal) || '—'} | ${rulesCell(r)} | ${chipsCell(r)} | ${cell(r.source) || '—'} | ${notes.length ? notes.map(cell).join('<br>') : '—'} |`);
    }
    out.push('');
  }
  const present = NORM_WIDGETS.filter((w) => CLINICAL_NORMS.some((r) => r.widget === w.id));
  out.push('## Sign-off', '');
  out.push('| Widget | Approved as written | Changes wanted |', '|---|---|---|', ...present.map((w) => `| ${w.title.replace(/ \(`.*$/, '')} | ☐ | |`), '');
  out.push('Signed: ____________________   Date: ______________', '');
  return out.join('\n');
}
