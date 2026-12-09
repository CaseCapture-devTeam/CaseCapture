import { describe, expect, it } from 'vitest';
import { proposeOutcome, proposePeriapical, proposePulpal, readableTests, rootTreated, testsDisagree } from './diagnosis';

const pulp = (x: Record<string, unknown>) => proposePulpal(x);

describe('suggested pulpal diagnosis from the pulp tests (AAE terminology)', () => {
  it('suggests nothing without a readable test, and nothing when the control tooth did not respond', () => {
    expect(pulp({})).toBeUndefined();
    expect(pulp({ spont: 'yes' })).toBeUndefined();
    expect(pulp({ cold: 'unreliable', ept: 'unreliable' })).toBeUndefined();
    expect(pulp({ cold: 'none', ept: 'none', control: 'none' })).toBeUndefined();
    expect(pulp({ cold: 'lingering', control: 'none' })).toBeUndefined();
  });

  it('no response to every readable test → pulp necrosis, saying whether the control tooth was normal', () => {
    const withControl = pulp({ cold: 'none', ept: 'none', control: 'normal' })!;
    expect(withControl.value).toBe('necrosis');
    expect(withControl.reason.en).toContain('no response to cold and the electric pulp test');
    expect(withControl.reason.en).toContain('control tooth responded normally');
    const noControl = pulp({ cold: 'none' })!;
    expect(noControl.value).toBe('necrosis');
    expect(noControl.reason.en).toContain('control tooth was not recorded');
    expect(noControl.reason.en).toContain('false negative');
    // an unreliable test does not count as a "no response"
    expect(pulp({ cold: 'none', heat: 'unreliable', control: 'normal' })!.value).toBe('necrosis');
  });

  it('the tests disagree → nothing is suggested', () => {
    expect(pulp({ cold: 'none', ept: 'normal', control: 'normal' })).toBeUndefined();
    expect(testsDisagree({ cold: 'none', ept: 'normal' })).toBe(true);
    expect(testsDisagree({ cold: 'none', ept: 'none' })).toBe(false);
    expect(testsDisagree({ cold: 'normal', ept: 'unreliable' })).toBe(false);
  });

  it('a lingering response, or pain without a stimulus → symptomatic irreversible pulpitis', () => {
    expect(pulp({ cold: 'lingering', control: 'normal' })!.value).toBe('sip');
    expect(pulp({ heat: 'lingering' })!.value).toBe('sip');
    const spont = pulp({ cold: 'normal', spont: 'yes', control: 'normal' })!;
    expect(spont.value).toBe('sip');
    expect(spont.reason.en).toContain('pain without a stimulus');
    // lingering wins over an exaggerated response
    expect(pulp({ cold: 'exaggerated', heat: 'lingering' })!.value).toBe('sip');
  });

  it('an exaggerated response that stops at once → reversible pulpitis; all normal → normal pulp', () => {
    expect(pulp({ cold: 'exaggerated', control: 'normal', spont: 'no' })!.value).toBe('reversible');
    expect(pulp({ cold: 'exaggerated', control: 'normal', spont: 'no' })!.reason.en).toContain('no spontaneous pain');
    const normal = pulp({ cold: 'normal', ept: 'normal', control: 'normal', spont: 'no' })!;
    expect(normal.value).toBe('normal');
    expect(normal.reason.en).toBe('cold and the electric pulp test responded normally, no spontaneous pain');
    expect(pulp({ cold: 'normal' })!.reason.en).toBe('cold responded normally');
  });

  it('a tooth the tooth chart marks as root canal treated is “previously treated”, never necrosis, whatever the tests say', () => {
    const chart = { teeth: { '36': { status: ['rct'] }, '46': { status: ['caries'] } } };
    const treated = pulp({ tooth: ['36'], chart, cold: 'none', ept: 'none', control: 'normal' })!;
    expect(treated.value).toBe('treated');
    expect(treated.reason.en).toContain('root canal treated');
    expect(treated.reason.ar).toMatch(/[؀-ۿ]/);
    expect(pulp({ tooth: ['36'], chart })!.value).toBe('treated'); // even with no test at all
    expect(pulp({ tooth: ['36'], chart, cold: 'lingering', control: 'none' })!.value).toBe('treated');
    // another tooth, a tooth with another status, no chart, or no tooth: as before
    expect(pulp({ tooth: ['46'], chart, cold: 'none', control: 'normal' })!.value).toBe('necrosis');
    expect(pulp({ tooth: ['16'], chart, cold: 'none', control: 'normal' })!.value).toBe('necrosis');
    expect(pulp({ cold: 'none', control: 'normal' })!.value).toBe('necrosis');
    expect(pulp({ tooth: ['36'], cold: 'none', control: 'normal' })!.value).toBe('necrosis');
    expect(rootTreated({ tooth: ['36'], chart })).toBe(true);
    expect(rootTreated({ tooth: ['36'], chart: 'garbage' })).toBe(false);
    expect(rootTreated({ tooth: [], chart })).toBe(false);
  });

  it('never suggests asymptomatic irreversible pulpitis, or previously initiated, from the tests alone', () => {
    const values = new Set<string>();
    for (const cold of [undefined, 'normal', 'exaggerated', 'lingering', 'none', 'unreliable']) for (const ept of [undefined, 'normal', 'none']) for (const spont of [undefined, 'yes', 'no']) {
      const p = pulp({ cold, ept, spont, control: 'normal' });
      if (p) values.add(p.value);
    }
    expect([...values].sort()).toEqual(['necrosis', 'normal', 'reversible', 'sip']);
  });

  it('writes the reason in Arabic too', () => {
    expect(pulp({ cold: 'none', control: 'normal' })!.reason.ar).toContain('لا استجابة لـ البرودة');
    expect(readableTests({ cold: 'normal', heat: 'unreliable', ept: 'none' }).map((t) => t.key)).toEqual(['cold', 'ept']);
  });
});

