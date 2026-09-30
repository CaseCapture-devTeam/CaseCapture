import { describe, expect, it } from 'vitest';
import { hasNativeUndo } from './keys';

const make = (html: string) => {
  const host = document.createElement('div');
  host.innerHTML = html;
  return host.firstElementChild!;
};

describe('hasNativeUndo', () => {
  it('lets the browser undo typing in a field that has text', () => {
    const input = make('<input type="text">') as HTMLInputElement;
    input.value = 'abc';
    expect(hasNativeUndo(input)).toBe(true);
    const area = make('<textarea></textarea>') as HTMLTextAreaElement;
    area.value = 'abc';
    expect(hasNativeUndo(area)).toBe(true);
  });

  it('hands Ctrl+Z to the editor from an empty field, a button, a chip or a checkbox', () => {
    expect(hasNativeUndo(make('<input type="text">'))).toBe(false);
    expect(hasNativeUndo(make('<button>Pain</button>'))).toBe(false);
    expect(hasNativeUndo(make('<select></select>'))).toBe(false);
    const check = make('<input type="checkbox">') as HTMLInputElement;
    check.value = 'on';
    expect(hasNativeUndo(check)).toBe(false);
    expect(hasNativeUndo(null)).toBe(false);
  });
});
