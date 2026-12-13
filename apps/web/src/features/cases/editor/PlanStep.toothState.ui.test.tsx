import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { useAppConfig } from '@/features/appconfig/store';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { usePagePrompt } from '@/features/patientPage/store';
import { act } from 'react';
import { $, $$, flush, mount, setupDom, unmount } from '@/features/specialties/widgets/ui.testkit';
import { PlanStep } from './PlanStep';

vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), trackFeature: vi.fn(), trackClinicalWidget: vi.fn() }));

beforeAll(async () => {
  setupDom();
  await openUserDb('plan-step-tooth-state-test');
}, 120_000);
afterAll(() => deleteUserDb('plan-step-tooth-state-test'));
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, patientPage: true } } as never });
  usePagePrompt.setState({ caseId: null, reason: { kind: 'step' } });
});
afterEach(async () => {
  unmount();
  useAppConfig.setState({ config: null });
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

function startCase(widgets: Record<string, unknown> = {}) {
  const c = blankCase(getSpecialty('ortho'));
  c.widgets = widgets;
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
  return c;
}

describe('Treatment plan step: a finished tooth can be told from here', () => {
  it('shows the bar once, under the planning chart card, when something was finished', async () => {
    const c = startCase();
    mount(<PlanStep />);
    expect($('[data-testid="pp-bar"]')).toBeNull();
    act(() => usePagePrompt.getState().arm(c.id, { kind: 'tooth', fdi: '16', count: 1 }));
    await flush(30);
    expect($$('[data-testid="pp-bar"]')).toHaveLength(1);
    expect($('[data-testid="pp-bar"]')!.textContent).toContain('Tooth 16 is finished');
    const card = $('[data-plan-chart]')!;
    expect(card.compareDocumentPosition($('[data-testid="pp-bar"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a hand correction alone never makes an empty chart appear: the card stays a one-line "Open the planning chart"', () => {
    startCase({ teethPlan: { formatVersion: 1, teeth: {}, _state: { '16': 'done' } } });
    mount(<PlanStep />);
    expect($('[data-plan-chart]')!.getAttribute('data-plan-chart')).toBe('collapsed');
  });
});
