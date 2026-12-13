import { create } from 'zustand';
import { quickLabel, type QuickReplyId, type SupportContextMeta, type SupportHours, type SupportLang, type SupportMessageDto, type SupportStatus } from '@casecapture/shared';
import i18n from '@/i18n';
import { isApiError } from '@/features/auth/api';
import { supportApi } from './api';
import { isHistoryComplete, lastMessageId, mergeMessages, nextPollDelay, revealDelay, type LocalMessage } from './logic';

/**
 * The dentist's support chat: messages, the unsent ones, the open/closed panel, and the polling that keeps it fresh.
 * Polling (not websockets): every ~4 s while the panel is open and the tab is visible, every 15 s after two quiet minutes,
 * paused while hidden; the closed chat gets the unread count from the pulse (features/pulse). Account-level text only.
 */

export interface SupportState {
  /** The account this state belongs to (a different dentist on the same device starts clean). */
  userId: string | null;
  open: boolean;
  loaded: boolean;
  /** The first load failed. */
  loadFailed: boolean;
  /** Every message of the conversation is loaded (fewer than one page came back). */
  complete: boolean;
  messages: SupportMessageDto[];
  pending: LocalMessage[];
  /** The assistant is "typing" an automatic message that is about to appear. */
  typing: boolean;
  unread: number;
  status: SupportStatus;
  hours: SupportHours | null;
  whatsapp: string | null;
  enabled: boolean;
  online: boolean;
  lastActivity: number;
}

const initial = (): SupportState => ({
  userId: null,
  open: false,
  loaded: false,
  loadFailed: false,
  complete: false,
  messages: [],
  pending: [],
  typing: false,
  unread: 0,
  status: 'open',
  hours: null,
  whatsapp: null,
  enabled: true,
  online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  lastActivity: Date.now(),
});

export const useSupport = create<SupportState>(() => initial());

const set = useSupport.setState;
const get = useSupport.getState;
const lang = (): SupportLang => (i18n.language === 'ar' ? 'ar' : 'en');

// ---------------------------------------------------------------- staged reveal

const seen = new Set<number>();
let queue: SupportMessageDto[] = [];
let draining = false;
const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

function append(m: SupportMessageDto) {
  set((s) => ({ messages: mergeMessages(s.messages, [m]) }));
}

async function drain() {
  if (draining) return;
  draining = true;
  try {
    while (queue.length > 0) {
      const next = queue.shift()!;
      if (next.sender === 'bot') {
        set({ typing: true });
        await sleep(revealDelay(Math.random()));
        set({ typing: false });
      }
      append(next);
      touch();
    }
  } finally {
    draining = false;
    set({ typing: false });
  }
}

/**
 * Take in messages from the server. `animate` (everything after the first load) shows the assistant's messages one by one
 * behind the typing dots; staff and the dentist's own messages appear at once, but never ahead of a queued assistant message.
 */
function receive(incoming: SupportMessageDto[], animate: boolean) {
  const fresh = incoming.filter((m) => !seen.has(m.id));
  for (const m of fresh) seen.add(m.id);
  if (fresh.length === 0) return;
  if (!animate) {
    set((s) => ({ messages: mergeMessages(s.messages, fresh) }));
    return;
  }
  queue.push(...fresh);
  void drain();
}

/** Anything the dentist does or receives counts as activity (keeps the fast poll rhythm). */
export function touch() {
  set({ lastActivity: Date.now() });
}

// ---------------------------------------------------------------- polling

let timer: number | undefined;
let failures = 0;
let polling = false;

async function pollOnce(): Promise<void> {
  if (polling) return;
  polling = true;
  try {
    const s = get();
    const after = s.loaded ? lastCursor() : undefined;
    const res = await supportApi.poll({ after, markRead: s.open && document.visibilityState === 'visible', lang: lang() });
    const first = !get().loaded;
    if (first) {
      for (const m of res.messages) seen.add(m.id);
      set({ messages: mergeMessages(get().messages, res.messages), loaded: true, loadFailed: false, complete: isHistoryComplete(res.messages.length) });
    } else {
      receive(res.messages, true);
    }
    if (res.messages.length > 0 && !first) touch();
    set({ status: res.thread.status, hours: res.hours, whatsapp: res.whatsapp, enabled: res.enabled, unread: get().open ? 0 : res.unread, online: true });
    failures = 0;
  } catch (e) {
    failures += 1;
    if (!get().loaded) set({ loadFailed: true });
    if (isApiError(e) && e.code === 'offline') set({ online: false });
  } finally {
    polling = false;
  }
}

/** The newest id we know of, including ones still waiting behind the typing dots. */
function lastCursor(): number | undefined {
  const shown = lastMessageId(get().messages);
  const all = seen.size > 0 ? Math.max(...seen) : undefined;
  return all ?? shown;
}

function schedule() {
  window.clearTimeout(timer);
  if (!get().open) return;
  const delay = nextPollDelay({ hidden: document.visibilityState !== 'visible', idleMs: Date.now() - get().lastActivity, failures });
  if (delay === null) return;
  timer = window.setTimeout(() => {
    void pollOnce().then(schedule);
  }, delay);
}

/** Try the first load again after it failed. */
export function reloadSupport() {
  void pollOnce().then(schedule);
}

/** Open the panel: fetch right away, then keep polling. */
export function openSupport() {
  if (get().open) return;
  set({ open: true, unread: 0 });
  touch();
  void pollOnce().then(schedule);
}

