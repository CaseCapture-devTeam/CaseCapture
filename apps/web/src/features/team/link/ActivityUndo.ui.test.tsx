import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import type { ActivityRow } from '../activity';
import { ActivityPanel } from '../page/ActivityTab';
import { flush, harness, setLanguage } from '../testKit';

const h = harness();
const row = (over: Partial<ActivityRow> = {}): ActivityRow => ({ id: 'a1', at: Date.now(), userId: 'clinic-link', name: 'Clinic system link', mine: false, kind: 'step', text: 'Clinic system link: ticked **Root canal**', isNew: false, ...over });

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => setLanguage('en'));
afterEach(async () => {
  await h.unmount();
  await setLanguage('en');
});

describe('Activity: a change made through the link for another app', () => {
  it('has an Undo for the lead, and one tap asks for it once', async () => {
    const onUndo = vi.fn(async (_row: ActivityRow) => undefined);
    await h.mount(<ActivityPanel rows={[row({ link: { entryId: 'e1', undone: false, canUndo: true } })]} onOpenStage={() => undefined} onUndo={onUndo} />);
    const btn = h.q('[data-testid="activity-undo"]')!;
    expect(btn.textContent).toBe('Undo');
    await h.click(btn);
    await flush(20);
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onUndo.mock.calls[0]![0]).toMatchObject({ link: { entryId: 'e1' } });
  });

  it('has no Undo for a change that was undone, one that cannot be undone, a colleague\'s own row, or a viewer without the power', async () => {
    const onUndo = vi.fn();
    await h.mount(
      <ActivityPanel
        rows={[
          row({ id: 'a1', link: { entryId: 'e1', undone: true, canUndo: false } }),
          row({ id: 'a2', link: { entryId: 'e2', undone: false, canUndo: false }, kind: 'comment' }),
          row({ id: 'a3', userId: 'u2', name: 'Dr. Sara', text: 'Dr. Sara ticked **Root canal**' }),
        ]}
        onOpenStage={() => undefined}
        onUndo={onUndo}
      />,
    );
    expect(h.all('[data-testid="activity-undo"]')).toHaveLength(0);
    expect(h.all('[data-undone]')).toHaveLength(1);
    await h.unmount();
    await h.mount(<ActivityPanel rows={[row({ link: { entryId: 'e1', undone: false, canUndo: true } })]} onOpenStage={() => undefined} />);
    expect(h.all('[data-testid="activity-undo"]')).toHaveLength(0);
    void act;
  });

  it('is in Arabic too', async () => {
    await setLanguage('ar');
    await h.mount(<ActivityPanel rows={[row({ link: { entryId: 'e1', undone: false, canUndo: true } })]} onOpenStage={() => undefined} onUndo={() => undefined} />);
    expect(h.q('[data-testid="activity-undo"]')!.textContent).toBe('تراجع');
  });
});
