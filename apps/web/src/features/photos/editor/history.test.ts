import { describe, expect, it } from 'vitest';
import { HISTORY_LIMIT, canRedo, canUndo, commit, push, redo, showLive, startHistory, undo } from './history';

const same = (a: number, b: number) => a === b;

describe('editor history', () => {
  it('a finished drag is one undo step, however many moves it had', () => {
    let h = startHistory(0);
    const base = h.present;
    for (const v of [1, 2, 3, 4, 5]) h = showLive(h, v);
    expect(canUndo(h)).toBe(false);
    h = commit(h, base, same);
    expect(h.past).toEqual([0]);
    expect(h.present).toBe(5);
    expect(undo(h).present).toBe(0);
  });

  it('a gesture that changed nothing records nothing', () => {
    let h = startHistory(7);
    h = showLive(h, 7);
    h = commit(h, 7, same);
    expect(canUndo(h)).toBe(false);
    expect(push(h, 7, same)).toBe(h);
  });

  it('undo and redo walk back and forth, and a new change ends the redo line', () => {
    let h = startHistory(0);
    h = push(h, 1, same);
    h = push(h, 2, same);
    expect(h.present).toBe(2);
    h = undo(h);
    h = undo(h);
    expect(h.present).toBe(0);
    expect(canUndo(h)).toBe(false);
    expect(canRedo(h)).toBe(true);
    h = redo(h);
    expect(h.present).toBe(1);
    h = push(h, 9, same);
    expect(canRedo(h)).toBe(false);
    expect(undo(h).present).toBe(1);
  });

  it('undo and redo with nothing to do change nothing', () => {
    const h = startHistory(3);
    expect(undo(h)).toBe(h);
    expect(redo(h)).toBe(h);
  });

  it('keeps only the latest steps', () => {
    let h = startHistory(0);
    for (let i = 1; i <= HISTORY_LIMIT + 20; i++) h = push(h, i, same);
    expect(h.past).toHaveLength(HISTORY_LIMIT);
    expect(h.past[0]).toBe(20);
    expect(h.present).toBe(HISTORY_LIMIT + 20);
  });
});
