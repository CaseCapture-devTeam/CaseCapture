/**
 * One arch of the periodontal chart as a self-contained SVG with a fixed, print-safe palette: a grid of probing depths per site,
 * pockets coloured (4–5 mm amber, 6 mm or more red), a dot above every bleeding site, recession under the numbers and small
 * badges for mobility, furcation and plaque. Pure: no DOM. Used by the slides (rasterised to PNG at export), the live preview and
 * the web page. The upper arch shows its buccal row above its palatal row; the lower arch shows lingual above buccal, so the
 * two arches mirror each other around the bite.
 */
import { esc } from '@/lib/text';
import { pick, type Lang } from '../schema';
import { PERIO_NORMS } from '../norms.perio';
import type { PrintedChart } from '../teeth/printSvg';
import { palmerBracket } from '../teeth/printSvg';
import { ARCH_ORDER, quadrantOf, toothGlyph, type NumberingSystem } from '../teeth/numbering';
import { canHaveFurcation, displaySites, type PerioChartData, type PerioTooth } from './model';
import { defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

const SLOT = 56;
const CELL = 17;
const SIDE = 26;
const MID_GAP = 14;
const PAD = 8;
const LABEL_H = 20;
const BOP_H = 9;
const PD_H = 19;
const REC_H = 15;
const BADGE_H = 16;
const FONT = "Inter, 'Segoe UI', Arial, Helvetica, sans-serif";
const INK = '#16191F';
const MUTED = '#5C6879';
const LINE = '#B8C0CC';
/** Print-safe colours: dark text on amber, white text on red, never colour alone (the number is always there). */
const AMBER = { fill: '#F4C04E', text: '#3B2A00' };
const RED = { fill: '#C81E1E', text: '#FFFFFF' };
const BLEED = '#C81E1E';

const WORDS = {
  amber: { en: '4–5 mm', ar: '4–5 مم' },
  red: { en: '6 mm or more', ar: '6 مم أو أكثر' },
  bop: { en: 'Bleeding on probing', ar: 'نزف عند الجس' },
  rec: { en: 'R = recession (mm)', ar: 'R = انحسار (مم)' },
  mob: { en: 'M = mobility grade', ar: 'M = درجة الحركة' },
  fur: { en: 'F = furcation degree', ar: 'F = درجة التشعب' },
  plaque: { en: 'P = plaque', ar: 'P = لويحة' },
  missing: { en: 'Missing / not charted', ar: 'مفقود / غير مدرج' },
  upper: { en: 'Upper arch (buccal above, palatal below)', ar: 'القوس العلوي (الشدقي فوق والحنكي تحت)' },
  lower: { en: 'Lower arch (lingual above, buccal below)', ar: 'القوس السفلي (اللساني فوق والشدقي تحت)' },
};
const ROMAN = ['', 'I', 'II', 'III'];

const sideRows = (arch: 'upper' | 'lower'): ['buccal' | 'lingual', 'buccal' | 'lingual'] => (arch === 'upper' ? ['buccal', 'lingual'] : ['lingual', 'buccal']);

/** The picture of one arch. `present` lists the teeth with a column that is charted; the others are drawn as "missing". */
export function perioArchSvg(data: PerioChartData, present: readonly string[], arch: 'upper' | 'lower', lang: Lang, system: NumberingSystem = defaultSystem()): PrintedChart {
  const order = ARCH_ORDER.permanent[arch].filter((t) => !/^[1-4]8$/.test(t) || present.includes(t) || !!data.teeth[t]);
  const n = order.length;
  const w = SIDE * 2 + n * SLOT + MID_GAP;
  const have = new Set(present);
  const parts: string[] = [];
  const [rowA, rowB] = sideRows(arch);
  const blockH = BOP_H + PD_H + REC_H;
  const topLabel = arch === 'upper';

  let y = PAD;
  const labelY = topLabel ? y : y + BADGE_H + blockH * 2;
  const rowAY = topLabel ? y + LABEL_H : y + BADGE_H;
  const rowBY = rowAY + blockH;
  const badgeY = topLabel ? rowBY + blockH : y;
  y += LABEL_H + BADGE_H + blockH * 2;
  const chartBottom = y;

  const x0 = (i: number) => SIDE + i * SLOT + (i >= n / 2 ? MID_GAP : 0);

  const drawRow = (tooth: PerioTooth | undefined, fdi: string, side: 'buccal' | 'lingual', x: number, top: number) => {
    const sites = displaySites(fdi, side);
    sites.forEach((site, k) => {
      const cx = x + (SLOT - CELL * 3) / 2 + k * CELL;
      const pd = tooth?.pd[site];
      const bleeds = !!tooth?.bop.includes(site);
      if (bleeds) parts.push(`<circle cx="${cx + CELL / 2}" cy="${top + BOP_H / 2}" r="3" fill="${BLEED}"/>`);
      const tone = pd === null || pd === undefined ? null : pd >= PERIO_NORMS.pd.deep ? RED : pd >= PERIO_NORMS.pd.watch ? AMBER : null;
      parts.push(`<rect x="${cx}" y="${top + BOP_H}" width="${CELL - 1}" height="${PD_H - 1}" rx="2" fill="${tone ? tone.fill : '#FFFFFF'}" stroke="${LINE}" stroke-width="0.8"/>`);
      if (pd !== null && pd !== undefined) parts.push(`<text x="${cx + (CELL - 1) / 2}" y="${top + BOP_H + 13.5}" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="700" fill="${tone ? tone.text : INK}">${pd}</text>`);
    });
    const rec = side === 'buccal' ? tooth?.recB : tooth?.recL;
    if (rec !== undefined) parts.push(`<text x="${x + SLOT / 2}" y="${top + BOP_H + PD_H + 11}" text-anchor="middle" font-family="${FONT}" font-size="10" fill="${MUTED}">R ${rec}</text>`);
  };

  order.forEach((fdi, i) => {
    const x = x0(i);
    const cx = x + SLOT / 2;
    const charted = have.has(fdi);
    const tooth = charted ? data.teeth[fdi] : undefined;
    const base = labelY + (topLabel ? 14 : 15);
    if (system === 'Palmer') parts.push(palmerBracket(quadrantOf(fdi), cx, base));
    parts.push(`<text x="${cx}" y="${base}" text-anchor="middle" font-family="${FONT}" font-size="13" font-weight="700" fill="${charted ? INK : MUTED}">${esc(toothGlyph(fdi, system))}</text>`);
    if (!charted) {
      parts.push(`<rect x="${x + 4}" y="${rowAY}" width="${SLOT - 8}" height="${blockH * 2}" rx="3" fill="#F0F2F5" stroke="${LINE}" stroke-width="0.8" stroke-dasharray="3 3"/>`);
      parts.push(`<text x="${cx}" y="${rowAY + blockH + 4}" text-anchor="middle" font-family="${FONT}" font-size="14" fill="${MUTED}">—</text>`);
      return;
    }
    drawRow(tooth, fdi, rowA, x, rowAY);
    drawRow(tooth, fdi, rowB, x, rowBY);
    const badges: string[] = [];
    if (tooth?.mob) badges.push(`M${tooth.mob}`);
    if (tooth?.fur && canHaveFurcation(fdi)) badges.push(`F${ROMAN[tooth.fur]}`);
    if (tooth?.plaque) badges.push('P');
    if (badges.length) parts.push(`<text x="${cx}" y="${badgeY + 12}" text-anchor="middle" font-family="${FONT}" font-size="10.5" font-weight="700" fill="${INK}">${esc(badges.join(' '))}</text>`);
  });

  const midX = SIDE + (n / 2) * SLOT + MID_GAP / 2;
  parts.unshift(`<line x1="${midX}" y1="${PAD}" x2="${midX}" y2="${chartBottom}" stroke="#CDD3DC" stroke-width="1.2" stroke-dasharray="4 4"/>`);
  parts.push(`<text x="${SIDE / 2}" y="${rowBY}" text-anchor="middle" font-family="${FONT}" font-size="15" font-weight="700" fill="${MUTED}">R</text>`);
  parts.push(`<text x="${w - SIDE / 2}" y="${rowBY}" text-anchor="middle" font-family="${FONT}" font-size="15" font-weight="700" fill="${MUTED}">L</text>`);

  // legend: left to right in both languages (swatch, then its name)
  let ly = chartBottom + 14;
  let lx = SIDE;
  const maxX = w - SIDE;
  const item = (draw: (x: number, y: number) => string, text: string, width: number) => {
    if (lx + width > maxX && lx > SIDE) {
      lx = SIDE;
      ly += 22;
    }
    parts.push(draw(lx, ly));
    parts.push(`<text x="${lx + 22}" y="${ly + 11}" font-family="${FONT}" font-size="12" fill="${INK}">${esc(text)}</text>`);
    lx += width;
  };
  const swatch = (c: { fill: string }) => (x: number, yy: number) => `<rect x="${x}" y="${yy}" width="16" height="14" rx="2" fill="${c.fill}" stroke="${LINE}" stroke-width="0.8"/>`;
  item(swatch(AMBER), pick(WORDS.amber, lang), 30 + pick(WORDS.amber, lang).length * 7.2 + 20);
  item(swatch(RED), pick(WORDS.red, lang), 30 + pick(WORDS.red, lang).length * 7.2 + 20);
  item((x, yy) => `<circle cx="${x + 8}" cy="${yy + 7}" r="3.5" fill="${BLEED}"/>`, pick(WORDS.bop, lang), 30 + pick(WORDS.bop, lang).length * 7.2 + 20);
  for (const k of ['rec', 'mob', 'fur', 'plaque'] as const) item(() => '', pick(WORDS[k], lang), 8 + pick(WORDS[k], lang).length * 7 + 20);
  const title = pick(WORDS[arch], lang);
  const h = Math.ceil(ly + 24);
  parts.push(`<text x="${w / 2}" y="${h - 4}" text-anchor="middle" font-family="${FONT}" font-size="11.5" fill="${MUTED}">${esc(title)}</text>`);
  const total = h + 8;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${total}" width="${w}" height="${total}" role="img"><rect width="${w}" height="${total}" fill="#FFFFFF"/>${parts.join('')}</svg>`;
  return { svg, w, h: total };
}
