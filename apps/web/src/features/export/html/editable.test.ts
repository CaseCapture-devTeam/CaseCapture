import { describe, expect, it } from 'vitest';
import { chipKey } from '@/lib/chipAlias';
import { buildPreviewContext } from '../context';
import { journeyCase } from '../preview/fixtures';
import { buildInteractiveHtml, caseHtmlData } from './index';
import { EDIT_SCRIPT, addEditable, type EditableOptions } from './editable';

/**
 * The editable case page (the "link for another app"): the very page a share link shows, plus small buttons - and ONLY in editable mode. Every other page is built without the option and must
 * hold nothing of it.
 */

const WORDS = { tick: 'Mark done', untick: 'Mark not done', photo: 'Add a photo to this step', editPlan: 'Edit this plan line', dxPhoto: 'Add a photo to this finding' };

function fixture() {
  const f = journeyCase('ortho', { stages: 4 });
  f.c.plan = [
    { id: 'row-a', label: 'Diagnosis', values: ['Crowding'] },
    { id: 'row-b', label: 'Appliance', values: ['Braces', 'Retainer'] },
    { id: 'row-c', label: 'Empty line', values: [] },
  ];
  f.c.findings = [{ text: 'Deep bite', flag: true }];
  const ctx = buildPreviewContext(f.c, f.sp, f.photos);
  const stepKeys: Record<string, string[]> = {};
  for (const s of ctx.journey.stages) stepKeys[s.id] = s.steps.map((x) => x.key);
  const editable: EditableOptions = { stepKeys, planIds: ['row-a', 'row-b', 'row-c'], dxLines: ['Deep bite', 'Crowding upper'], words: WORDS };
  return { ctx, editable, stepKeys };
}

const count = (html: string, part: string): number => html.split(part).length - 1;

describe('the editable page, new design: a never-grouped case prints its steps as ONE list', () => {
  it('every step of that one list keeps a tick and a camera button that name its OWN stage (a step of a later stage was left without buttons)', async () => {
    window.sessionStorage.setItem('diagnoseProto', 'b');
    try {
      const f = journeyCase('ortho', { stages: 2 });
      // a case the dentist never grouped: no owner, no note, no renamed or added stage
      if (f.c.journey) f.c.journey = { ...f.c.journey, stages: {} };
      const ctx = buildPreviewContext(f.c, f.sp, f.photos);
      ctx.journey = { ...ctx.journey, started: true };
      const merged = ctx.phases.filter((p) => p.steps.length);
      expect(merged).toHaveLength(1); // the one list, made of the steps of both stages
      const stepKeys: Record<string, string[]> = {};
      for (const s of ctx.journey.stages) stepKeys[s.id] = s.steps.map((x) => x.key);
      const stages = Object.keys(stepKeys).filter((id) => stepKeys[id]!.length);
      expect(stages.length).toBeGreaterThan(1);
      const html = await buildInteractiveHtml(ctx, { compact: true, editable: { stepKeys, planIds: [], dxLines: [], words: WORDS } });
      const steps = Object.values(stepKeys).flat().length;
      expect(count(html, 'data-ed="tick"')).toBe(steps);
      expect(count(html, 'data-ed="stepPhoto"')).toBe(steps);
      // the last stage's first step is ticked under ITS stage, not the first one's
      const last = stages[stages.length - 1]!;
      expect(html).toContain(`data-ed="tick" data-stage="${last}" data-step="${stepKeys[last]![0]!}" data-to=`);
    } finally {
      window.sessionStorage.removeItem('diagnoseProto');
    }
  });
});

