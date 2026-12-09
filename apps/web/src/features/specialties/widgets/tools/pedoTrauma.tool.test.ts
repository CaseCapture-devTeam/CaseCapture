import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { interpret, parseWidgetData, toTable } from '../schema';
import { chipProblems, chipTexts, expectBothLanguages } from './chipsKit.testkit';
import { FOLLOW_UP, TRAUMA_SCHEMA, followUpFor, traumaReview, tool } from './pedoTrauma.tool';

const group = (g: Record<string, unknown>) => ({ teeth: [{ id: 'a', ...g }] });
const first = (data: unknown) => interpret(TRAUMA_SCHEMA, data).groups.teeth[0];
const pagesOf = (data: unknown, lang: 'en' | 'ar' = 'en') => {
  const c = blankCase(getSpecialty('pedo'));
  c.output = { ...c.output, lang };
  return tool.def.pages!(data, { c });
};

describe('avulsion: extra-oral dry time (IADT 2020 groups)', () => {
  const dry = (min: number) => first(group({ tooth: ['21'], injury: 'avulsion', dryMinutes: min })).fields.dryMinutes;

  it('15 minutes or less, over 15 to under 60, exactly 60, over 60 — every edge on both sides', () => {
    expect(dry(0)).toMatchObject({ status: 'normal', interpretation: { en: expect.stringContaining('About 15 minutes or less') } });
    expect(dry(15)).toMatchObject({ status: 'normal' });
    expect(dry(15.4)).toMatchObject({ value: 15, status: 'normal' }); // whole minutes: the reading is rounded before the bands apply
    expect(dry(16)).toMatchObject({ status: 'high', interpretation: { en: expect.stringContaining('Under 60 minutes') } });
    expect(dry(59)).toMatchObject({ status: 'high', interpretation: { en: expect.stringContaining('Under 60 minutes') } });
    expect(dry(60)).toMatchObject({ status: 'high', interpretation: { en: expect.stringContaining('Exactly 60 minutes') } });
    expect(dry(61)).toMatchObject({ status: 'flag', interpretation: { en: expect.stringContaining('Over 60 minutes') } });
    expect(dry(240)).toMatchObject({ status: 'flag' });
  });

  it('an impossible dry time is kept aside, not used', () => {
    const parsed = parseWidgetData(TRAUMA_SCHEMA, group({ dryMinutes: 2000, tooth: ['21'] }));
    expect((parsed.teeth as Record<string, unknown>[])[0].dryMinutes).toBeUndefined();
    expect(JSON.stringify(parsed._flagged ?? parsed.teeth)).toContain('2000');
  });

  it('the storage medium: milk, HBSS, saliva, saline and replanting at the site are normal; water and air-dried are flagged', () => {
    const storage = (v: string) => first(group({ tooth: ['21'], injury: 'avulsion', storage: v })).fields.storage.status;
    for (const v of ['replanted', 'milk', 'hbss', 'saliva', 'saline']) expect(storage(v), v).toBe('normal');
    for (const v of ['water', 'dry']) expect(storage(v), v).toBe('flag');
    expect(storage('other')).toBe('none');
  });
});

