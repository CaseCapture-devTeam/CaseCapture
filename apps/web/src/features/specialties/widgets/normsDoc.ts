/** Writes docs/clinical-norms.md from `norms.ts`, so the document the owner signs off is always exactly what the app uses. */
import { CEPH_STANDARD, CLINICAL_NORMS, NORM_REVIEW_NOTES, type NormRow } from './norms';

const WIDGET_TITLES: Record<NormRow['widget'], string> = {
  ceph: 'Cephalometric analysis (`ceph`)',
  orthoAnalysis: 'Orthodontic analysis (`orthoAnalysis`)',
};

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

function rulesCell(r: NormRow): string {
  if (!r.rules.length) return '—';
  return r.rules.map((x) => `${cell(x.when || '—')} → **${cell(x.text)}**${x.status ? ` (${x.status})` : ''}`).join('<br>');
}
const chipsCell = (r: NormRow) => {
  const chips = [...new Set(r.rules.flatMap((x) => x.chips))];
  return chips.length ? chips.map(cell).join('<br>') : '—';
};

export function renderNormsMarkdown(): string {
  const out: string[] = [];
  out.push('# Clinical norms and wording: for the owner’s review', '');
  out.push('> **Status: NOT YET SIGNED OFF.** This file lists every number and every sentence the clinical widgets use to describe a reading. It is generated from `apps/web/src/features/specialties/widgets/norms.ts` (a test fails if the two drift apart). Please read it as a dentist, mark anything you disagree with, and the numbers will be changed in that one file.', '');
  out.push('## How the app uses these values', '');
  out.push(
    '- **Normal** is either `mean ± 1 SD` or a `low to high` range. A reading outside it is shown as **High** or **Low**; more than 2 SD (or more than one extra range-width) outside is shown as **marked**.',
    '- **Rules** are tried top to bottom, the first that fits gives the wording. “below / above” means below or above the normal range. The status in brackets overrides the normal/high/low the range would give.',
    '- **Suggested chips** are only offered, never added by themselves. A chip is added to the problem list column, plan row or key findings named in it, and only if the specialty has that column or row.',
    '- All values are for **adults** unless stated. Clinical terms stay in English in the Arabic version (your decision); the sentences around them are Arabic.',
    '- Where authorities differ the most widely taught value is used, and the difference is written in the review note.',
    '',
  );
  out.push(`Cephalometric standard: ${CEPH_STANDARD.en}.`, '');
  for (const widget of ['ceph', 'orthoAnalysis'] as const) {
    const rows = CLINICAL_NORMS.filter((r) => r.widget === widget);
    out.push(`## ${WIDGET_TITLES[widget]}`, '');
    out.push('| Measure | Unit | Normal | How a reading is worded | Suggested chips | Source | Review note |', '|---|---|---|---|---|---|---|');
    for (const r of rows) {
      const notes = [...r.notes, ...(NORM_REVIEW_NOTES[r.key] ? [NORM_REVIEW_NOTES[r.key]] : [])];
      out.push(`| ${cell(r.measure)} | ${cell(r.unit) || '—'} | ${cell(r.normal) || '—'} | ${rulesCell(r)} | ${chipsCell(r)} | ${cell(r.source) || '—'} | ${notes.length ? notes.map(cell).join('<br>') : '—'} |`);
    }
    out.push('');
  }
  out.push('## Sign-off', '');
  out.push('| Widget | Approved as written | Changes wanted |', '|---|---|---|', '| Cephalometric analysis | ☐ | |', '| Orthodontic analysis | ☐ | |', '');
  out.push('Signed: ____________________   Date: ______________', '');
  return out.join('\n');
}
