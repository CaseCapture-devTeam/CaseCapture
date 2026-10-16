import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'vitest';
import { renderPatientPage } from './template';
import type { PageContent, PageLine, PageTooth } from './content';

/**
 * Not a test: with PATIENT_VIEW_PICTURES=1 it writes a made-up patient page (both languages) to apps/web/e2e/.generated/patient-view-page.html, which the browser
 * spec `e2e/patient-view-translate.spec.ts` encrypts and opens in the viewer to take its pictures. Without the switch it is skipped.
 */
const line = (key: string, text: string): PageLine => ({ key, text, source: 'plain', auto: text });
const tooth = (lang: 'en' | 'ar'): PageTooth => ({
  fdi: '16',
  label: '16',
  name: lang === 'ar' ? 'الرحى الأولى العلوية اليمنى' : 'Upper right first molar',
  state: 'now',
  found: [],
  plan: [],
  steps: [{ key: 's:p:0|crown', text: lang === 'ar' ? 'تاج' : 'Crown', status: 'now' }],
  photos: [],
});
const content = (lang: 'en' | 'ar'): PageContent =>
  ({
    v: 1,
    lang,
    clinic: { name: 'Noor Dental', doctor: 'Dr Sara Hassan', logo: null },
    firstName: 'Mona',
    photos: [],
    found: [line('f:x', lang === 'ar' ? 'تسوّس في أحد الأضراس' : 'A cavity in one of your molars')],
    teeth: { system: 'FDI', dentition: 'permanent', items: [tooth(lang)] },
    stages: [
      {
        id: 'p:0',
        title: line('t:p:0', lang === 'ar' ? 'المرحلة الأولى: علاج الضرس' : 'First stage: treating the molar'),
        owner: null,
        state: 'current',
        steps: [
          { ...line('s:p:0|rct', lang === 'ar' ? 'علاج العصب' : 'Root canal treatment'), status: 'done' },
          { ...line('s:p:0|crown', lang === 'ar' ? 'تاج' : 'Crown'), status: 'now' },
        ],
      },
    ],
    progress: { done: 1, total: 2, percent: 50 },
    milestone: 'half',
    nextVisit: lang === 'ar' ? 'الأحد 25 أكتوبر' : 'Sunday 25 October',
    whatsapp: '201001234567',
    madeWith: true,
  }) as unknown as PageContent;

describe.skipIf(process.env.PATIENT_VIEW_PICTURES !== '1')('the made-up page for the viewer pictures', () => {
  it('is written to e2e/.generated', () => {
    const file = resolve(__dirname, '../../../e2e/.generated/patient-view-page.html');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, renderPatientPage({ en: content('en'), ar: content('ar') }, {}, { origin: 'http://127.0.0.1' }));
  });
});
