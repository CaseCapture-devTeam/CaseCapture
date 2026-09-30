const TEXT_INPUT = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number', '']);

/**
 * Should Ctrl+Z belong to the browser (undoing typed characters) rather than to the editor (undoing the last change)?
 * True in a text field or text area that has something in it; buttons, chips, selects, checkboxes and empty fields
 * hand the shortcut to the editor.
 */
export function hasNativeUndo(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA') return (el as HTMLTextAreaElement).value !== '';
  if (tag === 'INPUT') {
    const input = el as HTMLInputElement;
    return TEXT_INPUT.has((input.getAttribute('type') ?? '').toLowerCase()) && input.value !== '';
  }
  return (el as HTMLElement).isContentEditable === true;
}