describe('the follow-up schedule the app proposes from the IADT 2020 tables', () => {
  const sched = (injury: string, tooth: string, apex?: string) => followUpFor(injury, tooth, apex)?.id;

  it('permanent teeth: every injury type gives its schedule', () => {
    expect(sched('infraction', '11')).toBe('none');
    expect(sched('enamel', '11')).toBe('permEnamel');
    expect(sched('enameldentin', '11')).toBe('permEnamel');
    expect(sched('complicated', '11')).toBe('permComplicated');
    expect(sched('crownroot', '11')).toBe('permCrownRoot');
    expect(sched('root', '11')).toBe('permRoot');
    expect(sched('concussion', '11')).toBe('permConcussion');
    expect(sched('subluxation', '11')).toBe('permSubluxation');
    for (const k of ['extrusion', 'lateral', 'intrusion']) expect(sched(k, '36'), k).toBe('permLuxation');
    expect(sched('avulsion', '11', 'closed')).toBe('permAvulsion');
    expect(sched('avulsion', '11', 'open')).toBe('permAvulsionOpen');
  });

  it('an avulsion without root development shows the more frequent open-apex schedule and says so', () => {
    const p = followUpFor('avulsion', '11', undefined)!;
    expect(p.id).toBe('permAvulsionOpen');
    expect(p.reason.en).toContain('Root development is not recorded');
    expect(p.reason.ar).toMatch(/[؀-ۿ]/);
  });

  it('primary teeth have their own, shorter schedules; an avulsed primary tooth is never replanted', () => {
    expect(sched('infraction', '51')).toBe('none');
    expect(sched('enamel', '51')).toBe('none');
    expect(sched('enameldentin', '61')).toBe('primEnamelDentin');
    expect(sched('concussion', '74')).toBe('primSoft');
    expect(sched('subluxation', '74')).toBe('primSoft');
    for (const k of ['complicated', 'crownroot', 'root', 'extrusion']) expect(sched(k, '52'), k).toBe('primYear');
    expect(sched('lateral', '52')).toBe('primLuxation');
    expect(sched('intrusion', '52')).toBe('primIntrusion'); // IADT 2020 part 3, table 11: also at 6 years of age after a severe intrusion
    expect(followUpFor('intrusion', '52', undefined)!.reason.en).toContain('severe intrusion again at 6 years of age');
    expect(sched('alveolar', '52')).toBe('primAlveolar');
    expect(sched('alveolar', '36')).toBe('permAlveolar');
    expect(FOLLOW_UP.permAlveolar.en).toBe('4 weeks (splint removal), 6–8 weeks, 4 months, 6 months, 1 year, then yearly for at least 5 years');
    expect(sched('avulsion', '81')).toBe('primAvulsion');
    expect(followUpFor('avulsion', '81', undefined)!.reason.en).toContain('is not replanted');
    // root development is ignored for a primary tooth
    expect(sched('avulsion', '81', 'closed')).toBe('primAvulsion');
  });

  it('nothing is proposed without a tooth or an injury; every schedule has English and Arabic wording', () => {
    expect(followUpFor(undefined, '11', undefined)).toBeUndefined();
    expect(followUpFor('root', undefined, undefined)).toBeUndefined();
    expect(followUpFor('mystery', '11', undefined)).toBeUndefined();
    for (const [id, s] of Object.entries(FOLLOW_UP)) {
      expect(s.en, id).toBeTruthy();
      expect(s.ar, id).toMatch(/[؀-ۿ]/);
    }
  });

  it('inside a tooth group the proposal is suggested, never stored by itself, and the dentist’s choice is what prints', () => {
    const g = { tooth: ['21'], injury: 'lateral' };
    expect(first(group(g)).fields.followUp).toMatchObject({ filled: false, proposal: { suggested: { value: 'permLuxation' } } });
    const accepted = { ...g, followUp: { value: 'permLuxation', decision: 'accepted', suggested: 'permLuxation' } };
    expect(first(group(accepted)).fields.followUp).toMatchObject({ filled: true, value: 'permLuxation' });
    const other = { ...g, followUp: { value: 'permSubluxation', decision: 'overridden', suggested: 'permLuxation' } };
    const rows = JSON.stringify(toTable(TRAUMA_SCHEMA, group(other), 'en').rows);
    expect(rows).toContain('2 weeks, 12 weeks, 6 months, 1 year');
    expect(rows).not.toContain('2 weeks, 4 weeks, 8 weeks');
    // no tooth: the proposal says what it needs
    expect(first({ teeth: [{ id: 'a', injury: 'lateral' }] }).fields.followUp.missing?.length).toBe(1);
  });
});