describe('suggested periapical diagnosis from the findings', () => {
  const per = (x: Record<string, unknown>) => proposePeriapical(x);

  it('a sinus tract → chronic apical abscess; swelling with pain or tenderness → acute apical abscess', () => {
    expect(per({ soft: 'sinus' })!.value).toBe('caa');
    expect(per({ soft: 'sinus', percussion: 'tender' })!.value).toBe('caa');
    expect(per({ soft: 'swelling', percussion: 'tender' })!.value).toBe('aaa');
    expect(per({ soft: 'swelling', spont: 'yes' })!.value).toBe('aaa');
    expect(per({ soft: 'swelling', palpation: 'tender' })!.value).toBe('aaa');
    // swelling with nothing else: not enough to say
    expect(per({ soft: 'swelling' })).toBeUndefined();
    expect(per({ soft: 'swelling', percussion: 'normal', palpation: 'normal' })).toBeUndefined();
  });

  it('swelling is never beside “asymptomatic apical periodontitis”: with no pain or tenderness nothing is proposed', () => {
    expect(per({ soft: 'swelling', percussion: 'normal', palpation: 'normal', pai: '4' })).toBeUndefined();
    expect(per({ soft: 'swelling', percussion: 'normal', pai: '5' })).toBeUndefined();
    expect(per({ soft: 'swelling', pai: '4' })).toBeUndefined();
    expect(per({ soft: 'swelling', percussion: 'tender', pai: '4' })!.value).toBe('aaa');
    expect(per({ soft: 'sinus', percussion: 'normal', pai: '4' })!.value).toBe('caa');
    expect(per({ soft: 'none', percussion: 'normal', pai: '4' })!.value).toBe('aap');
  });

  it('tender to percussion, palpation or biting → symptomatic apical periodontitis, naming what hurt', () => {
    expect(per({ percussion: 'tender' })!.value).toBe('sap');
    expect(per({ palpation: 'tender' })!.value).toBe('sap');
    expect(per({ bite: 'painful' })!.value).toBe('sap');
    expect(per({ percussion: 'tender', bite: 'painful' })!.reason.en).toContain('painful on percussion and biting');
    expect(per({ percussion: 'tender', pai: '5' })!.value).toBe('sap');
  });

  it('PAI 3 or more without tenderness → asymptomatic apical periodontitis; PAI 2 and under or none, not tender → normal', () => {
    expect(per({ percussion: 'normal', pai: '3' })!.value).toBe('aap');
    expect(per({ palpation: 'normal', pai: '4' })!.value).toBe('aap');
    expect(per({ pai: '4' })).toBeUndefined(); // nothing about tenderness: not enough
    expect(per({ percussion: 'normal', palpation: 'normal', pai: '2' })!.value).toBe('normal');
    expect(per({ percussion: 'normal', palpation: 'normal', pai: '2' })!.reason.en).toBe('not tender to percussion or palpation, PAI 2');
    expect(per({ percussion: 'normal', palpation: 'normal' })!.value).toBe('normal');
    expect(per({ percussion: 'normal', palpation: 'normal', soft: 'none' })!.value).toBe('normal');
    // only one of the two answered is not enough for “normal”
    expect(per({ percussion: 'normal' })).toBeUndefined();
    expect(per({ percussion: 'normal', palpation: 'normal', bite: 'painful' })!.value).toBe('sap');
  });

  it('never suggests condensing osteitis', () => {
    const seen = new Set<string>();
    for (const percussion of [undefined, 'normal', 'tender']) for (const soft of [undefined, 'none', 'swelling', 'sinus']) for (const pai of [undefined, '1', '3', '5']) {
      const p = per({ percussion, soft, pai, palpation: percussion });
      if (p) seen.add(p.value);
    }
    expect(seen.has('osteitis')).toBe(false);
  });
});

describe('outcome at the review from the periapical index', () => {
  const out = (pre: string | undefined, post: string | undefined, symptoms?: string) => proposeOutcome({ pre, post, symptoms });

  it('needs the PAI at the review', () => {
    expect(out('4', undefined)).toBeUndefined();
    expect(out(undefined, undefined)).toBeUndefined();
  });

  it('PAI 2 or less at the review → healed (also when it was healthy before), but not when symptoms are present', () => {
    expect(out('4', '1')!.value).toBe('healed');
    expect(out('4', '2')!.value).toBe('healed');
    expect(out('4', '2')!.reason.en).toBe('PAI 2 at the review: no periapical disease is seen (it was 4 before treatment)');
    expect(out(undefined, '1')!.value).toBe('healed');
    expect(out('1', '1')!.value).toBe('healed');
    expect(out('4', '2', 'present')).toBeUndefined();
    expect(out('4', '1', 'none')!.value).toBe('healed');
  });

  it('PAI 3 or more: lower than before → healing; not lower → not healed; disease where there was none → not healed', () => {
    expect(out('5', '3')!.value).toBe('healing');
    expect(out('5', '4')!.value).toBe('healing');
    expect(out('4', '4')!.value).toBe('notHealed');
    expect(out('3', '5')!.value).toBe('notHealed');
    expect(out('2', '3')!.value).toBe('notHealed');
    expect(out('1', '4')!.reason.en).toContain('disease has appeared');
    // no value before treatment: nothing to compare with
    expect(out(undefined, '4')).toBeUndefined();
  });
});
