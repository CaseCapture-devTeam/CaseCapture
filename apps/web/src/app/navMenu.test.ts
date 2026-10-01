import { beforeEach, describe, expect, it } from 'vitest';
import { useNavMenu } from './navMenu';

describe('navMenu', () => {
  beforeEach(() => useNavMenu.setState({ open: false, side: 'start' }));

  it('opens from the start side by default', () => {
    useNavMenu.getState().show();
    expect(useNavMenu.getState()).toMatchObject({ open: true, side: 'start' });
  });
  it('opens from the end side when asked, and from the start side next time', () => {
    useNavMenu.getState().show('end');
    expect(useNavMenu.getState()).toMatchObject({ open: true, side: 'end' });
    useNavMenu.getState().hide();
    expect(useNavMenu.getState().open).toBe(false);
    useNavMenu.getState().show('start');
    expect(useNavMenu.getState().side).toBe('start');
  });
  it('ignores a stray argument such as a click event', () => {
    (useNavMenu.getState().show as (x?: unknown) => void)({ type: 'click' });
    expect(useNavMenu.getState().side).toBe('start');
  });
});
