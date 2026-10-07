import { act } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { mount, setupDom, unmount } from '../ui.testkit';
import { mouthRows } from './mouthMap';
import { neighbourInRow, rangeInRow, useToothSelection } from './useToothSelection';

const rows = mouthRows('permanent');

describe('rangeInRow', () => {
  it('runs along the row that holds both teeth, in either direction, and is just the second tooth across rows', () => {
    expect(rangeInRow(rows, '13', '16')).toEqual(['16', '15', '14', '13']);
    expect(rangeInRow(rows, '16', '13')).toEqual(['16', '15', '14', '13']);
    expect(rangeInRow(rows, '11', '21')).toEqual(['11', '21']);
    expect(rangeInRow(rows, '16', '46')).toEqual(['46']);
  });
});

describe('neighbourInRow', () => {
  it('steps along the arch in viewer order and wraps round within the same row', () => {
    expect(neighbourInRow(rows, '16', 1)).toBe('15');
    expect(neighbourInRow(rows, '16', -1)).toBe('17');
    expect(neighbourInRow(rows, '11', 1)).toBe('21');
    expect(neighbourInRow(rows, '18', -1)).toBe('28');
    expect(neighbourInRow(rows, '28', 1)).toBe('18');
    expect(neighbourInRow(rows, '38', 1)).toBe('48');
    expect(neighbourInRow(rows, '99', 1)).toBe('99');
  });

  it('keeps the rows of a mixed mouth apart', () => {
    const mixed = mouthRows('mixed');
    expect(neighbourInRow(mixed, '55', -1)).toBe('65');
    expect(neighbourInRow(mixed, '65', 1)).toBe('55');
    expect(neighbourInRow(mixed, '18', -1)).toBe('28');
  });
});

describe('useToothSelection', () => {
  let api: ReturnType<typeof useToothSelection>;
  let shownRows = rows;
  function Probe() {
    api = useToothSelection(shownRows);
    return null;
  }
  beforeAll(() => setupDom());
  afterEach(() => {
    unmount();
    shownRows = rows;
  });
  const sel = () => [...api.selected];

  it('a plain tap selects only that tooth; Ctrl and "add" toggle; Shift extends from the last tapped tooth', () => {
    mount(<Probe />);
    act(() => void api.tap('16'));
    act(() => void api.tap('26'));
    expect(sel()).toEqual(['26']);
    act(() => void api.tap('16', { ctrl: true }));
    expect(api.list).toEqual(['16', '26']);
    act(() => void api.tap('26', { add: true }));
    expect(sel()).toEqual(['16']);
    expect(api.lastFdi.current).toBe('26');
    act(() => void api.tap('13'));
    act(() => void api.tap('16', { shift: true }));
    expect(api.list.sort()).toEqual(['13', '14', '15', '16']);
    // the anchor stays where the range started
    act(() => void api.tap('11', { shift: true }));
    expect(api.list.sort()).toEqual(['11', '12', '13', '14', '15', '16']);
  });

  it('tells the caller what is selected after the tap', () => {
    mount(<Probe />);
    let after: ReadonlySet<string> = new Set();
    act(() => void (after = api.tap('16')));
    expect([...after]).toEqual(['16']);
    act(() => void (after = api.tap('16', { ctrl: true })));
    expect(after.size).toBe(0);
  });

  it('replace sets exactly these teeth, addAll adds, clear empties, and teeth that are no longer drawn leave', () => {
    mount(<Probe />);
    act(() => void api.replace(['16', '26']));
    expect(api.list).toEqual(['16', '26']);
    expect(api.lastFdi.current).toBe('26');
    act(() => void api.addAll(['36']));
    expect(api.list).toEqual(['16', '26', '36']);
    act(() => void api.replace(['55', '16']));
    expect(api.selected.has('55')).toBe(false); // a primary tooth is not in the permanent rows
    shownRows = mouthRows('mixed');
    unmount();
    mount(<Probe />);
    act(() => void api.replace(['55']));
    expect(sel()).toEqual(['55']);
    act(() => void api.clear());
    expect(sel()).toEqual([]);
  });
});
