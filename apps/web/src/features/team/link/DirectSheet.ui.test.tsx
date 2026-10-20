import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SuggestSheet } from '../SuggestSheet';
import { flush, harness, setLanguage } from '../testKit';

const h = harness();
const steps = [{ key: 'access cavity', text: 'Access cavity', status: 'planned' as const }];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => setLanguage('en'));
afterEach(async () => {
  await h.unmount();
  await setLanguage('en');
});

const mount = async (direct: boolean, onSend = vi.fn(async (_c: unknown, _r: string) => true)) => {
  await h.mount(<SuggestSheet open onOpenChange={() => undefined} stageTitle="Phase one" steps={steps as never} presets={[]} direct={direct} onSend={onSend as never} />);
  await flush(50);
  return onSend;
};
const addStep = async (text: string) => {
  await h.type(h.q('input[placeholder="Type a step"], input[type="text"]'), text);
  await h.click(h.btn('Add'));
};

describe('the plan sheet of the link for another app', () => {
  it('changes the plan straight away: no reason is asked, the words say so, and a fixed reason goes with it', async () => {
    const onSend = await mount(true);
    expect(h.body()).toContain('Change the plan: Phase one');
    expect(h.body()).toContain('The change goes into the case as soon as you send it');
    expect(h.q('textarea')).toBeNull();
    const send = () => h.btn('Change the plan') as HTMLButtonElement;
    expect(send().disabled).toBe(true);
    await addStep('Check the bite');
    expect(send().disabled).toBe(false);
    expect(h.body()).toContain('This goes straight into the case. The clinic can undo it.');
    await h.click(send());
    await flush(50);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend.mock.calls[0]![0]).toMatchObject({ add: ['Check the bite'] });
    expect(onSend.mock.calls[0]![1]).toBe('Changed from the clinic system');
  });

  it('the colleague\'s sheet is unchanged: a reason is still required', async () => {
    await mount(false);
    expect(h.q('textarea')).not.toBeNull();
    await addStep('Check the bite');
    expect((h.btn('Send suggestion') as HTMLButtonElement).disabled).toBe(true);
  });

  it('reads in Arabic', async () => {
    await setLanguage('ar');
    await mount(true);
    expect(h.body()).toContain('تغيير الخطة: Phase one');
    expect(h.q('textarea')).toBeNull();
  });
});
