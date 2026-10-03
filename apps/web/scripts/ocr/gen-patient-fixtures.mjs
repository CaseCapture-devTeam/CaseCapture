/* global Buffer, console, process */
// Adds a FEW patient-detail fixtures (cards, a table, an Arabic card, a text PDF) next to the committed ones in ./fixtures/.
//
// Run:  node apps/web/scripts/ocr/gen-patient-fixtures.mjs        (from the repo root, or from apps/web: node scripts/ocr/gen-patient-fixtures.mjs)
//
// It only WRITES the files listed below and never deletes or rewrites anything else: the committed fixtures of gen-fixtures.mjs
// (their glyph shapes depend on the fonts of the machine that made them) stay exactly as they are.
//   card-01-patient-card      a clinic card: a clinic line and a doctor line above the patient, labels with values on one line
//   card-02-label-column      a screenshot-style table: label column, value column, one value missing
//   card-03-header-row        a header row (Name / DOB / Sex / ID) with the values in the row beneath
//   card-04-arabic-card       an Arabic card: labels on the right, values to their left
//   card-05-us-dates          month-first dates: an unambiguous exam date tells how the birth date is written
//   patient-report-textpdf    a PDF with a real text layer

import { writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import sharp from 'sharp';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'fixtures');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const FONT = "'Segoe UI', Arial, Helvetica, 'DejaVu Sans', sans-serif";
const FONT_AR = "'Segoe UI', Tahoma, Arial, 'DejaVu Sans', sans-serif";

const text = (x, y, s, { size = 30, fill = '#1d1d1d', weight = 'normal', anchor = 'start', rtl = false } = {}) =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="${weight}" text-anchor="${anchor}"${rtl ? ' direction="rtl"' : ''} xml:space="preserve">${esc(s)}</text>`;
const rect = (x, y, w, h, fill) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
const svg = (w, h, body, family = FONT) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${family}">${body}</svg>`;

async function writePicture(id, arrangement, w, h, body, fields, family) {
  const buf = await sharp(Buffer.from(svg(w, h, body, family))).jpeg({ quality: 80, mozjpeg: true, chromaSubsampling: '4:2:0' }).toBuffer();
  await writeFile(path.join(OUT, `${id}.jpg`), buf);
  await writeFile(path.join(OUT, `${id}.json`), JSON.stringify({ kind: 'xray', id, arrangement, width: w, height: h, fields }) + '\n');
  console.log(`${id}.jpg`.padEnd(34), String(buf.length).padStart(7), 'B');
}