export function closeSupport() {
  if (!get().open) return;
  window.clearTimeout(timer);
  set({ open: false });
}

// ---------------------------------------------------------------- sending

const newId = (): string => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `c${Date.now()}${Math.random().toString(16).slice(2)}`);

async function deliver(clientId: string, run: () => Promise<{ messages: SupportMessageDto[]; thread: { status: SupportStatus } }>) {
  try {
    const res = await run();
    // The picture just sent is already on screen: keep it for the confirmed message so it does not flash or download again.
    const sentImage = get().pending.find((p) => p.clientId === clientId)?.image;
    const att = res.messages.find((m) => m.clientId === clientId)?.attachment;
    if (sentImage && att) attachmentCache.set(att.id, sentImage.url);
    else if (sentImage) URL.revokeObjectURL(sentImage.url);
    // The confirmed copy goes in first; the unsent one disappears right after (it is hidden as soon as its id shows up anyway).
    receive(res.messages, true);
    set((s) => ({ pending: s.pending.filter((p) => p.clientId !== clientId), status: res.thread.status, online: true }));
    touch();
    window.clearTimeout(timer);
    schedule();
  } catch (e) {
    if (isApiError(e) && e.code === 'chat_disabled') set({ enabled: false });
    if (isApiError(e) && e.code === 'offline') set({ online: false });
    set((s) => ({ pending: s.pending.map((p) => (p.clientId === clientId ? { ...p, status: 'failed' as const } : p)) }));
  }
}

/** Pictures already shown in the chat, by attachment id (object URLs). Cleared with the conversation. */
export const attachmentCache = new Map<string, string>();

function clearAttachmentCache() {
  for (const url of attachmentCache.values()) URL.revokeObjectURL(url);
  attachmentCache.clear();
}

/** Send a picture (already shrunk to a JPEG) with an optional note and the page context. It shows at once like a text message. */
export function sendPicture(input: { blob: Blob; width: number; height: number; note: string; context: SupportContextMeta }) {
  const clientId = newId();
  const image = { blob: input.blob, url: URL.createObjectURL(input.blob), width: input.width, height: input.height, context: input.context };
  set((s) => ({ pending: [...s.pending, { clientId, body: input.note.trim(), createdAt: new Date().toISOString(), status: 'sending', image }] }));
  touch();
  void deliver(clientId, () => supportApi.sendImage(image.blob, input.note.trim(), clientId, lang(), image.context));
}

export function sendMessage(body: string) {
  const text = body.trim();
  if (!text) return;
  const clientId = newId();
  set((s) => ({ pending: [...s.pending, { clientId, body: text, createdAt: new Date().toISOString(), status: 'sending' }] }));
  touch();
  void deliver(clientId, () => supportApi.send(text, clientId, lang()));
}

export function retryMessage(clientId: string) {
  const p = get().pending.find((x) => x.clientId === clientId);
  if (!p) return;
  set((s) => ({ pending: s.pending.map((x) => (x.clientId === clientId ? { ...x, status: 'sending' as const } : x)) }));
  void deliver(clientId, () => (p.image ? supportApi.sendImage(p.image.blob, p.body, clientId, lang(), p.image.context) : supportApi.send(p.body, clientId, lang())));
}

/** The dentist tapped a quick question: their choice shows at once, the answer follows behind the typing dots. */
export function askQuick(id: QuickReplyId) {
  const clientId = newId();
  set((s) => ({ pending: [...s.pending, { clientId, body: quickLabel(id, lang()), createdAt: new Date().toISOString(), status: 'sending' }] }));
  touch();
  void deliver(clientId, () => supportApi.quick(id, clientId, lang()));
}

export function dismissFailed(clientId: string) {
  const image = get().pending.find((p) => p.clientId === clientId)?.image;
  if (image) URL.revokeObjectURL(image.url);
  set((s) => ({ pending: s.pending.filter((p) => p.clientId !== clientId) }));
}

// ---------------------------------------------------------------- background (panel closed)

/**
 * The pulse (features/pulse) brings the unread count, the on/off switch and the WhatsApp number with every answer, so the closed chat no longer
 * asks for them on its own timer. While the panel is open the polling below owns the unread count (it is 0 then) and the pulse must not overwrite it.
 */
export function applySupportSummary(userId: string, summary: { unread: number; enabled: boolean; whatsapp: string | null }) {
  if (get().userId !== userId) {
    resetSupport();
    set({ userId });
  }
  if (get().open) return;
  set({ unread: summary.unread, enabled: summary.enabled, whatsapp: summary.whatsapp, online: true });
}

/** Start the background part for this account (the open chat's refresh on return, and the online / offline marks). Returns the stop function. */
export function startSupportBackground(userId: string): () => void {
  if (get().userId !== userId) {
    resetSupport();
    set({ userId });
  }
  const onVisible = () => {
    // An open chat looks again on return; a closed one waits for the pulse (it asks at once when the tab comes back).
    if (document.visibilityState === 'visible' && get().open) void pollOnce().then(schedule);
  };
  const onOnline = () => {
    set({ online: true });
    if (get().open) void pollOnce().then(schedule);
  };
  const onOffline = () => set({ online: false });
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  return () => {
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
  };
}

/** Forget everything (sign-out, or another account on the same device). */
export function resetSupport() {
  window.clearTimeout(timer);
  seen.clear();
  queue = [];
  failures = 0;
  for (const p of get().pending) if (p.image) URL.revokeObjectURL(p.image.url);
  clearAttachmentCache();
  set(initial());
}
