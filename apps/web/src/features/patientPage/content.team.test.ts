import { beforeAll, describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { fixtureCase } from '@/features/export/preview/fixtures';
import type { CaseRecord } from '@/domain/types';
import type { CreditMember } from '@/features/team/credit';
import { loadWordingOf } from './build';
import { patientPageContent, type ContentOptions } from './content';
import { copyOf, hashOne } from './testKit';
import { renderPatientPage } from './template';
import type { PageWording } from './wording';

let wording: PageWording | null = null;
beforeAll(async () => {
  wording = await loadWordingOf('ortho', ['ortho']);
});

const opts = (over: Partial<ContentOptions> = {}): ContentOptions => ({ lang: 'en', photoIds: [], showName: false, say: {}, photos: [], clinic: 'Smile Clinic', doctor: 'Hassan', logo: null, whatsapp: null, madeWith: true, today: '2026-10-06', ...over });

function ortho(): CaseRecord {
  const { c } = fixtureCase('ortho');
  c.steps = { '0': [{ text: 'Extractions', hl: false }], '1': [{ text: 'Space closure', hl: false }], '2': [{ text: 'Debond', hl: false }] };
  return c;
}
const ROSTER: CreditMember[] = [
  { name: 'Hassan Ali', role: 'lead', specialty: { en: 'Orthodontics', ar: 'تقويم الأسنان' } },
  { name: 'Mona Fathy', role: 'contributor', stageIds: ['p:1'] },
  { name: 'Omar Khaled', role: 'viewer' },
];
const make = (c: CaseRecord, over: Partial<ContentOptions> = {}) => patientPageContent(c, getSpecialty('ortho'), wording, opts(over));

describe('the team on the patient page', () => {
  it('is left out unless the dentist asked for it, and with nobody besides the lead', () => {
    const c = ortho();
    expect(make(c, { roster: ROSTER }).team).toBeUndefined();
    expect(make(c, { showTeam: true }).team).toBeUndefined();
    expect(make(c, { showTeam: true, roster: ROSTER.slice(0, 1) }).team).toBeUndefined();
    expect('team' in make(c, { showTeam: true, roster: [] })).toBe(false);
  });

  it('lists the lead first, the colleague with the stage as the patient reads it, and the viewer by name only', () => {
    const c = ortho();
    const content = make(c, { showTeam: true, roster: ROSTER });
    const stageTitle = content.stages.find((s) => s.id === 'p:1')!.title.text;
    expect(content.team!.map((r) => [r.name, r.role])).toEqual([['Dr Hassan Ali', 'lead'], ['Dr Mona Fathy', 'contributor'], ['Dr Omar Khaled', 'viewer']]);
    expect(content.team![1]!.stages).toEqual([stageTitle]);
    expect(content.team![0]!.stages).not.toContain(stageTitle);
    expect(content.team![2]!.stages).toEqual([]);
    expect(content.team![0]!.specialty).toBe('Orthodontics');
  });

  it("uses the dentist's own wording of a stage title, and the page language for the names", () => {
    const c = ortho();
    const content = make(c, { showTeam: true, roster: ROSTER, say: { 't:p:1': 'The closing phase' }, lang: 'ar' });
    expect(content.team![1]!.stages).toEqual(['The closing phase']);
    expect(content.team![0]!.name).toBe('د. Hassan Ali');
    expect(content.team![0]!.specialty).toBe('تقويم الأسنان');
  });

  it('is part of the fingerprint: a new colleague, a changed role or a changed stage changes it; an unrequested team does not', () => {
    const c = ortho();
    const base = hashOne(make(c));
    expect(hashOne(make(c, { roster: ROSTER }))).toBe(base);
    const on = hashOne(make(c, { showTeam: true, roster: ROSTER }));
    expect(on).not.toBe(base);
    expect(hashOne(make(c, { showTeam: true, roster: ROSTER }))).toBe(on);
    expect(hashOne(make(c, { showTeam: true, roster: [...ROSTER, { name: 'Laila Nour', role: 'contributor', stageIds: ['p:2'] }] }))).not.toBe(on);
    expect(hashOne(make(c, { showTeam: true, roster: [ROSTER[0]!, { ...ROSTER[1]!, stageIds: ['p:2'] }, ROSTER[2]!] }))).not.toBe(on);
  });
});

describe('the team section of the page', () => {
  const page = (c: CaseRecord = ortho(), over: Partial<ContentOptions> = {}) => renderPatientPage({ en: make(c, { ...over, lang: 'en' }), ar: make(c, { ...over, lang: 'ar' }) }, {}, {});
  const html = (lang: 'en' | 'ar') => copyOf(page(ortho(), { showTeam: true, roster: ROSTER }), lang);

  it('is a plain list in the page language: names, plain role words, the stages; no script, no link', () => {
    const en = html('en');
    expect(en).toContain('<h2 id="en-h-team">Your treatment team</h2>');
    for (const t of ['Dr Hassan Ali', 'Orthodontics · Your dentist', 'Dr Mona Fathy', 'Specialist', 'Dr Omar Khaled', 'Stages: ']) expect(en, t).toContain(t);
    const section = en.slice(en.indexOf('id="en-h-team"'), en.indexOf('</section>', en.indexOf('id="en-h-team"')));
    expect(section).not.toMatch(/<script|<a |href=/);
    // the viewer has no role word and no stages
    expect(section.match(/<li>/g)).toHaveLength(3);
    const viewer = section.slice(section.indexOf('Dr Omar Khaled'));
    expect(viewer).not.toContain('Specialist');
    expect(viewer).not.toContain('Stages:');
    expect(en).not.toContain('<script');
  });

  it('reads right to left in the Arabic copy with Arabic words only', () => {
    const ar = html('ar');
    expect(ar).toContain('dir="rtl"');
    expect(ar).toContain('<h2 id="ar-h-team">فريق علاجك</h2>');
    expect(ar).toContain('تقويم الأسنان · طبيبك');
    expect(ar).toContain('المراحل: ');
    expect(ar).toContain('أخصائي');
    const section = ar.slice(ar.indexOf('id="ar-h-team"'), ar.indexOf('</section>', ar.indexOf('id="ar-h-team"')));
    expect(section).not.toMatch(/Your dentist|Specialist|Stages|Your treatment team/);
  });

  it('is not on a page that was not asked for it, and comes after the steps and before the next visit', () => {
    const plain = page();
    expect(plain).not.toContain('h-team');
    const withVisit = ortho();
    withVisit.journey = { v: 1, nextVisit: '2026-10-14' } as CaseRecord['journey'];
    const withTeam = copyOf(page(withVisit, { showTeam: true, roster: ROSTER }), 'en');
    expect(withTeam.indexOf('id="en-h-steps"')).toBeLessThan(withTeam.indexOf('id="en-h-team"'));
    expect(withTeam.indexOf('id="en-h-team"')).toBeLessThan(withTeam.indexOf('id="en-h-visit"'));
  });
});
