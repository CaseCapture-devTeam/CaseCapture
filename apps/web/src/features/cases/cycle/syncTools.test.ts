import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { useEditor } from '@/app/stores';
import { closeUserDb, openUserDb } from '@/storage/db';
import { chartOf, current, findingTexts, openCase, problemTexts, writeTool } from './cycle.testkit';
import { readAuto, writeFromRecords } from './sync';

vi.setConfig({ testTimeout: 20000 });
beforeAll(async () => {
  await openUserDb('cycle-sync-tools-test');
});
afterAll(() => closeUserDb());

/** A gum chart with deep pockets, bleeding, furcation and mobility on three molars (what the periodontal tests use). */
const PERIO = {
  formatVersion: 1,
  teeth: {
    '16': { pd: [3, 7, 3, 3, 3, 3], bop: [0, 1, 2, 3, 4, 5], recB: 0, recL: 1, fur: 2, mob: 2 },
    '26': { pd: [3, 5, 3, 3, 3, 3], bop: [0, 1, 2, 3, 4, 5], recB: 0, recL: 0 },
    '36': { pd: [3, 4, 3, 3, 3, 3], bop: [0, 1, 2, 3, 4, 5], recB: 0, recL: 0 },
  },
};

describe('what a clinical tool suggests is written for the dentist (problem and key-finding targets)', () => {
  it('a problem suggestion becomes a problem chip in its column, remembered inside that tool\'s data', () => {
    openCase('general');
    writeTool('bpeScreen', { formatVersion: 1, ur: '1' });
    const c = current();
    expect(problemTexts(c)).toEqual({ '0': ['Gingivitis'] });
    expect(readAuto(c.widgets.bpeScreen)).toEqual({ 'problem|findings|gingivitis': { problem: { slot: '0', text: 'Gingivitis' } } });
    // the plan suggestion of the same reading ("Periodontal disease" for code 3) is not part of this
    writeTool('bpeScreen', { formatVersion: 1, ur: '3' });
    expect(current().plan.flatMap((r) => r.values)).toEqual([]);
    expect(problemTexts(current())).toEqual({});
  });

  it('a key-finding suggestion becomes a key finding (red when the tool flags it) and no problem chip', () => {
    openCase('ortho');
    writeTool('orthoAnalysis', { formatVersion: 1, overjet: 7 });
    const c = current();
    expect(c.findings).toEqual([{ text: 'Increased OJ', flag: true }]);
    expect(readAuto(c.widgets.orthoAnalysis)['findings||increased oj']).toEqual({ finding: { text: 'Increased OJ' } });
    // the same reading also proposes the problem for the dental column: that one is a problem chip, not a key finding
    expect(readAuto(c.widgets.orthoAnalysis)['findings||increased oj'].problem).toBeUndefined();
    expect(Object.values(problemTexts(c)).flat()).not.toContain('Increased OJ');
  });

  it('removes the chip again when the reading stops proposing it', () => {
    openCase('ortho');
    writeTool('orthoAnalysis', { formatVersion: 1, overjet: 7 });
    writeTool('orthoAnalysis', { formatVersion: 1, overjet: 2 });
    expect(findingTexts(current())).toEqual([]);
    expect(readAuto(current().widgets.orthoAnalysis)).toEqual({});
  });

  it('never doubles a chip the dentist typed (any case)', () => {
    openCase('general');
    useEditor.getState().update((d) => {
      d.problem['0'] = [{ text: 'GINGIVITIS', hl: false }];
    });
    writeTool('bpeScreen', { formatVersion: 1, ur: '1' });
    expect(current().problem['0']).toEqual([{ text: 'GINGIVITIS', hl: false }]);
  });

  it('leaves out a suggestion the dentist dismissed in the old tap-to-add strip', () => {
    openCase('general');
    writeTool('bpeScreen', { formatVersion: 1, ur: '1', _dismissed: ['problem|findings|gingivitis'] });
    expect(problemTexts(current())).toEqual({});
  });

  it('the gum chart writes its chips too: the stage, the pockets and the risk factors, and its key findings', () => {
    openCase('perio');
    writeTool('perioChart', { ...PERIO, smoking: 'heavy', diabetes: 'uncontrolled' });
    const problems = Object.values(problemTexts(current())).flat();
    expect(problems).toEqual(expect.arrayContaining(['Bleeding on probing', 'Smoking', 'Diabetes']));
    expect(problems.some((p) => /^Stage/.test(p))).toBe(true);
    expect(findingTexts(current())).toEqual(expect.arrayContaining(['Grade II mobility']));
    const memory = readAuto(current().widgets.perioChart);
    expect(Object.keys(memory).length).toBeGreaterThan(5);
  });

  it('a tool and the tooth chart work side by side, each keeping its own memory', () => {
    openCase('perio');
    writeTool('teeth', chartOf({ '16': ['periodontal.vertical'] }));
    writeTool('perioChart', PERIO);
    const c = current();
    expect(Object.keys(readAuto(c.widgets.teeth))).toEqual(['periodontal.vertical']);
    expect(Object.keys(readAuto(c.widgets.perioChart)).length).toBeGreaterThan(0);
    const toothChip = Object.values(problemTexts(c)).flat().find((t) => /vertical/i.test(t) && t.endsWith(': 16'));
    expect(toothChip).toBeTruthy();
    // taking the tooth record away removes only the tooth chart's chip
    writeTool('teeth', chartOf({}));
    expect(Object.values(problemTexts(current())).flat()).not.toContain(toothChip);
    expect(Object.values(problemTexts(current())).flat()).toContain('Bleeding on probing');
  });

  it('a tool the specialty does not list is not read (and its memory is never cleaned by mistake)', () => {
    openCase('general');
    writeTool('bpeScreen', { formatVersion: 1, ur: '1' });
    // the template drops the tool: the case keeps its chip
    useEditor.getState().update((d) => {
      d.specialty = 'oralmed';
    });
    writeTool('medicalRisk', { formatVersion: 1 });
    expect(problemTexts(current())).toEqual({ '0': ['Gingivitis'] });
  });

  it('a specialty with no tooth chart writes nothing from the tooth chart, and an older case with tool records waits for its first write', () => {
    openCase('tmd');
    expect(current().widgets).toEqual({});
    openCase('general');
    useEditor.setState((s) => ({ c: { ...s.c!, widgets: { bpeScreen: { formatVersion: 1, ur: '1' } } } }));
    writeTool('bpeScreen', { formatVersion: 1, ur: '2' });
    expect(problemTexts(current())).toEqual({}); // waiting: nothing written by editing
    writeFromRecords();
    expect(problemTexts(current())).toEqual({ '0': ['Calculus'] });
  });
});