describe('prompts', () => {
  it('avulsion: dry time and root development are asked for; an avulsed primary tooth is flagged if replanted', () => {
    const keys = (g: Record<string, unknown>, sib: Record<string, unknown>[] = []) => traumaReview(g, sib).map((n) => `${n.key}:${n.tone}`);
    expect(keys({ tooth: ['21'], injury: 'avulsion' })).toEqual(['dry:info', 'apex:info']);
    expect(keys({ tooth: ['21'], injury: 'avulsion', dryMinutes: 30, rootMaturity: 'closed' })).toEqual([]);
    expect(keys({ tooth: ['51'], injury: 'avulsion', dryMinutes: 30 })).toEqual([]);
    expect(keys({ tooth: ['51'], injury: 'avulsion', dryMinutes: 30, emergency: ['replant'] })).toEqual(['primaryReplant:flag']);
    expect(keys({ tooth: ['21'], injury: 'root' })).toEqual([]);
  });

  it('the same tooth listed twice with a luxation injury: the luxation schedule prevails', () => {
    const a = { id: 'a', tooth: ['21'], injury: 'enameldentin' };
    const b = { id: 'b', tooth: ['21'], injury: 'lateral' };
    expect(traumaReview(a, [a, b]).map((n) => n.key)).toEqual(['combined']);
    expect(traumaReview(b, [a, b]).map((n) => n.key)).toEqual(['combined']);
    const c = { id: 'c', tooth: ['21'], injury: 'complicated' };
    expect(traumaReview(a, [a, c])).toEqual([]);
    expect(traumaReview(a, [a, { id: 'd', tooth: ['22'], injury: 'lateral' }])).toEqual([]);
  });

  it('only the flagged prompt reaches the slide', () => {
    const rows = JSON.stringify(toTable(TRAUMA_SCHEMA, group({ tooth: ['51'], injury: 'avulsion', emergency: ['replant'] }), 'en').rows);
    expect(rows).toContain('An avulsed primary tooth is not replanted');
    expect(JSON.stringify(toTable(TRAUMA_SCHEMA, group({ tooth: ['21'], injury: 'avulsion' }), 'en').rows)).not.toContain('not recorded');
  });
});

describe('the record, its slides and its chips', () => {
  const data = {
    teeth: [
      { id: 'a', tooth: ['21'], injury: 'avulsion', injuryDate: '2026-09-30', injuryTime: '16:40', rootMaturity: 'closed', dryMinutes: 45, storage: 'milk', emergency: ['replant', 'splint', 'antibiotic', 'tetanus'], splintWeeks: 2, followUp: { value: 'permAvulsion', decision: 'accepted', suggested: 'permAvulsion' } },
      { id: 'b', tooth: ['11'], injury: 'complicated', emergency: ['pulp', 'cover'] },
      { id: 'c', tooth: ['52'], injury: 'intrusion' },
    ],
  };

  it('has the thirteen injury types (the twelve of before plus alveolar fracture), and the teeth are one compact table, a row per tooth', () => {
    const repeat = TRAUMA_SCHEMA.sections[0].fields[0];
    const injury = repeat.kind === 'repeat' ? repeat.fields.find((f) => f.key === 'injury') : undefined;
    const options = injury?.kind === 'select' ? injury.options.map((o) => o.value) : [];
    expect(options).toEqual(['infraction', 'enamel', 'enameldentin', 'complicated', 'crownroot', 'root', 'alveolar', 'concussion', 'subluxation', 'extrusion', 'lateral', 'intrusion', 'avulsion']);
    const pages = pagesOf(data);
    expect(pages).toHaveLength(1);
    expect(pages[0].table.rows.map((r) => r[0])).toEqual(['Tooth 21: Avulsion', 'Tooth 11: Complicated crown fracture', 'Tooth 52: Intrusion']);
    const rows = JSON.stringify(pages[0].table.rows[0]);
    for (const needle of ['2026-09-30', '16:40', 'Mature: closed apex', '45', 'Milk', 'Tooth replanted, Flexible splint', '2 weeks, 4 weeks, 3 months, 6 months, 1 year']) expect(rows, needle).toContain(needle);
    expect(pagesOf(data, 'ar')[0].table.rows[0][0]).toBe('السن 21: اقتلاع');
    expectBothLanguages(TRAUMA_SCHEMA, data);
  });

  it('an empty tooth is not a slide', () => {
    expect(pagesOf({ teeth: [{ id: 'x' }] })).toEqual([]);
    expect(pagesOf(undefined)).toEqual([]);
  });

  it('every injury suggests the traumatised-tooth chip and the dental-trauma finding, in the paediatric specialty’s own words', () => {
    expect(chipTexts(TRAUMA_SCHEMA, data, 'pedo')).toEqual(['problem: Traumatized tooth', 'findings: Dental trauma']);
    expect(chipProblems(TRAUMA_SCHEMA, data, 'pedo')).toEqual([]);
  });

  it('is listed for paediatric dentistry, with a norms block that names its sources', () => {
    expect(getSpecialty('pedo').widgets).toEqual(['teeth', 'pedoRisk', 'pedoTrauma', 'pedoPulp', 'teethPlan']);
    expect(tool.norms!.rows.every((r) => r.source)).toBe(true);
    expect(tool.norms!.confirm!.length).toBeGreaterThan(0);
  });
});
