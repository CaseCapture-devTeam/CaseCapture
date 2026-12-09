import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { CommentsSheet } from './CommentsSheet';
import type { CommentView, TeamMember } from './journal';
import { flush, harness, setLanguage } from './testKit';

const h = harness();
const NOW = Date.now();
const member = (userId: string, name: string, role: TeamMember['role'] = 'contributor'): TeamMember => ({ userId, name, role, joinedAt: 1 });
const TEAM: TeamMember[] = [member('lead', 'Yousef Nabil', 'lead'), member('sara', 'Sara Adel'), member('nour', 'Dr Nour Hassan'), member('me', 'Mona Fathy')];
const comments: CommentView[] = [
  { id: 'c1', at: NOW - 1000, by: { userId: 'sara', name: 'Sara Adel' }, text: 'Thanks @Dr Nour Hassan, please look at this. Not a chip: @Dr Stranger.' },
  { id: 'c2', at: NOW - 500, by: { userId: 'me', name: 'Mona Fathy' }, text: 'Plain words, mail me at me@x.org' },
];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
});
afterEach(async () => {
  await h.unmount();
  await setLanguage('en');
});

const box = () => h.q('textarea') as HTMLTextAreaElement;
const list = () => h.q('[data-testid="team-mention-list"]');
const options = () => h.all('[role="option"]');
const key = (k: string) => act(async () => void box().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));

async function open(over: Partial<React.ComponentProps<typeof CommentsSheet>> = {}) {
  const onSend = vi.fn(async (_t: string, _m?: string[]) => true);
  await h.mount(<CommentsSheet open onOpenChange={() => undefined} stageTitle="Cleaning" comments={comments} viewerId="me" canWrite onSend={onSend} members={TEAM} {...over} />);
  return onSend;
}

