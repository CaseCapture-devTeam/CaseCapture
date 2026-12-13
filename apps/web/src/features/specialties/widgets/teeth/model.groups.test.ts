import { describe, expect, it } from 'vitest';
import { BUILTIN_TREE } from './builtinTree';
import { PERMANENT_FDI } from './numbering';
import { applyStatus, applyStatusTogether, clearTooth, optionRows, parseToothChart, setGroup, summarize, type ToothChartData } from './model';

const empty = (): ToothChartData => parseToothChart({ formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: {} });
const PULP = 'pulpitis.irreversible';

describe('the teeth chosen together (the chart remembers one group for each pop-up choice)', () => {
  it('a choice on several teeth is ONE group; the same option chosen again on other teeth is another', () => {
    let c = applyStatusTogether(empty(), ['16', '46'], 'caries.deep', true, BUILTIN_TREE);
    expect(c._groups).toEqual({ 'caries.deep': [['16', '46']] });
    c = applyStatusTogether(c, ['26', '36'], 'caries.deep', true, BUILTIN_TREE);
    expect(c._groups).toEqual({ 'caries.deep': [['16', '46'], ['26', '36']] });
    expect(optionRows(c, 'caries.deep', summarize(c, BUILTIN_TREE)[0]!.teeth)).toEqual([['16', '46'], ['26', '36']]);
  });

  it('a choice on one tooth makes no group, and a tooth chosen on its own is a row of its own', () => {
    let c = applyStatusTogether(empty(), ['16'], PULP, true, BUILTIN_TREE);
    c = applyStatusTogether(c, ['46'], PULP, true, BUILTIN_TREE);
    expect(c._groups).toBeUndefined();
    expect(optionRows(c, PULP, ['16', '46'])).toEqual([['16'], ['46']]);
  });

  it('chosen together again: the teeth join ONE new group and leave their old one', () => {
    let c = applyStatusTogether(empty(), ['16', '26'], 'caries.deep', true, BUILTIN_TREE);
    c = applyStatusTogether(c, ['16', '46', '36'], 'caries.deep', true, BUILTIN_TREE);
    expect(c._groups).toEqual({ 'caries.deep': [['16', '46', '36']] });
    // 26 is left with no group: a row of its own
    expect(optionRows(c, 'caries.deep', ['16', '26', '46', '36'])).toEqual([['16', '46', '36'], ['26']]);
  });

  it('taking the option off a tooth takes it out of its group; a group of one tooth is no group', () => {
    let c = applyStatusTogether(empty(), ['16', '26', '46'], 'caries.deep', true, BUILTIN_TREE);
    c = applyStatus(c, ['46'], 'caries.deep', false, BUILTIN_TREE);
    expect(c._groups).toEqual({ 'caries.deep': [['16', '26']] });
    c = applyStatus(c, ['26'], 'caries.deep', false, BUILTIN_TREE);
    expect(c._groups).toBeUndefined();
    expect(Object.keys(c)).not.toContain('_groups');
  });

  it('clearing a tooth, and choosing a branch that takes the parent off, clean the groups too', () => {
    let c = applyStatusTogether(empty(), ['16', '26'], 'caries', true, BUILTIN_TREE);
    c = applyStatus(c, ['16'], 'caries.deep', true, BUILTIN_TREE); // takes "caries" off 16
    expect(c._groups).toBeUndefined();
    c = applyStatusTogether(empty(), ['16', '26', '36'], 'caries', true, BUILTIN_TREE);
    c = clearTooth(c, '26');
    expect(c._groups).toEqual({ caries: [['16', '36']] });
  });

  it('the reading keeps what holds and cleans the rest (a tooth that no longer holds the option, a tooth in two groups, a group of one, damage)', () => {
    const c = parseToothChart(
      {
        formatVersion: 1,
        dentition: 'permanent',
        teeth: { '16': { status: ['caries.deep'] }, '26': { status: ['caries.deep'] }, '46': { status: ['caries.deep'] }, '36': { status: ['missing'] } },
        _groups: { 'caries.deep': [['46', '16', '36'], ['16', '26'], ['99', 'x'], 'bad', ['26']], missing: [['36']], 'not an id!': [['16', '26']], broken: 5 },
      },
      BUILTIN_TREE,
    );
    // 36 does not hold the option, 16 is only in the first group that names it, the rest has fewer than two teeth
    expect(c._groups).toEqual({ 'caries.deep': [['16', '46']] });
    expect(parseToothChart({ formatVersion: 1, teeth: { '16': { status: ['caries'] } }, _groups: 'x' }, BUILTIN_TREE)._groups).toBeUndefined();
  });

  it('keeps the groups through a read and a write (an app that does not know them keeps unknown keys)', () => {
    const c = applyStatusTogether(empty(), ['16', '46'], PULP, true, BUILTIN_TREE);
    expect(parseToothChart(JSON.parse(JSON.stringify(c)), BUILTIN_TREE)._groups).toEqual({ [PULP]: [['16', '46']] });
  });

  it('setGroup is the same chart when nothing changes', () => {
    const c = applyStatusTogether(empty(), ['16', '46'], PULP, true, BUILTIN_TREE);
    expect(setGroup(c, PULP, ['16', '46'])).toBe(c);
    expect(setGroup(c, 'caries', ['16'])).toBe(c);
  });
});

describe('the rows of an option', () => {
  it('an older chart (no groups) is one row for each tooth', () => {
    expect(optionRows({ dentition: 'permanent' }, 'caries.deep', ['16', '26', '46'])).toEqual([['16'], ['26'], ['46']]);
  });

  it('teeth that are exactly a whole mouth, an arch or a quarter stay ONE row', () => {
    expect(optionRows({ dentition: 'permanent' }, 'wear', [...PERMANENT_FDI])).toEqual([[...PERMANENT_FDI]]);
    expect(optionRows({ dentition: 'permanent' }, 'wear', ['18', '17', '16', '15', '14', '13', '12', '11'])).toEqual([['18', '17', '16', '15', '14', '13', '12', '11']]);
    // a near miss is a list of teeth, tooth by tooth
    expect(optionRows({ dentition: 'permanent' }, 'wear', ['18', '17', '16', '15', '14', '13', '12'])).toHaveLength(7);
  });

  it('a group of any size is one row, even when it is not a named group, and the teeth left out are read on their own', () => {
    const chart = { dentition: 'permanent' as const, _groups: { calculus: [['18', '17', '16', '15', '14', '13', '12', '11', '21', '22']] } };
    expect(optionRows(chart, 'calculus', ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '46'])).toEqual([['18', '17', '16', '15', '14', '13', '12', '11', '21', '22'], ['46']]);
  });

  it('rows come in the order of their first tooth, whatever the order of the groups', () => {
    const chart = { dentition: 'permanent' as const, _groups: { caries: [['36', '46'], ['16', '26']] } };
    expect(optionRows(chart, 'caries', ['16', '26', '46', '36', '11'])).toEqual([['16', '26'], ['11'], ['46', '36']]);
  });
});