describe('the editable page', () => {
  it('a page built without the option has nothing of it: no buttons, no style, no script, no message', async () => {
    const { ctx } = fixture();
    const html = await buildInteractiveHtml(ctx, { compact: true });
    for (const part of ['data-ed', 'ed-b', 'ed-chip', 'cc-edit', 'cc-pos', '__ccRestore', 'ed-tick']) expect(html, part).not.toContain(part);
    const data = await caseHtmlData(ctx, { compact: true });
    expect(data).not.toHaveProperty('edit');
    expect(JSON.stringify(data.plan)).not.toContain('"id"');
  });

  it('adds a tick and a camera button to every step of every stage, a pencil to every plan line that has values, and a camera to the diagnosis lines', async () => {
    const { ctx, editable, stepKeys } = fixture();
    const html = await buildInteractiveHtml(ctx, { compact: true, editable });
    const steps = Object.values(stepKeys).flat().length;
    expect(steps).toBeGreaterThan(4);
    expect(count(html, 'data-ed="tick"')).toBe(steps);
    expect(count(html, 'data-ed="stepPhoto"')).toBe(steps);
    expect(count(html, 'data-ed="plan"')).toBe(2); // the line without values is not on the page
    expect(html).toContain('data-row="row-a"');
    expect(html).toContain('data-row="row-b"');
    expect(html).not.toContain('data-row="row-c"');
    // the key finding (a pill on the first screen) takes a photo, and says which line it is
    expect(html).toMatch(/data-ed="dxPhoto" data-line="0"/);
    // every tick names its stage and its STORED step key, and what it would become
    const firstStage = Object.keys(stepKeys)[0]!;
    const firstKey = stepKeys[firstStage]![0]!;
    expect(html).toContain(`data-ed="tick" data-stage="${firstStage}" data-step="${firstKey}" data-to=`);
    // the buttons' names say what they do, with the step
    expect(html).toContain('aria-label="Add a photo to this step: ');
    expect(html).toContain('aria-label="Edit this plan line: Diagnosis"');
    // one script, posting the one message shape; one style; and nothing else is posted
    expect(count(html, EDIT_SCRIPT)).toBe(1);
    expect(EDIT_SCRIPT).toContain("type:'cc-edit',v:1");
    expect(html).toContain('.ed-b{');
  });

  it('a done step reads as pressed and offers "not done"; a step still to do offers "done"', async () => {
    const { ctx, editable } = fixture();
    const html = await buildInteractiveHtml(ctx, { compact: true, editable });
    expect(html).toMatch(/aria-pressed="true"/);
    expect(html).toMatch(/aria-pressed="false"/);
    expect(html).toContain('data-to="planned" aria-pressed="true"');
    expect(html).toContain('data-to="done" aria-pressed="false"');
    expect(html).toContain('aria-label="Mark not done: ');
    expect(html).toContain('aria-label="Mark done: ');
  });

  it('puts what a step is filed under in the attribute, escaped (a quote in a step cannot break the page)', async () => {
    const { ctx, editable } = fixture();
    const stage = Object.keys(editable.stepKeys)[0]!;
    const evil = { ...editable, stepKeys: { ...editable.stepKeys, [stage]: editable.stepKeys[stage]!.map((k, i) => (i === 0 ? 'a"><img src=x onerror=alert(1)>' : k)) } };
    const html = await buildInteractiveHtml(ctx, { compact: true, editable: evil });
    expect(html).not.toContain('<img src=x onerror=alert(1)>');
    expect(html).toContain('a&quot;&gt;&lt;img src=x onerror=alert(1)&gt;');
  });

  it('keeps the place to scroll back to when the page is rebuilt, and nothing when there is none', async () => {
    const { ctx, editable } = fixture();
    const back = await buildInteractiveHtml(ctx, { compact: true, editable: { ...editable, restore: { top: 812.6, left: 0 } } });
    expect(back).toContain('window.__ccRestore={top:813,left:0};');
    const none = await buildInteractiveHtml(ctx, { compact: true, editable: { ...editable, restore: null } });
    expect(none).not.toContain('__ccRestore=');
    expect(addEditable('<html><body>x</body></html>', { top: -4, left: 9 })).toContain('__ccRestore={top:0,left:9}');
    expect(addEditable('no body here', null).endsWith('</script>')).toBe(true);
  });

  it('is Arabic when the case is: the page is right-to-left and the buttons carry the words it was given', async () => {
    const f = journeyCase('ortho', { stages: 4 });
    f.c.output = { ...f.c.output, lang: 'ar' };
    f.c.findings = [{ text: 'عضة عميقة', flag: true }];
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    const stepKeys: Record<string, string[]> = {};
    for (const s of ctx.journey.stages) stepKeys[s.id] = s.steps.map((x) => x.key);
    const words = { tick: 'علم كمنجز', untick: 'علم كغير منجز', photo: 'أضف صورة لهذه الخطوة', editPlan: 'عدل سطر الخطة هذا', dxPhoto: 'أضف صورة لهذه الملاحظة' };
    const html = await buildInteractiveHtml(ctx, { compact: true, editable: { stepKeys, planIds: [], dxLines: ['عضة عميقة'], words } });
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('aria-label="علم كمنجز: ');
    expect(html).toContain('aria-label="أضف صورة لهذه الملاحظة: عضة عميقة"');
  });

  it('the chips of a stage that has no stored key get no buttons (nothing can be sent for them)', async () => {
    const { ctx, editable } = fixture();
    const html = await buildInteractiveHtml(ctx, { compact: true, editable: { ...editable, stepKeys: {} } });
    expect(html).not.toContain('data-ed="tick"');
    expect(html).not.toContain('data-ed="stepPhoto"');
  });

  it('matches a diagnosis line by its words the way chips are compared', async () => {
    const { ctx, editable } = fixture();
    const html = await buildInteractiveHtml(ctx, { compact: true, editable: { ...editable, dxLines: ['  DEEP bite '] } });
    expect(chipKey('  DEEP bite ')).toBe('deep bite');
    expect(html).toMatch(/data-ed="dxPhoto" data-line="0"/);
  });
});
