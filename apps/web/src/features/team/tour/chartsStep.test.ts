import { describe, expect, it } from 'vitest';
import { TOUR_STEPS, tourStepsFor } from './steps';

/** A colleague the lead allowed to edit the tooth charts gets one more step in the tour; nobody else does. */
describe('the tour step for the tooth charts', () => {
  it('is added after "Suggest a change" for a colleague with the permission, on the Diagnose tab', () => {
    const ids = tourStepsFor('contributor', { charts: true }).map((s) => s.id);
    expect(ids).toEqual(['photoBar', 'tabs', 'myStage', 'addPhoto', 'comments', 'suggest', 'charts', 'activity', 'help']);
    expect(tourStepsFor('contributor', { charts: true }).find((s) => s.id === 'charts')).toMatchObject({ anchor: 'charts', tab: 'diagnose', usesLead: true });
  });

  it('is not there without the permission, for a viewer or for the lead', () => {
    expect(tourStepsFor('contributor')).toBe(TOUR_STEPS.contributor);
    expect(tourStepsFor('contributor', { charts: false })).toBe(TOUR_STEPS.contributor);
    expect(tourStepsFor('viewer', { charts: true })).toBe(TOUR_STEPS.viewer);
    expect(tourStepsFor('lead', { charts: true })).toBe(TOUR_STEPS.lead);
  });
});