async function cards() {
  // 1. a clinic card
  await writePicture(
    'card-01-patient-card',
    'clinic-card',
    1000,
    620,
    rect(0, 0, 1000, 620, '#f7f7f2') +
      text(50, 62, 'Smile Dental Clinic', { size: 36, weight: 'bold' }) +
      text(640, 62, 'Dr. Ahmed Hassan', { size: 26 }) +
      rect(50, 86, 900, 2, '#555555') +
      text(50, 165, 'Patient Name: Mona Hassan Ali') +
      text(50, 220, 'Date of Birth: 07/11/1988') +
      text(50, 275, 'Age: 37') +
      text(50, 330, 'Sex: Female') +
      text(50, 385, 'File No: C-20457') +
      text(50, 455, 'Phone: 0100 123 4567', { size: 26, fill: '#444444' }),
    { name: 'Mona Hassan Ali', dob: '07-11-1988', age: '37 Y', gender: 'Female', fileNo: 'C-20457' },
  );

  // 2. label column + value column (screenshot), the sex is left empty
  const labels = ['Patient Name', 'Birth Date', 'Gender', 'Patient ID', 'Age'];
  const values = ['Khaled Mansour', '23-01-1979', '', 'MD-90311', '47'];
  await writePicture(
    'card-02-label-column',
    'label-value-columns',
    1200,
    620,
    rect(0, 0, 1200, 620, '#eef1f5') +
      rect(60, 60, 1080, 500, '#ffffff') +
      labels.map((l, i) => text(120, 150 + i * 80, l, { size: 28, fill: '#667085' })).join('') +
      values.map((v, i) => (v ? text(520, 150 + i * 80, v, { size: 30 }) : '')).join(''),
    { name: 'Khaled Mansour', dob: '23-01-1979', fileNo: 'MD-90311', age: '47 Y' },
  );

  // 3. header row with the values in the row beneath
  await writePicture(
    'card-03-header-row',
    'header-and-value-row',
    1400,
    420,
    rect(0, 0, 1400, 420, '#ffffff') +
      rect(40, 100, 1320, 60, '#e4e7ec') +
      text(80, 142, 'Name', { weight: 'bold' }) +
      text(560, 142, 'DOB', { weight: 'bold' }) +
      text(820, 142, 'Sex', { weight: 'bold' }) +
      text(1000, 142, 'ID', { weight: 'bold' }) +
      text(80, 222, 'Yusuf Ibrahim Nasser') +
      text(560, 222, '15/12/2003') +
      text(820, 222, 'Male') +
      text(1000, 222, 'Y-5520'),
    { name: 'Yusuf Ibrahim Nasser', dob: '15-12-2003', gender: 'Male', fileNo: 'Y-5520' },
  );

  // 4. an Arabic card
  const ar = ['الاسم: سارة خالد محمود', 'تاريخ الميلاد: 21/09/1995', 'الجنس: أنثى', 'رقم الملف: 8841'];
  await writePicture(
    'card-04-arabic-card',
    'arabic-card',
    1200,
    520,
    rect(0, 0, 1200, 520, '#fbfaf6') + ar.map((s, i) => text(1120, 120 + i * 90, s, { size: 38, rtl: true, anchor: 'start' })).join(''),
    { name: 'سارة خالد محمود', dob: '21-09-1995', gender: 'Female', fileNo: '8841' },
    FONT_AR,
  );

  // 5. month-first dates
  await writePicture(
    'card-05-us-dates',
    'us-dates',
    1000,
    480,
    rect(0, 0, 1000, 480, '#ffffff') +
      text(60, 110, 'Name: Daniel Brown') +
      text(60, 175, 'DOB: 04/03/1992') +
      text(60, 240, 'Sex: M') +
      text(60, 330, 'Exam Date: 03/25/2024', { size: 26, fill: '#555555' }),
    { name: 'Daniel Brown', dob: '03-04-1992', gender: 'Male' },
  );
}

async function pdf() {
  const doc = await PDFDocument.create();
  doc.setCreationDate(new Date(0));
  doc.setModificationDate(new Date(0));
  doc.setProducer('CaseCapture fixtures');
  doc.setCreator('CaseCapture fixtures');
  doc.setTitle('patient-report-textpdf');
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const draw = (s, x, y, o = {}) => page.drawText(s, { x, y, size: o.size ?? 12, font: o.bold ? bold : font, color: rgb(0.05, 0.05, 0.05) });
  draw('Demo Dental Centre - Patient Report', 50, 790, { size: 18, bold: true });
  draw('Referring Doctor: Dr. Samir Ali', 50, 760);
  draw('Report date: 02/10/2026', 380, 760);
  const rows = [
    ['Patient Name:', 'Laila Farouk'],
    ['Date of Birth:', '1984-06-30'],
    ['Age:', '42'],
    ['Sex:', 'Female'],
    ['File No:', 'LF-1043'],
  ];
  rows.forEach(([k, v], i) => {
    draw(k, 50, 700 - i * 26, { bold: true });
    draw(v, 190, 700 - i * 26);
  });
  draw('Findings: see attached radiographs.', 50, 540, { size: 10 });
  const buf = Buffer.from(await doc.save({ useObjectStreams: false, addDefaultPage: false }));
  await writeFile(path.join(OUT, 'patient-report-textpdf.pdf'), buf);
  const truth = { kind: 'xray', id: 'patient-report-textpdf', arrangement: 'text-pdf', fields: { name: 'Laila Farouk', dob: '30-06-1984', age: '42 Y', gender: 'Female', fileNo: 'LF-1043' } };
  await writeFile(path.join(OUT, 'patient-report-textpdf.json'), JSON.stringify(truth) + '\n');
  console.log('patient-report-textpdf.pdf'.padEnd(34), String(buf.length).padStart(7), 'B');
}

async function main() {
  await mkdir(OUT, { recursive: true });
  await cards();
  await pdf();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