describe('the @ picker in a comment', () => {
  it('opens when "@" starts a word, lists the colleagues (the lead included, the writer left out) and is a proper listbox', async () => {
    await open();
    expect(list()).toBeNull();
    await h.type(box(), 'Hi @');
    expect(list()!.getAttribute('role')).toBe('listbox');
    expect(options().map((o) => o.getAttribute('data-mention-option')).sort()).toEqual(['lead', 'nour', 'sara']);
    expect(box().getAttribute('aria-expanded')).toBe('true');
    expect(box().getAttribute('aria-controls')).toBe(list()!.id);
    expect(box().getAttribute('aria-activedescendant')).toBe(options()[0]!.id);
    expect(h.body()).toContain('Lead');
  });

  it('does not open inside an e-mail address, and filters as you type', async () => {
    await open();
    await h.type(box(), 'write to a@b');
    expect(list()).toBeNull();
    await h.type(box(), 'Hi @nou');
    expect(options().map((o) => o.getAttribute('data-mention-option'))).toEqual(['nour']);
    await h.type(box(), 'Hi @zzz');
    expect(list()).toBeNull();
    expect(h.body()).toContain('No colleague matches.');
  });

  it('arrow keys move the highlight, Enter puts the name in the text with a space, and the comment is sent with the ids still in the text', async () => {
    const onSend = await open();
    await h.type(box(), 'Hi @');
    const first = options()[0]!;
    await key('ArrowDown');
    expect(box().getAttribute('aria-activedescendant')).toBe(options()[1]!.id);
    expect(options()[1]!.getAttribute('aria-selected')).toBe('true');
    await key('ArrowUp');
    expect(box().getAttribute('aria-activedescendant')).toBe(first.id);
    await key('ArrowUp'); // wraps to the last
    expect(box().getAttribute('aria-activedescendant')).toBe(options().at(-1)!.id);
    const who = options().at(-1)!.getAttribute('data-mention-option')!;
    await key('Enter');
    expect(list()).toBeNull();
    const word = { lead: '@Dr Yousef Nabil', nour: '@Dr Nour Hassan', sara: '@Dr Sara Adel' }[who as 'lead' | 'nour' | 'sara'];
    expect(box().value).toBe(`Hi ${word} `);
    await h.type(box(), `${box().value}please check`);
    await h.click(h.btn('Send'));
    await flush();
    expect(onSend).toHaveBeenCalledWith(`Hi ${word} please check`, [who]);
  });

  it('a tap on a name picks it (the field keeps its focus), and two names are both sent', async () => {
    const onSend = await open();
    await h.type(box(), '@sa');
    const opt = options()[0]!;
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    await act(async () => void opt.dispatchEvent(down));
    expect(down.defaultPrevented).toBe(true);
    await h.click(opt);
    expect(box().value).toBe('@Dr Sara Adel ');
    await h.type(box(), `${box().value}and @nou`);
    await h.click(options()[0]!);
    expect(box().value).toBe('@Dr Sara Adel and @Dr Nour Hassan ');
    await h.click(h.btn('Send'));
    await flush();
    expect(onSend).toHaveBeenCalledWith('@Dr Sara Adel and @Dr Nour Hassan', ['sara', 'nour']);
  });

  it('a name that was chosen and then deleted from the text is not sent', async () => {
    const onSend = await open();
    await h.type(box(), '@sa');
    await h.click(options()[0]!);
    await h.type(box(), 'never mind, no names');
    await h.click(h.btn('Send'));
    await flush();
    expect(onSend).toHaveBeenCalledWith('never mind, no names', undefined);
  });

  it('Escape closes the picker first and leaves the sheet open', async () => {
    await open();
    await h.type(box(), 'Hi @');
    await key('Escape');
    expect(list()).toBeNull();
    expect(h.q('[role="dialog"]')).not.toBeNull();
    // typing on opens it again
    await h.type(box(), 'Hi @n');
    expect(list()).not.toBeNull();
  });

  it('without the team given there is no picker, and a comment is sent as before', async () => {
    const onSend = await open({ members: undefined });
    await h.type(box(), 'Hi @');
    expect(list()).toBeNull();
    expect(box().getAttribute('role')).toBeNull();
    await h.type(box(), 'Hi @ there');
    await h.click(h.btn('Send'));
    await flush();
    expect(onSend).toHaveBeenCalledWith('Hi @ there', undefined);
  });

  it('works in Arabic: the names go in with the Arabic title and the list is still a listbox', async () => {
    await setLanguage('ar');
    const ar = [member('lead', 'يوسف نبيل', 'lead'), member('sara', 'سارة عادل'), member('me', 'منى فتحي')];
    const onSend = await open({ members: ar });
    await h.type(box(), 'مرحبا @سا');
    expect(list()!.getAttribute('role')).toBe('listbox');
    expect(options().map((o) => o.getAttribute('data-mention-option'))).toEqual(['sara']);
    await key('Enter');
    expect(box().value).toBe('مرحبا @د. سارة عادل ');
    await h.click(h.btn('إرسال'));
    await flush();
    expect(onSend).toHaveBeenCalledWith('مرحبا @د. سارة عادل', ['sara']);
  });
});

describe('"@Name" in a thread', () => {
  it('shows a name of a member of the case as a chip, and nothing else (a stranger, an e-mail address)', async () => {
    await open();
    const chips = h.all('[data-mention]');
    expect(chips.map((c) => [c.textContent, c.getAttribute('data-mention')])).toEqual([['@Dr Nour Hassan', 'nour']]);
    expect(h.body()).toContain('@Dr Stranger');
    expect(h.body()).toContain('me@x.org');
    // the words around the chip are still there, in order
    expect(h.q('[data-thread] p')!.textContent).toBe('Thanks @Dr Nour Hassan, please look at this. Not a chip: @Dr Stranger.');
  });

  it('shows no chips when the team is not given', async () => {
    await open({ members: undefined });
    expect(h.all('[data-mention]')).toHaveLength(0);
  });
});
