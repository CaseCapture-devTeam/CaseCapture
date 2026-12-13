/* global Buffer, console, process */
// Generates the synthetic OCR test pictures + truth files in ./fixtures/.
//
// Run:  node apps/web/scripts/ocr/gen-fixtures.mjs        (from the repo root, or from apps/web: node scripts/ocr/gen-fixtures.mjs)
//
// Deterministic: seeded pseudo-random numbers only, no clock. (The glyph shapes still depend on the fonts installed on
// the machine - Windows uses Segoe UI / Tahoma / Arial; Linux and macOS fall back to DejaVu Sans / Helvetica - so the
// fixtures should be generated once and committed, then reused by every machine.)
//
// What it writes (id.png|jpg|pdf|dcm + id.json each):
//   ceph-<dolphin|webceph|onyx|xraycentre>-<clean|tilt|blur|lowres|dark>   printed cephalometric analysis tables
//   ceph-dolphin-textpdf, ceph-onyx-textpdf                                 text-layer PDFs
//   xray-01 .. xray-08                                                      patient text burned into X-ray pictures
//   dicom-explicit                                                          a tiny explicit-VR little-endian DICOM file

import { mkdir, writeFile, readdir, stat, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import sharp from 'sharp';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'fixtures');

// ---------------------------------------------------------------------------------------------------------------------
// Small helpers

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const FONT_SANS = "'Segoe UI', Arial, Helvetica, 'DejaVu Sans', sans-serif";
const FONT_TAHOMA = "Tahoma, 'Segoe UI', Arial, 'DejaVu Sans', sans-serif";
const FONT_ARIAL = "Arial, Helvetica, 'Liberation Sans', 'DejaVu Sans', sans-serif";
const FONT_VERDANA = "Verdana, 'DejaVu Sans', Arial, sans-serif";
const FONT_MONO = "Consolas, 'Courier New', 'DejaVu Sans Mono', monospace";
const FONT_AR = "'Segoe UI', Tahoma, Arial, 'DejaVu Sans', sans-serif";

/** One decimal, ASCII minus, optional decimal comma. */
function fmt(v, comma = false) {
  const s = v.toFixed(1);
  return comma ? s.replace('.', ',') : s;
}

