import { describe, expect, it } from 'vitest';
import { isObscured, isTextTarget, keyboardIsOpen, startKeyboardSafe } from './keyboardSafe';

describe('isObscured', () => {
  const vv = { height: 400, offsetTop: 0 };
  it('is false when the field is fully inside the visible area', () => {
    expect(isObscured({ top: 100, bottom: 150 }, vv)).toBe(false);
  });
  it('is true when the keyboard covers it', () => {
    expect(isObscured({ top: 380, bottom: 430 }, vv)).toBe(true);
    expect(isObscured({ top: 500, bottom: 550 }, vv)).toBe(true);
  });
  it('is true when it is scrolled above the visible area', () => {
    expect(isObscured({ top: -20, bottom: 20 }, vv)).toBe(true);
  });
  it('counts the visual viewport offset', () => {
    expect(isObscured({ top: 410, bottom: 450 }, { height: 400, offsetTop: 100 })).toBe(false);
  });
});

describe('keyboardIsOpen', () => {
  it('is true when the visible height is notably smaller than the full height', () => {
    expect(keyboardIsOpen(380, 800)).toBe(true);
    expect(keyboardIsOpen(700, 800)).toBe(false);
    expect(keyboardIsOpen(null, 800)).toBe(false);
  });
});

describe('isTextTarget', () => {
  it('accepts text inputs and textareas, rejects buttons and checkboxes', () => {
    const el = (html: string) => {
      const d = document.createElement('div');
      d.innerHTML = html;
      return d.firstElementChild!;
    };
    expect(isTextTarget(el('<input type="text">'))).toBe(true);
    expect(isTextTarget(el('<input>'))).toBe(true);
    expect(isTextTarget(el('<textarea></textarea>'))).toBe(true);
    expect(isTextTarget(el('<input type="checkbox">'))).toBe(false);
    expect(isTextTarget(el('<button></button>'))).toBe(false);
    expect(isTextTarget(null)).toBe(false);
  });
});

describe('startKeyboardSafe', () => {
  it('is a clean no-op without visualViewport or on a mouse device', () => {
    expect(() => startKeyboardSafe()()).not.toThrow();
  });
});
