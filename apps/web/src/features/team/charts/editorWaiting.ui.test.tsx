import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, kvDelete, kvSet, openUserDb } from '@/storage/db';
import { ToothChart } from '@/features/specialties/widgets/ToothChart';
import { ToothPlanChart } from '@/features/specialties/widgets/ToothPlanChart';
import { resetUsageCache } from '@/features/specialties/widgets/teeth/usage';
import { $, $$, setupDom, mount, unmount } from '@/features/specialties/widgets/ui.testkit';
import { addPending } from './layer';

/** The lead's EDITOR: a colleague's waiting additions never enter the lead's chart; a slim bar above the chart and a clock on the teeth flag them. */

const TEAM = { id: 'tcase00000000001', key: 'k', showPatient: false, allowExport: true, sharedAt: 1, publishedAt: 1, hash: '', appliedSeq: 0 };
const by = { userId: 'u-sara', name: 'Dr. Sara' };

function Host({ side }: { side: 'findings' | 'plan' }) {
  const value = useEditor((s) => s.c?.widgets?.[side === 'plan' ? 'teethPlan' : 'teeth']);
  return (
    <MemoryRouter>
      {side === 'plan' ? <ToothPlanChart value={value} onChange={() => undefined} specialty="endo" /> : <ToothChart value={value} onChange={() => undefined} specialty="endo" />}
    </MemoryRouter>
  );
}

const start = (waiting: Array<{ side: 'findings' | 'plan'; id: string; fdi: string; opt: string }> = [], team: typeof TEAM | null = TEAM) => {
  let c = blankCase(getSpecialty('endo'));
  if (team) c.team = team;
  for (const b of waiting) c = addPending(c, b.side, b.id, { by, at: 1, ops: [{ fdi: b.fdi, id: b.opt, on: true }] });
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
};
const bar = () => $('[data-charts-waiting-bar]');

beforeAll(async () => {
  setupDom();
  await openUserDb('editor-waiting-test');
});
afterAll(() => deleteUserDb('editor-waiting-test'));
beforeEach(async () => {
  await i18n.changeLanguage('en');
  await kvSet('pref.toothNumbering', 'FDI');
  await kvDelete('teeth.usage.findings');
  await kvDelete('teeth.usage.plan');
  resetUsageCache();
});
afterEach(async () => {
  unmount();
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

describe('the lead\'s tooth charts in the editor', () => {
  it('draw nothing extra when nothing waits (no bar, no clock)', () => {
    start();
    mount(<Host side="findings" />);
    expect(bar()).toBeNull();
    expect($('[data-tooth-badge]')).toBeNull();
  });

  it('show a slim bar with the count and a Review link to the team page, and a clock on the tooth, on the findings chart', () => {
    start([
      { side: 'findings', id: 'chart-00001a', fdi: '16', opt: 'caries' },
      { side: 'findings', id: 'chart-00002b', fdi: '26', opt: 'caries' },
      { side: 'plan', id: 'chart-00003c', fdi: '36', opt: 'crown' },
    ]);
    mount(<Host side="findings" />);
    expect(bar()!.textContent).toContain('2 additions from colleagues are waiting for your approval');
    const link = $('a', bar()!) as HTMLAnchorElement;
    expect(link.textContent).toBe('Review');
    expect(link.getAttribute('href')).toBe('/cases/shared/tcase00000000001?review=1');
    expect($$('[data-tooth-badge="waiting"]')).toHaveLength(2);
    expect($('[data-fdi="16"]')!.getAttribute('aria-label')).toContain('waiting for your approval');
    // the lead's chart itself is untouched: the colleague's finding is not drawn into it
    expect($('[data-fdi="16"]')!.getAttribute('aria-label')).not.toContain('caries');
    expect($('[data-status="caries"]')).toBeNull();
  });

  it('do the same on the planning chart, counting only the additions of that chart', () => {
    start([
      { side: 'findings', id: 'chart-00001a', fdi: '16', opt: 'caries' },
      { side: 'plan', id: 'chart-00003c', fdi: '36', opt: 'crown' },
    ]);
    mount(<Host side="plan" />);
    expect(bar()!.textContent).toContain('1 addition from a colleague is waiting for your approval');
    expect($$('[data-tooth-badge="waiting"]')).toHaveLength(1);
    expect($('[data-fdi="36"]')!.getAttribute('aria-label')).toContain('waiting for your approval');
  });

  it('say nothing for a case that is not shared', () => {
    start([{ side: 'findings', id: 'chart-00001a', fdi: '16', opt: 'caries' }], null);
    mount(<Host side="findings" />);
    expect(bar()).toBeNull();
  });

  it('speak Arabic', async () => {
    await i18n.changeLanguage('ar');
    start([{ side: 'findings', id: 'chart-00001a', fdi: '16', opt: 'caries' }]);
    mount(<Host side="findings" />);
    expect(bar()!.textContent).toContain('إضافة واحدة من أحد الزملاء بانتظار موافقتك');
    expect($('a', bar()!)!.textContent).toBe('مراجعة');
  });
});
