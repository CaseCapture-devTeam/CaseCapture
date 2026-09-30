import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupportMessageDto } from '@casecapture/shared';
import '@/i18n';
import i18n from '@/i18n';

const api = vi.hoisted(() => ({
  poll: vi.fn(),
  summary: vi.fn(),
  send: vi.fn(),
  quick: vi.fn(),
}));
vi.mock('./api', () => ({ supportApi: api }));

import { Conversation, type ChatMessage } from './parts';
import { SupportPanel } from './SupportPanel';
import { resetSupport, useSupport } from './store';
import { useSession } from '@/features/auth/session';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no layout, scrolling or resize observation; the chat only needs them to exist.
  (Element.prototype as unknown as { scrollTo: () => void }).scrollTo = () => undefined;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  resetSupport();
  vi.clearAllMocks();
  api.summary.mockResolvedValue({ unread: 0, enabled: true, whatsapp: null });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<MemoryRouter>{node}</MemoryRouter>));
}

const dto = (id: number, sender: SupportMessageDto['sender'], body: string, extra: Partial<SupportMessageDto> = {}): SupportMessageDto => ({
  id,
  sender,
  authorName: null,
  body,
  kind: 'text',
  options: null,
  botKey: null,
  clientId: null,
  createdAt: new Date(2026, 8, 30, 12, id).toISOString(),
  ...extra,
});
const chat = (m: SupportMessageDto, local?: 'sending' | 'failed'): ChatMessage => ({ ...m, local });

describe('Conversation', () => {
  it('labels the assistant and staff, shows quick chips only on the newest offer and a retry for failed sends', () => {
    const onQuick = vi.fn();
    const onRetry = vi.fn();
    const older = dto(1, 'bot', 'Old hello', { botKey: 'greeting', kind: 'quick_replies', options: [{ id: 'password', label: 'I forgot my password' }] });
    const newer = dto(4, 'bot', 'Hello again', { botKey: 'greeting', kind: 'quick_replies', options: [{ id: 'cases_left', label: 'How many cases do I have left?' }] });
    mount(
      <Conversation
        viewer="user"
        quickChips
        onQuick={onQuick}
        onRetry={onRetry}
        messages={[chat(older), chat(dto(2, 'user', 'hi')), chat(dto(3, 'staff', 'Hello Dr.', { authorName: 'Sara' })), chat(newer), chat({ ...dto(5, 'user', 'lost one', { clientId: 'c-5' }) }, 'failed')]}
      />,
    );
    const text = host!.textContent ?? '';
    expect(text).toContain('CaseCapture assistant');
    expect(text).toContain('Sara · Support team');
    expect(text).toContain('You');
    expect(text).toContain('How many cases do I have left?');
    expect(text).not.toContain('I forgot my password'); // older chips are gone
    expect(host!.querySelector('[role="log"]')?.getAttribute('aria-live')).toBe('polite');
    const chip = [...host!.querySelectorAll('button')].find((b) => b.textContent === 'How many cases do I have left?')!;
    act(() => chip.click());
    expect(onQuick).toHaveBeenCalledWith('cases_left');
    const retry = [...host!.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!;
    act(() => retry.click());
    expect(onRetry).toHaveBeenCalledWith('c-5');
  });

  it('mirrors for staff: their own messages are "mine" and the dentist is named', () => {
    mount(<Conversation viewer="staff" userName="Mona Hassan" messages={[chat(dto(1, 'user', 'Help please')), chat(dto(2, 'staff', 'On it', { authorName: 'Sara' })), chat(dto(3, 'bot', 'Auto', { botKey: 'followup' }))]} />);
    const text = host!.textContent ?? '';
    expect(text).toContain('Mona Hassan');
    expect(text).toContain('CaseCapture assistant');
    expect(text).not.toContain('You');
  });

  it('shows the typing indicator', () => {
    mount(<Conversation viewer="user" typing messages={[]} />);
    expect(host!.querySelector('[role="status"]')?.getAttribute('aria-label')).toBe('The assistant is typing');
  });
});

describe('SupportPanel', () => {
  beforeEach(() => {
    useSession.setState({ user: { id: 'u1', name: 'Mona Hassan', email: 'mona@example.com', phone: '+201000000000', role: 'user' } } as never);
  });

  it('empty chat shows the local greeting with quick questions, the privacy notice and a composer; a chip asks the server', async () => {
    api.poll.mockResolvedValue({ thread: { status: 'open' }, messages: [], unread: 0, hours: { openNow: true, expectedReply: { minutes: 15 } }, whatsapp: '+201012345678', enabled: true });
    api.quick.mockResolvedValue({ messages: [dto(1, 'user', 'I forgot my password', { clientId: 'x', botKey: 'qa:password' }), dto(2, 'bot', 'No worries', { botKey: 'qa:password' })], thread: { status: 'open' } });
    mount(<SupportPanel />);
    await act(async () => {
      const { openSupport } = await import('./store');
      openSupport();
    });
    await act(async () => {
      await Promise.resolve();
    });
    const doc = document.body;
    const text = doc.textContent ?? '';
    expect(text).toContain('Support');
    expect(text).toContain('We usually reply within about 15 minutes');
    expect(text).toContain('Dr. Mona');
    expect(text).toContain('Please don’t send patient names or photos here.');
    expect(doc.querySelector('textarea')?.getAttribute('aria-label')).toBe('Your message');
    expect(doc.querySelector('a[href="https://wa.me/201012345678"]')).not.toBeNull();
    const chip = [...doc.querySelectorAll('button')].find((b) => b.textContent === 'I forgot my password')!;
    await act(async () => {
      chip.click();
    });
    expect(api.quick).toHaveBeenCalledWith('password', expect.any(String), 'en');
  });

  it('offline: the composer is disabled and WhatsApp is offered', async () => {
    api.poll.mockResolvedValue({ thread: { status: 'open' }, messages: [dto(1, 'user', 'hi')], unread: 0, hours: { openNow: false, expectedReply: null }, whatsapp: '+201012345678', enabled: true });
    mount(<SupportPanel />);
    await act(async () => {
      const { openSupport } = await import('./store');
      openSupport();
    });
    await act(async () => {
      await Promise.resolve();
    });
    act(() => useSupport.setState({ online: false }));
    const area = document.body.querySelector('textarea')!;
    expect(area.disabled).toBe(true);
    expect(document.body.textContent).toContain('You’re offline');
    expect(document.body.textContent).toContain('first thing in the morning');
  });
});