function text(x, y, s, { size = 20, fill = '#000', weight = 'normal', anchor = 'start', family, extra = '' } = {}) {
  return `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="${weight}" text-anchor="${anchor}"${family ? ` font-family="${family}"` : ''} xml:space="preserve" ${extra}>${esc(s)}</text>`;
}
const rect = (x, y, w, h, fill, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" ${extra}/>`;
const line = (x1, y1, x2, y2, stroke, w = 1) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${w}"/>`;
const wrapSvg = (w, h, body, family) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${family}">${body}</svg>`;

// ---------------------------------------------------------------------------------------------------------------------
// Measurement data per layout. [key, label printed, value (null = cell left empty), norm, sd, unit]
// key null = a decoy row the parser must not report. Labels marked (U) are ones the current parser does NOT know.

const U = { sna: '°', snb: '°', anb: '°', wits: 'mm', fma: '°', snmp: '°', lafh: '%', u1sn: '°', impa: '°', interincisal: '°', nla: '°', eUpper: 'mm', eLower: 'mm' };
const row = (key, label, value, norm, sd, unit) => ({ key, label, value, norm, sd, unit: unit ?? U[key] ?? '°' });

const DOLPHIN = [
  { group: 'Maxilla to Cranial Base' },
  row('sna', 'SNA', 84.3, 82, 2),
  { group: 'Mandible to Cranial Base' },
  row('snb', 'SNB', 79.0, 80, 2),
  row('snmp', 'Mand. Plane to SN', 36.5, 32, 5), // (U)
  { group: 'Maxilla to Mandible' },
  row('anb', 'ANB', 5.3, 2, 2),
  row('wits', 'Wits Appraisal', 2.5, 0, 2),
  row('fma', 'MP to FH', null, 25, 4.5), // (U), missing
  row('lafh', 'LAFH (ANS-Me / N-Me)', 57.2, 55, 2),
  { group: 'Dental' },
  row('u1sn', 'U1 to SN', 108.4, 103, 6),
  row('impa', 'Lower Incisor to Mand. Plane', 98.7, 95, 7), // (U)
  row('interincisal', 'Interincisal Angle (U1-L1)', 124.6, 131, 6),
  row(null, 'Overjet', 4.5, 2.5, 2.5, 'mm'),
  row(null, 'Overbite', 3.2, 2.5, 2, 'mm'),
  { group: 'Soft tissue' },
  row('nla', 'Nasolabial Angle', 98.0, 102, 8),
  row('eUpper', 'Upper Lip to E-Plane', -1.5, -4, 2),
  row('eLower', 'Lower Lip to Esthetic Line', null, -2, 2), // (U), missing
  row(null, 'Z-angle', 72.0, 75, 5),
];

const WEBCEPH = [
  row('sna', 'SNA', 80.4, 82.0, 3.5),
  row('snb', 'SNB', 77.8, 80.0, 3.0),
  row('anb', 'ANB', 2.6, 2.0, 2.0),
  row('wits', 'Wits appraisal', null, 0.0, 2.5), // missing
  row('fma', 'FMA (MP-FH)', 28.5, 25.0, 4.0),
  row('snmp', 'Mandibular plane angle (SN-MP)', 38.6, 32.0, 5.0),
  row('lafh', 'Lower facial height ratio', 52.4, 55.0, 3.0), // (U)
  row('u1sn', 'Upper incisor inclination (SN)', 99.2, 103.0, 5.5), // (U)
  row('impa', 'IMPA (L1-MP)', 91.5, 90.0, 5.0),
  row('interincisal', 'Upper 1 / Lower 1 angle', 135.8, 130.0, 6.0), // (U)
  row(null, 'Overjet', 3.6, 2.5, 2.5, 'mm'),
  row(null, 'Overbite', 1.2, 2.5, 2.0, 'mm'),
  row(null, 'Pogonion to NB', 2.2, 4.0, 2.0, 'mm'),
  row('nla', 'Columella-Subnasale-Upper Lip', 109.3, 102.0, 8.0), // (U)
  row('eUpper', 'Upper lip to E-line', null, -4.0, 2.0), // missing
  row('eLower', 'Lower lip to E-line', 0.8, -2.0, 2.0),
];

const ONYX = [
  { group: 'Skelett - Wert in Grad' },
  row('sna', 'SNA', 79.5, 82, 2),
  row('snb', 'SNB', 76.2, 80, 2),
  row('anb', 'ANB', 3.3, 2, 2),
  row('snmp', 'ML-NSL', 34.5, 32, 5), // (U)
  row('fma', 'FMA', 27.3, 25, 4),
  row(null, 'NL-NSL', 8.4, 8, 3),
  { group: 'Skelett - Wert in mm / Prozent' },
  row('wits', 'Wits', -2.5, 0, 2),
  row('lafh', 'ANS-Me/N-Me', 54.8, 55, 2),
  { group: 'Dental - Wert in Grad' },
  row('u1sn', 'OK1-NSL', 112.6, 102, 6), // (U)
  row('impa', 'IMPA', 88.4, 90, 5),
  row('interincisal', 'Interincisalwinkel', 121.9, 131, 6), // (U)
  { group: 'Dental - Wert in mm' },
  row(null, 'Overjet', 5.1, 2, 2, 'mm'),
  row(null, 'Overbite', 4.7, 2, 2, 'mm'),
  { group: 'Weichteile' },
  row('nla', 'Nasolabialwinkel', null, 102, 8), // (U), missing
  row('eUpper', 'Ls-E-Linie', -3.5, -4, 2),
  row('eLower', 'Li-E-Linie', null, -2, 2), // missing
];

const XRAYCENTRE = [
  row('sna', 'SNA', 86.1, 82.0, 3.0),
  row('snb', 'SNB', 83.4, 80.0, 3.0),
  row('anb', 'ANB', 2.7, 2.0, 2.0),
  row('wits', 'Wits appraisal', null, 0.0, 2.0), // missing
  row('fma', 'FH-MP', 21.4, 25.0, 4.0),
  row('snmp', 'MP-SN', 29.8, 32.0, 5.0),
  row('lafh', 'LAFH', 58.9, 55.0, 3.0),
  row('u1sn', 'U1-SN', 99.3, 103.0, 6.0),
  row('impa', 'L1-MP', null, 95.0, 7.0), // missing
  row('interincisal', 'Incisor angle', 139.4, 130.0, 6.0), // (U)
  row(null, 'Overjet', 6.4, 2.5, 2.5, 'mm'),
  row(null, 'Overbite', 0.5, 2.5, 2.0, 'mm'),
  row(null, 'Z-angle', 68.5, 75.0, 5.0, '°'),
  row('nla', 'Naso-labial', 92.5, 102.0, 8.0), // (U)
  row('eUpper', 'UL-E', 1.5, -4.0, 2.0), // (U)
  row('eLower', 'LL-E', -3.0, -2.0, 2.0), // (U)
];

const dataRows = (rows) => rows.filter((r) => !r.group);
const unitOf = (r) => r.unit ?? '';

function cephTruth(id, layout, variant, tiltDeg, width, height, rows) {
  const out = dataRows(rows).map((r) => ({ key: r.key, label: r.label, value: r.value, norm: r.norm, unit: unitOf(r) }));
  const values = {};
  for (const r of out) if (r.key && r.value !== null) values[r.key] = r.value;
  return { kind: 'ceph', id, layout, variant, tiltDeg, width, height, rows: out, values };
}

// ---------------------------------------------------------------------------------------------------------------------
// Report renderers (SVG). Each returns { svg, w, h, margin } for a theme (light or dark).

function dolphinSvg(dark) {
  const th = dark
    ? { margin: '#0d0f12', panel: '#1b1e23', title: '#10141a', titleText: '#e8ecf2', strip: '#252a31', stripText: '#c4cbd6', head: '#2b3440', headText: '#e8ecf2', groupBg: '#27384d', groupText: '#bcd4f2', text: '#e6e9ee', stripe: '#232830', grid: '#3b434e', star: '#ff8a80', muted: '#8f98a6' }
    : { margin: '#dfe3e8', panel: '#ffffff', title: '#1f3a5f', titleText: '#ffffff', strip: '#eef1f5', stripText: '#2b3440', head: '#c9d3e0', headText: '#14202e', groupBg: '#d7e4f3', groupText: '#16324f', text: '#111418', stripe: '#f4f6f9', grid: '#c4cad3', star: '#c0271b', muted: '#5b6573' };
  const W = 1100, ROW = 34, GRP = 32, M = 20;
  const colText = [40, 482, 662, 802, 922, 1036];
  const colLine = [472, 652, 792, 912, 1026];
  const parts = [];
  let y = M;
  parts.push(rect(M, y, W - 2 * M, 46, th.title));
  parts.push(text(M + 20, y + 31, 'Demo Clinic - Cephalometric Analysis', { size: 22, fill: th.titleText, weight: 'bold' }));
  y += 46;
  parts.push(rect(M, y, W - 2 * M, 38, th.strip));
  parts.push(text(M + 20, y + 26, 'Patient: Test Patient     Date: 14/05/2025     Analysis: Steiner / Downs', { size: 18, fill: th.stripText }));
  y += 38;
  parts.push(rect(M, y, W - 2 * M, 40, th.head));
  const heads = ['Measurement', 'Value', 'Norm', 'Std Dev', 'Dev Norm', ''];
  heads.forEach((h, i) => parts.push(text(colText[i], y + 27, h, { size: 20, fill: th.headText, weight: 'bold' })));
  y += 40;
  const bodyTop = y;
  let zebra = 0;
  for (const r of DOLPHIN) {
    if (r.group) {
      parts.push(rect(M, y, W - 2 * M, GRP, th.groupBg));
      parts.push(text(colText[0], y + 23, r.group, { size: 20, fill: th.groupText, weight: 'bold' }));
      y += GRP;
      zebra = 0;
      continue;
    }
    if (zebra++ % 2 === 1) parts.push(rect(M, y, W - 2 * M, ROW, th.stripe));
    const base = y + 24;
    parts.push(text(colText[0], base, r.label, { fill: th.text }));
    if (r.value !== null) {
      parts.push(text(colText[1], base, `${fmt(r.value)} ${r.unit}`, { fill: th.text, weight: 'bold' }));
      const dev = (r.value - r.norm) / r.sd;
      parts.push(text(colText[4], base, fmt(dev), { fill: th.text }));
      const stars = Math.abs(dev) >= 2 ? '**' : Math.abs(dev) >= 1 ? '*' : '';
      if (stars) parts.push(text(colText[5], base, stars, { fill: th.star, weight: 'bold' }));
    }
    parts.push(text(colText[2], base, fmt(r.norm), { fill: th.text }));
    parts.push(text(colText[3], base, fmt(r.sd), { fill: th.text }));
    parts.push(line(M, y + ROW, W - M, y + ROW, th.grid, 1));
    y += ROW;
  }
  const bodyBottom = y;
  for (const x of colLine) parts.push(line(x, bodyTop - 40, x, bodyBottom, th.grid, 1));
  parts.push(text(M + 20, y + 28, 'Report generated for demonstration purposes only', { size: 15, fill: th.muted }));
  y += 40;
  const H = y + M;
  const body = rect(0, 0, W, H, th.margin) + rect(M, M, W - 2 * M, H - 2 * M, th.panel) + parts.join('');
  return { svg: wrapSvg(W, H, body, FONT_TAHOMA), w: W, h: H, margin: th.margin };
}

function webcephSvg(dark) {
  const th = dark
    ? { margin: '#14161a', card: '#23262c', title: '#1b1d22', titleText: '#f0f2f5', head: '#2f333b', headText: '#c5cad3', text: '#e9ebef', sub: '#9aa1ad', grid: '#3a3f48', normal: '#5fe08f', inc: '#ff9a62', dec: '#74b0ff', accent: '#3ec4b6' }
    : { margin: '#eef1f6', card: '#ffffff', title: '#ffffff', titleText: '#142033', head: '#edf1f8', headText: '#3f4b63', text: '#16202f', sub: '#5c677b', grid: '#dde2ec', normal: '#17803d', inc: '#b8430a', dec: '#1d4fd1', accent: '#0e9f90' };
  const W = 1100, ROW = 38, M = 24;
  const parts = [];
  let y = M;
  parts.push(rect(M, y, W - 2 * M, 64, th.title));
  parts.push(`<circle cx="${M + 34}" cy="${y + 32}" r="12" fill="${th.accent}"/>`);
  parts.push(text(M + 60, y + 30, 'Cephalometric analysis report', { size: 24, fill: th.titleText, weight: 'bold' }));
  parts.push(text(M + 60, y + 54, 'Demo Clinic  |  Test Patient  |  Taken 02/06/2025', { size: 16, fill: th.sub }));
  y += 64;
  parts.push(line(M, y, W - M, y, th.grid, 1));
  parts.push(rect(M, y, W - 2 * M, 44, th.head));
  const cx = [M + 24, 520, 740, 870];
  ['Measurement', 'Mean ± SD', 'Result', 'Severity / meaning'].forEach((h, i) => parts.push(text(cx[i], y + 29, h, { size: 19, fill: th.headText, weight: 'bold' })));
  y += 44;
  for (const r of WEBCEPH) {
    const base = y + 26;
    parts.push(text(cx[0], base, r.label, { fill: th.text }));
    parts.push(text(cx[1], base, `${fmt(r.norm)} ± ${fmt(r.sd)}`, { fill: th.sub }));
    if (r.value !== null) {
      parts.push(text(cx[2], base, fmt(r.value), { fill: th.text, weight: 'bold' }));
      const d = r.value - r.norm;
      const a = Math.abs(d) / r.sd;
      let label = 'Normal', col = th.normal;
      if (a > 1) {
        label = `${d > 0 ? 'Increased' : 'Decreased'} (${a > 2 ? 'severe' : a > 1.5 ? 'moderate' : 'mild'})`;
        col = d > 0 ? th.inc : th.dec;
      }
      parts.push(text(cx[3], base, label, { fill: col, weight: 'bold' }));
    } else {
      parts.push(text(cx[2], base, '-', { fill: th.sub }));
      parts.push(text(cx[3], base, 'Not measured', { fill: th.sub }));
    }
    parts.push(line(M, y + ROW, W - M, y + ROW, th.grid, 1));
    y += ROW;
  }
  parts.push(text(M + 24, y + 32, 'Generated automatically - for demonstration only', { size: 15, fill: th.sub }));
  y += 52;
  const H = y + M;
  const body = rect(0, 0, W, H, th.margin) + rect(M, M, W - 2 * M, H - 2 * M, th.card) + parts.join('');
  return { svg: wrapSvg(W, H, body, FONT_SANS), w: W, h: H, margin: th.margin };
}

function onyxSvg(dark) {
  const th = dark
    ? { margin: '#17191c', panel: '#222428', title: '#2f3a46', titleText: '#eef2f6', head: '#37404a', headText: '#f0f3f6', groupBg: '#2c3138', groupText: '#d3dae3', text: '#e8eaed', stripe: '#292c31', grid: '#464c55', pos: '#ff9d8f', neg: '#8fc1ff', muted: '#9097a1' }
    : { margin: '#d8dce1', panel: '#ffffff', title: '#3b4a5a', titleText: '#ffffff', head: '#c8d3e0', headText: '#101a26', groupBg: '#e7ebf0', groupText: '#1e2a38', text: '#101214', stripe: '#f6f7f9', grid: '#bcc3cc', pos: '#b3261e', neg: '#1b4fb5', muted: '#59616c' };
  const W = 980, ROW = 33, GRP = 31, M = 20;
  const cx = [40, 480, 628, 776];
  const parts = [];
  let y = M;
  parts.push(rect(M, y, W - 2 * M, 44, th.title));
  parts.push(text(M + 20, y + 30, 'Kephalometrische Auswertung  -  Muster-Praxis', { size: 22, fill: th.titleText, weight: 'bold' }));
  y += 44;
  parts.push(text(M + 20, y + 28, 'Patient: Test Patient, geb. 03.04.2012      Analyse: Standard', { size: 18, fill: th.muted }));
  y += 40;
  parts.push(rect(M, y, W - 2 * M, 38, th.head));
  ['Messwert', 'Soll', 'Ist', 'Abweichung'].forEach((h, i) => parts.push(text(cx[i], y + 26, h, { size: 20, fill: th.headText, weight: 'bold' })));
  y += 38;
  const top = y - 38;
  let zebra = 0;
  for (const r of ONYX) {
    if (r.group) {
      parts.push(rect(M, y, W - 2 * M, GRP, th.groupBg));
      parts.push(text(cx[0], y + 22, r.group, { size: 19, fill: th.groupText, weight: 'bold' }));
      y += GRP;
      zebra = 0;
      continue;
    }
    if (zebra++ % 2 === 1) parts.push(rect(M, y, W - 2 * M, ROW, th.stripe));
    const base = y + 23;
    parts.push(text(cx[0], base, r.label, { fill: th.text }));
    parts.push(text(cx[1], base, fmt(r.norm, true), { fill: th.text }));
    if (r.value !== null) {
      parts.push(text(cx[2], base, fmt(r.value, true), { fill: th.text, weight: 'bold' }));
      const d = r.value - r.norm;
      parts.push(text(cx[3], base, `${d > 0 ? '+' : ''}${fmt(d, true)}`, { fill: Math.abs(d) > r.sd ? (d > 0 ? th.pos : th.neg) : th.text }));
    } else {
      parts.push(text(cx[2], base, '-', { fill: th.muted }));
    }
    parts.push(line(M, y + ROW, W - M, y + ROW, th.grid, 1));
    y += ROW;
  }
  for (const x of [cx[1] - 12, cx[2] - 12, cx[3] - 12]) parts.push(line(x, top, x, y, th.grid, 1));
  parts.push(text(M + 20, y + 28, 'Ausdruck zu Demonstrationszwecken', { size: 15, fill: th.muted }));
  y += 40;
  const H = y + M;
  const body = rect(0, 0, W, H, th.margin) + rect(M, M, W - 2 * M, H - 2 * M, th.panel) + parts.join('');
  return { svg: wrapSvg(W, H, body, FONT_ARIAL), w: W, h: H, margin: th.margin };
}

function xraycentreSvg(dark) {
  const th = dark
    ? { margin: '#0b1014', panel: '#141b21', title: '#0f2a33', titleText: '#d9f4f7', head: '#1f2c35', headText: '#cfe3ea', text: '#e3edf1', stripe: '#19222a', grid: '#2e3b45', curve: '#2aa7bd', curveOp: 0.5, mark: '#ffb347', tick: '#8aa0ab', muted: '#8da1ab' }
    : { margin: '#e4e9ed', panel: '#ffffff', title: '#0e5568', titleText: '#ffffff', head: '#d9e6ec', headText: '#0f2733', text: '#10181d', stripe: '#f3f7f9', grid: '#c3ced5', curve: '#2f9db3', curveOp: 0.45, mark: '#d9480f', tick: '#6a7c86', muted: '#566771' };
  const W = 1120, ROW = 34, M = 20;
  const cx = [40, 410, 532, 654];
  const gx0 = 764, gw = 316; // graph strip
  const rng = mulberry32(4242);
  const parts = [];
  let y = M;
  parts.push(rect(M, y, W - 2 * M, 46, th.title));
  parts.push(text(M + 20, y + 31, 'Cephalometric Parameters  -  Demo Imaging Centre', { size: 22, fill: th.titleText, weight: 'bold' }));
  y += 46;
  parts.push(text(M + 20, y + 28, 'Patient: Test Patient     Referred by: Dr. Sample', { size: 18, fill: th.muted }));
  y += 40;
  parts.push(rect(M, y, W - 2 * M, 40, th.head));
  ['Parameter', 'Value', 'Mean', 'SD'].forEach((h, i) => parts.push(text(cx[i], y + 27, h, { size: 20, fill: th.headText, weight: 'bold' })));
  parts.push(text(gx0 + 4, y + 26, '-2', { size: 15, fill: th.muted }));
  parts.push(text(gx0 + gw - 4, y + 26, '+2', { size: 15, fill: th.muted, anchor: 'end' }));
  y += 40;
  const top = y - 40;
  XRAYCENTRE.forEach((r, i) => {
    if (i % 2 === 1) parts.push(rect(M, y, W - 2 * M, ROW, th.stripe));
    const base = y + 24;
    parts.push(text(cx[0], base, r.label, { fill: th.text }));
    if (r.value !== null) parts.push(text(cx[1], base, fmt(r.value), { fill: th.text, weight: 'bold' }));
    parts.push(text(cx[2], base, fmt(r.norm), { fill: th.text }));
    parts.push(text(cx[3], base, fmt(r.sd), { fill: th.text }));
    // narrow noisy graph strip: bell curve polygon + ticks + marker
    const pts = [];
    const steps = 32;
    for (let s = 0; s <= steps; s++) {
      const z = -3 + (6 * s) / steps;
      const hgt = 24 * Math.exp(-(z * z) / 2) * (0.92 + rng() * 0.16);
      pts.push(`${(gx0 + (gw * s) / steps).toFixed(1)},${(y + 29 - hgt).toFixed(1)}`);
    }
    parts.push(`<polygon points="${gx0},${y + 29} ${pts.join(' ')} ${gx0 + gw},${y + 29}" fill="${th.curve}" fill-opacity="${th.curveOp}" stroke="${th.curve}" stroke-width="1"/>`);
    for (let t = 0; t <= 12; t++) {
      const tx = gx0 + (gw * t) / 12;
      parts.push(line(tx, y + 29, tx, y + (t % 3 === 0 ? 34 : 32), th.tick, 1));
    }
    if (r.value !== null) {
      const z = Math.max(-3, Math.min(3, (r.value - r.norm) / r.sd));
      const mx = gx0 + (gw * (z + 3)) / 6;
      parts.push(line(mx, y + 4, mx, y + 31, th.mark, 3));
      parts.push(`<circle cx="${mx.toFixed(1)}" cy="${y + 6}" r="3.5" fill="${th.mark}"/>`);
    }
    parts.push(line(M, y + ROW, W - M, y + ROW, th.grid, 1));
    y += ROW;
  });
  for (const x of [cx[1] - 12, cx[2] - 12, cx[3] - 12, gx0 - 14]) parts.push(line(x, top, x, y, th.grid, 1));
  parts.push(text(M + 20, y + 28, 'Automated measurement - verify before clinical use', { size: 15, fill: th.muted }));
  y += 40;
  const H = y + M;
  const body = rect(0, 0, W, H, th.margin) + rect(M, M, W - 2 * M, H - 2 * M, th.panel) + parts.join('');
  return { svg: wrapSvg(W, H, body, FONT_VERDANA), w: W, h: H, margin: th.margin };
}

const LAYOUTS = {
  dolphin: { render: dolphinSvg, rows: DOLPHIN, tilt: 2, colours: 32 },
  webceph: { render: webcephSvg, rows: WEBCEPH, tilt: -1.5, colours: 40 },
  onyx: { render: onyxSvg, rows: ONYX, tilt: 3, colours: 32 },
  xraycentre: { render: xraycentreSvg, rows: XRAYCENTRE, tilt: 1, colours: 40 },
};
const VARIANTS = ['clean', 'tilt', 'blur', 'lowres', 'dark'];

async function writeFixture(name, buffer, truth) {
  await writeFile(path.join(OUT, name), buffer);
  const base = name.replace(/\.[^.]+$/, '');
  const meta = name.endsWith('.png') || name.endsWith('.jpg') ? await sharp(buffer).metadata() : null;
  if (meta) {
    truth.width = meta.width;
    truth.height = meta.height;
  }
  await writeFile(path.join(OUT, `${base}.json`), JSON.stringify(truth) + '\n');
}

async function genCephPictures() {
  for (const [layout, cfg] of Object.entries(LAYOUTS)) {
    const dark = cfg.render(true);
    const light = cfg.render(false);
    for (const variant of VARIANTS) {
      const id = `ceph-${layout}-${variant}`;
      const useDark = variant === 'dark' || (layout === 'webceph' && variant === 'dark');
      const src = useDark ? dark : light;
      const png = await sharp(Buffer.from(src.svg)).png().toBuffer();
      let out, ext, tiltDeg = 0;
      const palette = { palette: true, colours: cfg.colours, effort: 9, dither: 0.6 };
      if (variant === 'clean' || variant === 'dark') {
        out = await sharp(png).png(palette).toBuffer();
        ext = 'png';
      } else if (variant === 'tilt') {
        tiltDeg = cfg.tilt;
        out = await sharp(png).rotate(tiltDeg, { background: src.margin }).png({ ...palette, colours: cfg.colours + 16 }).toBuffer();
        ext = 'png';
      } else if (variant === 'blur') {
        out = await sharp(png).blur(1.1).jpeg({ quality: 60, mozjpeg: true }).toBuffer();
        ext = 'jpg';
      } else {
        out = await sharp(png).resize({ width: Math.round(src.w * 0.55), kernel: 'lanczos3' }).jpeg({ quality: 70, mozjpeg: true }).toBuffer();
        ext = 'jpg';
      }
      await writeFixture(`${id}.${ext}`, out, cephTruth(id, layout, variant, tiltDeg, src.w, src.h, cfg.rows));
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// X-ray pictures

function glow(W, H, rng, kind) {
  const f = (n, s) => `<filter id="${n}" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="${s}"/></filter>`;
  const defs = `<defs>${f('b2', 2)}${f('b6', 6)}${f('b14', 14)}${f('b28', 28)}
    <radialGradient id="vig" cx="50%" cy="48%" r="65%"><stop offset="0" stop-color="#2d2d2f"/><stop offset="0.7" stop-color="#121213"/><stop offset="1" stop-color="#070707"/></radialGradient></defs>`;
  const parts = [`<rect width="${W}" height="${H}" fill="url(#vig)"/>`];
  if (kind === 'pano') {
    // vertebral shadows, rami, jaw arch, sinus voids, teeth
    parts.push(`<ellipse cx="${W / 2}" cy="${H * 0.18}" rx="${W * 0.045}" ry="${H * 0.32}" fill="#7d7d80" opacity="0.30" filter="url(#b28)"/>`);
    for (const sx of [0.2, 0.8]) {
      parts.push(`<ellipse cx="${W * sx}" cy="${H * 0.36}" rx="${W * 0.03}" ry="${H * 0.2}" fill="#9a9a9c" opacity="0.5" filter="url(#b14)" transform="rotate(${sx < 0.5 ? 8 : -8} ${W * sx} ${H * 0.36})"/>`);
      parts.push(`<ellipse cx="${W * (sx < 0.5 ? 0.28 : 0.72)}" cy="${H * 0.2}" rx="${W * 0.06}" ry="${H * 0.07}" fill="#050505" opacity="0.5" filter="url(#b14)"/>`);
    }
    parts.push(`<path d="M ${W * 0.2} ${H * 0.18} C ${W * 0.2} ${H * 0.95}, ${W * 0.8} ${H * 0.95}, ${W * 0.8} ${H * 0.18}" fill="none" stroke="#a5a5a8" stroke-width="${H * 0.05}" opacity="0.5" filter="url(#b14)"/>`);
    parts.push(`<path d="M ${W * 0.3} ${H * 0.5} Q ${W * 0.5} ${H * 0.78} ${W * 0.7} ${H * 0.5}" fill="none" stroke="#8a8a8d" stroke-width="${H * 0.03}" opacity="0.4" filter="url(#b6)"/>`);
    const teeth = [];
    for (const [yc, k, wob] of [[0.46, 0.2, 0.012], [0.55, 0.16, 0.012]]) {
      for (let i = 0; i < 14; i++) {
        const u = (i - 6.5) / 6.5;
        const tx = W * (0.5 + u * 0.17);
        const ty = H * (yc + k * u * u * 0.6) + (rng() - 0.5) * H * wob;
        const rot = u * 28;
        teeth.push(`<rect x="${tx - W * 0.0085}" y="${ty - H * 0.045}" width="${W * 0.017}" height="${H * 0.09}" rx="${W * 0.006}" fill="#dddde0" opacity="${0.55 + rng() * 0.3}" transform="rotate(${rot.toFixed(1)} ${tx} ${ty})"/>`);
      }
    }
    parts.push(`<g filter="url(#b2)">${teeth.join('')}</g>`);
  } else {
    // lateral ceph: skull, face profile, jaw, vertebrae
    parts.push(`<ellipse cx="${W * 0.46}" cy="${H * 0.36}" rx="${W * 0.2}" ry="${H * 0.3}" fill="#8c8c8f" opacity="0.32" filter="url(#b28)"/>`);
    parts.push(`<path d="M ${W * 0.3} ${H * 0.2} C ${W * 0.42} ${H * 0.04}, ${W * 0.62} ${H * 0.08}, ${W * 0.66} ${H * 0.28}" fill="none" stroke="#c4c4c7" stroke-width="7" opacity="0.7" filter="url(#b2)"/>`);
    parts.push(`<path d="M ${W * 0.66} ${H * 0.28} C ${W * 0.7} ${H * 0.36}, ${W * 0.67} ${H * 0.43}, ${W * 0.73} ${H * 0.5} C ${W * 0.74} ${H * 0.54}, ${W * 0.69} ${H * 0.56}, ${W * 0.7} ${H * 0.62} C ${W * 0.71} ${H * 0.7}, ${W * 0.66} ${H * 0.78}, ${W * 0.6} ${H * 0.78}" fill="none" stroke="#d2d2d5" stroke-width="6" opacity="0.75" filter="url(#b2)"/>`);
    parts.push(`<ellipse cx="${W * 0.56}" cy="${H * 0.64}" rx="${W * 0.1}" ry="${H * 0.065}" fill="#b4b4b7" opacity="0.5" filter="url(#b6)" transform="rotate(-14 ${W * 0.56} ${H * 0.64})"/>`);
    parts.push(`<ellipse cx="${W * 0.6}" cy="${H * 0.52}" rx="${W * 0.03}" ry="${H * 0.05}" fill="#e6e6e8" opacity="0.7" filter="url(#b2)"/>`);
    for (let i = 0; i < 6; i++) parts.push(`<ellipse cx="${W * (0.37 - i * 0.004)}" cy="${H * (0.58 + i * 0.075)}" rx="${W * 0.03}" ry="${H * 0.032}" fill="#9a9a9d" opacity="0.45" filter="url(#b6)"/>`);
    parts.push(`<circle cx="${W * 0.5}" cy="${H * 0.33}" r="${H * 0.035}" fill="none" stroke="#d0d0d3" stroke-width="3" opacity="0.6" filter="url(#b2)"/>`);
  }
  return wrapSvg(W, H, defs + parts.join(''), FONT_SANS);
}

async function xrayBase(W, H, kind, seed, amp = 14) {
  const rng = mulberry32(seed);
  const svg = glow(W, H, rng, kind);
  const { data, info } = await sharp(Buffer.from(svg)).greyscale().raw().toBuffer({ resolveWithObject: true });
  const px = Buffer.alloc(info.width * info.height);
  const nrng = mulberry32(seed + 1000);
  for (let i = 0; i < px.length; i++) {
    const n = (nrng() + nrng() + nrng() - 1.5) * amp;
    px[i] = Math.max(0, Math.min(255, Math.round(data[i * info.channels] + n)));
  }
  return sharp(px, { raw: { width: info.width, height: info.height, channels: 1 } }).blur(0.6).toColourspace('srgb').png().toBuffer();
}

const lines = (items, x, y0, lh, o) => items.map((s, i) => text(x, y0 + i * lh, s, o)).join('');
const WHITE = '#ffffff';

async function genXrays() {
  const jobs = [];
  const xr = (id, arrangement, W, H, kind, seed, overlay, fields, opts = {}) => jobs.push({ id, arrangement, W, H, kind, seed, overlay, fields, opts });

  xr('xray-01-labels', 'label-value-lines', 1600, 800, 'pano', 11,
    wrapSvg(1600, 800, lines(['Name: John A Smith', 'DOB: 12-03-1985', 'Sex: Male', 'ID: 55012'], 40, 66, 40, { size: 28, fill: WHITE }), FONT_SANS),
    { name: 'John A Smith', dob: '12-03-1985', gender: 'Male', fileNo: '55012' });

  const colL = ['Patient Name', 'Birth Date', 'Gender', 'Patient ID'];
  const colV = ['Jane Doe', '19-05-2001', 'Female', 'A-77421'];
  xr('xray-02-two-columns', 'two-columns', 1600, 800, 'pano', 12,
    wrapSvg(1600, 800, lines(colL, 1010, 66, 40, { size: 28, fill: WHITE }) + lines(colV, 1300, 66, 40, { size: 28, fill: WHITE }), FONT_SANS),
    { name: 'Jane Doe', dob: '19-05-2001', gender: 'Female', fileNo: 'A-77421' });

  xr('xray-03-dicom-line', 'dicom-line', 1600, 800, 'pano', 13,
    wrapSvg(1600, 800, text(30, 770, 'DOE^JOHN M 035Y 19900312', { size: 22, fill: WHITE, family: FONT_MONO }), FONT_MONO),
    { name: 'John M Doe', age: '35 Y', dob: '12-03-1990' });

  const arBand = rect(0, 0, 1600, 150, '#000000', 'fill-opacity="0.6"');
  const ar = ['الاسم: أحمد محمد علي', 'تاريخ الميلاد: 15/03/1990', 'الجنس: ذكر'];
  xr('xray-04-arabic-rtl', 'arabic-rtl', 1600, 800, 'pano', 14,
    wrapSvg(1600, 800, arBand + ar.map((s, i) => text(1560, 50 + i * 44, s, { size: 30, fill: WHITE, family: FONT_AR, extra: 'direction="rtl"' })).join(''), FONT_AR),
    { name: 'أحمد محمد علي', dob: '15-03-1990', gender: 'Male' });

  const strip = rect(0, 700, 1600, 100, '#000000');
  xr('xray-05-yellow-strip', 'yellow-strip', 1600, 800, 'pano', 15,
    wrapSvg(1600, 800, strip + text(30, 738, 'Patient: KIM MIN JUN   Born: 21.07.1992   M', { size: 30, fill: '#f2d544' }) + text(30, 780, 'ID 20231105', { size: 26, fill: '#f2d544' }), FONT_SANS),
    { name: 'Kim Min Jun', dob: '21-07-1992', gender: 'Male', fileNo: '20231105' });

  xr('xray-06-lowres-small', 'small-lowres', 900, 450, 'pano', 16,
    wrapSvg(900, 450, lines(['Name: Anna Mueller', 'DOB 15/08/1978', 'F'], 22, 36, 22, { size: 16, fill: WHITE }), FONT_SANS),
    { name: 'Anna Mueller', dob: '15-08-1978', gender: 'Female' });

  const blob = '<defs><filter id="bb" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="14"/></filter></defs>' + '<ellipse cx="190" cy="108" rx="170" ry="34" fill="#c9c9cc" opacity="0.9" filter="url(#bb)"/>';
  xr('xray-07-blur-bone', 'blurred-on-bone', 1600, 800, 'pano', 17,
    wrapSvg(1600, 800, blob + lines(['Name: Omar Hassan', 'DOB: 03/02/1990', 'Sex: Male', 'Age: 34Y'], 40, 66, 40, { size: 28, fill: WHITE }), FONT_SANS),
    { name: 'Omar Hassan', dob: '03-02-1990', gender: 'Male', age: '34 Y' }, { blur: 1.0 });

  xr('xray-08-ceph-topcentre', 'top-centre-line', 1400, 900, 'ceph', 18,
    wrapSvg(1400, 900, text(700, 52, 'SMITH, ROBERT   ID: 77310   25/11/2008   Age 17', { size: 28, fill: WHITE, anchor: 'middle' }), FONT_SANS),
    { name: 'Robert Smith', fileNo: '77310', age: '17 Y' });

  for (const j of jobs) {
    const base = await xrayBase(j.W, j.H, j.kind, j.seed);
    let img = sharp(base).composite([{ input: Buffer.from(j.overlay) }]);
    if (j.opts.blur) img = sharp(await img.png().toBuffer()).blur(j.opts.blur);
    const out = await img.jpeg({ quality: 70, mozjpeg: true, chromaSubsampling: '4:2:0' }).toBuffer();
    await writeFixture(`${j.id}.jpg`, out, { kind: 'xray', id: j.id, arrangement: j.arrangement, width: j.W, height: j.H, fields: j.fields });
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Text-layer PDFs (pdf-lib, Helvetica, one drawText call per cell)

function withValues(rows, byKey, byLabel = {}) {
  return rows.map((r) => {
    if (r.group) return r;
    if (r.key && r.key in byKey) return { ...r, value: byKey[r.key] };
    if (!r.key && r.label in byLabel) return { ...r, value: byLabel[r.label] };
    return r;
  });
}

async function makePdf(layout, rows) {
  const doc = await PDFDocument.create();
  doc.setCreationDate(new Date(0));
  doc.setModificationDate(new Date(0));
  doc.setProducer('CaseCapture fixtures');
  doc.setCreator('CaseCapture fixtures');
  doc.setTitle(`ceph-${layout}-textpdf`);
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const comma = layout === 'onyx';
  const black = rgb(0.05, 0.05, 0.05);
  let y = 800;
  const draw = (s, x, yy, o = {}) => page.drawText(s, { x, y: yy, size: o.size ?? 10, font: o.bold ? bold : font, color: o.color ?? black });
  draw(layout === 'onyx' ? 'Kephalometrische Auswertung - Muster-Praxis' : 'Demo Clinic - Cephalometric Analysis', 40, y, { size: 15, bold: true });
  y -= 18;
  draw(layout === 'onyx' ? 'Patient: Test Patient, geb. 03.04.2012' : 'Patient: Test Patient     Date: 14/05/2025', 40, y, { size: 10 });
  y -= 30;
  const cols = layout === 'onyx' ? [40, 270, 360, 450] : [40, 250, 340, 410, 480];
  const heads = layout === 'onyx' ? ['Messwert', 'Soll', 'Ist', 'Abweichung'] : ['Measurement', 'Value', 'Norm', 'Std Dev', 'Dev Norm'];
  page.drawRectangle({ x: 36, y: y - 5, width: 523, height: 19, color: rgb(0.8, 0.84, 0.9) });
  heads.forEach((h, i) => draw(h, cols[i], y, { bold: true, size: 10.5 }));
  y -= 24;
  let z = 0;
  for (const r of rows) {
    if (r.group) {
      page.drawRectangle({ x: 36, y: y - 5, width: 523, height: 18, color: rgb(0.88, 0.91, 0.95) });
      draw(r.group, cols[0], y, { bold: true });
      y -= 22;
      z = 0;
      continue;
    }
    if (z++ % 2 === 1) page.drawRectangle({ x: 36, y: y - 5, width: 523, height: 18, color: rgb(0.96, 0.97, 0.98) });
    draw(r.label, cols[0], y);
    if (layout === 'onyx') {
      draw(fmt(r.norm, comma), cols[1], y);
      if (r.value !== null) {
        draw(fmt(r.value, comma), cols[2], y, { bold: true });
        const d = r.value - r.norm;
        draw(`${d > 0 ? '+' : ''}${fmt(d, comma)}`, cols[3], y);
      } else draw('-', cols[2], y);
    } else {
      if (r.value !== null) {
        draw(`${fmt(r.value)} ${r.unit}`, cols[1], y, { bold: true });
        draw(fmt((r.value - r.norm) / r.sd), cols[4], y);
      }
      draw(fmt(r.norm), cols[2], y);
      draw(fmt(r.sd), cols[3], y);
    }
    y -= 22;
  }
  y -= 10;
  draw(layout === 'onyx' ? 'Ausdruck zu Demonstrationszwecken' : 'Report generated for demonstration purposes only', 40, y, { size: 8, color: rgb(0.4, 0.4, 0.4) });
  return Buffer.from(await doc.save({ useObjectStreams: false, addDefaultPage: false }));
}

async function genPdfs() {
  const dRows = withValues(DOLPHIN, { sna: 81.2, snb: 78.5, anb: 2.7, wits: null, fma: 27.9, snmp: 34.2, lafh: 53.8, u1sn: 101.6, impa: 92.4, interincisal: 133.5, nla: 105.5, eUpper: -3.0, eLower: -0.5 }, { Overjet: 3.0, Overbite: 2.0, 'Z-angle': 74.0 });
  const oRows = withValues(ONYX, { sna: 83.1, snb: 80.7, anb: 2.4, snmp: 29.9, fma: 22.8, wits: 1.5, lafh: 56.3, u1sn: null, impa: 96.7, interincisal: 127.4, nla: 98.6, eUpper: -5.5, eLower: -1.0 }, { 'NL-NSL': 7.6, Overjet: 3.4, Overbite: 3.9 });
  for (const [layout, rows] of [['dolphin', dRows], ['onyx', oRows]]) {
    const id = `ceph-${layout}-textpdf`;
    const buf = await makePdf(layout, rows);
    await writeFile(path.join(OUT, `${id}.pdf`), buf);
    await writeFile(path.join(OUT, `${id}.json`), JSON.stringify(cephTruth(id, layout, 'textpdf', 0, 595, 842, rows)) + '\n');
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// DICOM (explicit VR little endian, hand built)

function dicomElement(group, elem, vr, value) {
  let data = Buffer.isBuffer(value) ? value : Buffer.from(value, 'latin1');
  if (data.length % 2) data = Buffer.concat([data, Buffer.from(vr === 'UI' ? [0] : [0x20])]);
  const head = Buffer.alloc(vr === 'OB' || vr === 'OW' || vr === 'UN' || vr === 'SQ' || vr === 'UT' ? 12 : 8);
  head.writeUInt16LE(group, 0);
  head.writeUInt16LE(elem, 2);
  head.write(vr, 4, 'latin1');
  if (head.length === 12) head.writeUInt32LE(data.length, 8);
  else head.writeUInt16LE(data.length, 6);
  return Buffer.concat([head, data]);
}
const u16 = (n) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n, 0);
  return b;
};

async function genDicom() {
  const meta = [
    dicomElement(0x0002, 0x0001, 'OB', Buffer.from([0, 1])),
    dicomElement(0x0002, 0x0002, 'UI', '1.2.840.10008.5.1.4.1.1.7'),
    dicomElement(0x0002, 0x0003, 'UI', '1.2.826.0.1.3680043.8.498.1'),
    dicomElement(0x0002, 0x0010, 'UI', '1.2.840.10008.1.2.1'),
  ];
  const metaBody = Buffer.concat(meta);
  const groupLen = Buffer.alloc(4);
  groupLen.writeUInt32LE(metaBody.length, 0);
  const dataset = [
    dicomElement(0x0008, 0x0005, 'CS', 'ISO_IR 100'),
    dicomElement(0x0008, 0x0020, 'DA', '20240131'),
    dicomElement(0x0010, 0x0010, 'PN', 'DOE^JANE^A'),
    dicomElement(0x0010, 0x0020, 'LO', 'P-2201'),
    dicomElement(0x0010, 0x0030, 'DA', '19850312'),
    dicomElement(0x0010, 0x0040, 'CS', 'F'),
    dicomElement(0x0010, 0x1010, 'AS', '039Y'),
    dicomElement(0x0028, 0x0010, 'US', u16(512)),
    dicomElement(0x0028, 0x0011, 'US', u16(512)),
  ];
  const buf = Buffer.concat([Buffer.alloc(128), Buffer.from('DICM', 'latin1'), dicomElement(0x0002, 0x0000, 'UL', groupLen), metaBody, ...dataset]);
  await writeFile(path.join(OUT, 'dicom-explicit.dcm'), buf);
  const truth = { kind: 'dicom', id: 'dicom-explicit', tags: { name: 'JANE A DOE', nameRaw: 'DOE^JANE^A', id: 'P-2201', birthDate: '1985-03-12', sex: 'F', age: '039Y', ageYears: 39, studyDate: '2024-01-31', charset: 'ISO_IR 100' } };
  await writeFile(path.join(OUT, 'dicom-explicit.json'), JSON.stringify(truth) + '\n');
}

// ---------------------------------------------------------------------------------------------------------------------

async function main() {
  await rm(OUT, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await genCephPictures();
  await genXrays();
  await genPdfs();
  await genDicom();
  const names = (await readdir(OUT)).sort();
  let total = 0;
  for (const n of names) {
    const s = (await stat(path.join(OUT, n))).size;
    total += s;
    console.log(`${n.padEnd(36)} ${String(s).padStart(8)} B`);
  }
  console.log(`\n${names.length} files, total ${(total / 1024).toFixed(0)} KB (${(total / 1048576).toFixed(2)} MB)`);
  if (total > 4.5 * 1048576) {
    console.error('WARNING: fixtures exceed 4.5 MB');
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
