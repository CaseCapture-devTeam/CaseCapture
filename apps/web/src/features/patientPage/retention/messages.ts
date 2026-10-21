/**
 * WHAT THE PAGE'S FRAME MAY SAY TO ITS PARENT. The frame is a sandbox that runs a script the dentist's page never wrote; the parent treats every message as untrusted: it must come from that frame's own
 * window, be exactly this shape, and name only a card, an action and a value from the fixed lists below. Anything else is dropped without a word.
 */

export const FRAME_CARDS = ['today', 'visit', 'late', 'care', 'rate', 'notify', 'done', 'next'] as const;
export const FRAME_ACTS = ['late', 'confirm', 'open_other', 'pick', 'other', 'back', 'calendar', 'book', 'booked', 'feel', 'again', 'care_wa', 'care_call', 'rate', 'note', 'review', 'review_google', 'review_facebook', 'prompt', 'notify_on', 'notify_off', 'notify_later'] as const;
export type FrameCard = (typeof FRAME_CARDS)[number];
export type FrameAct = (typeof FRAME_ACTS)[number];

export interface FrameMessage {
  act: FrameAct;
  card: FrameCard;
  /** Date, choice or number, already checked against the act. */
  v: string;
  note?: string;
  /** With a note: the patient's own tick "the doctor may show my words on their public page, without my name". Only ever `true` here. */
  share?: true;
}

/** Values each act may carry (a pattern; the empty text for "no value"). */
const VALUE: Record<FrameAct, RegExp> = {
  late: /^\d{4}-\d{2}-\d{2}$/,
  confirm: /^yes$/,
  open_other: /^$/,
  pick: /^(earlier|later|other_day)$/,
  other: /^(earlier|later|other_day)$/,
  back: /^$/,
  calendar: /^$/,
  book: /^$/,
  booked: /^$/,
  feel: /^(fine|pain|call)$/,
  again: /^$/,
  care_wa: /^$/,
  care_call: /^$/,
  rate: /^[1-5]$/,
  note: /^$/,
  review: /^$/,
  review_google: /^$/,
  review_facebook: /^$/,
  prompt: /^[0-3]$/,
  notify_on: /^$/,
  notify_off: /^$/,
  notify_later: /^$/,
};

/** Where the page's frame is scrolled and which language it shows, kept so a newer copy can be swapped in at the same place (see `frameScript.ts`). */
export interface FramePosition {
  y: number;
  lg: 'en' | 'ar';
}

/** A position report ({cc:3, y, lg}) from the page's own frame, or null for anything else. */
export function parseFramePosition(data: unknown, from: unknown, frame: unknown): FramePosition | null {
  if (!from || from !== frame) return null;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const m = data as Record<string, unknown>;
  if (m.cc !== 3 || typeof m.y !== 'number' || !Number.isFinite(m.y)) return null;
  if (m.lg !== 'en' && m.lg !== 'ar') return null;
  return { y: Math.min(10_000_000, Math.max(0, Math.round(m.y))), lg: m.lg };
}

/** The message when it is valid, else null. `from` is the window that sent it; `frame` the only window the parent listens to. */
export function parseFrameMessage(data: unknown, from: unknown, frame: unknown): FrameMessage | null {
  if (!from || from !== frame) return null;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const m = data as Record<string, unknown>;
  if (m.cc !== 1) return null;
  const act = m.act;
  const card = m.card;
  const v = m.v;
  if (typeof act !== 'string' || !(FRAME_ACTS as readonly string[]).includes(act)) return null;
  if (typeof card !== 'string' || !(FRAME_CARDS as readonly string[]).includes(card)) return null;
  if (typeof v !== 'string' || v.length > 20 || !VALUE[act as FrameAct].test(v)) return null;
  const note = m.note;
  if (note !== undefined && (typeof note !== 'string' || act !== 'note')) return null;
  const share = m.share;
  if (share !== undefined && (typeof share !== 'boolean' || act !== 'note')) return null;
  return {
    act: act as FrameAct,
    card: card as FrameCard,
    v,
    ...(typeof note === 'string' ? { note: note.replace(/\s+/g, ' ').trim().slice(0, 400) } : {}),
    // The patient's own tick travels with a note only, and only when it is on.
    ...(share === true && typeof note === 'string' ? { share: true as const } : {}),
  };
}
