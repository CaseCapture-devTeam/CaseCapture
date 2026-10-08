import { TEAM_MENTIONS_MAX } from '@casecapture/shared';
import { drName } from './names';
import type { TeamMember } from './journal';

/**
 * @mentions in a comment (round 7). Pure helpers: which colleagues the picker offers while the writer types an "@", what a chosen name looks like in the text,
 * which of the chosen colleagues are still named in the final text (only those are sent), and how a comment is cut into plain words and "@Name" chips.
 *
 * A mention is only the words "@Dr Sara Adel" inside the comment (sealed with it, like any word) plus the colleague's account id sent beside the ciphertext.
 */

/** The longest text after an "@" that still counts as a search for a name. */
export const MENTION_QUERY_MAX = 30;

/** "@Dr Sara Adel": what the picker writes into the text for a colleague. */
export const mentionToken = (name: string, lang: string): string => `@${drName(name, lang)}`;

/** An "@" being typed right before the caret: where it starts and what has been typed after it (null when the caret is not inside one). */
export function mentionQueryAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at < 0) return null;
  // The "@" must open a word: at the very start or right after a space or a line break (so an e-mail address never opens the picker).
  if (at > 0 && !/\s/.test(before[at - 1]!)) return null;
  const query = before.slice(at + 1);
  if (query.length > MENTION_QUERY_MAX || /[\n@]/.test(query)) return null;
  // "@ " (a space right after) is a lone sign, not a search.
  if (query.length > 0 && /^\s/.test(query)) return null;
  return { start: at, query };
}

const fold = (s: string): string => s.normalize('NFKD').replace(/[̀-ًͯ-ٰٟ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** The colleagues the picker offers for what has been typed: every word typed must be part of the name (title ignored); names that start with it come first. */
export function mentionCandidates(members: readonly TeamMember[], viewerId: string, query: string): TeamMember[] {
  const words = fold(query).split(' ').filter(Boolean);
  const hit = (m: TeamMember): number => {
    if (!words.length) return 1;
    const name = fold(m.name);
    const shown = fold(`${drName(m.name, 'en')} ${drName(m.name, 'ar')}`);
    if (!words.every((w) => name.includes(w) || shown.includes(w))) return 0;
    return name.startsWith(words[0]!) || name.split(' ').some((p) => p.startsWith(words[0]!)) ? 2 : 1;
  };
  return members
    .filter((m) => m.userId !== viewerId)
    .map((m) => ({ m, score: hit(m) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.m.name.localeCompare(b.m.name))
    .map((x) => x.m);
}

/** Put the chosen colleague's name where the "@query" was and move on one space; returns the new text and where the caret goes. */
export function insertMention(text: string, start: number, caret: number, token: string): { text: string; caret: number } {
  const after = text.slice(caret);
  const gap = /^\s/.test(after) ? '' : ' ';
  const next = `${text.slice(0, start)}${token}${gap}${after}`;
  return { text: next, caret: start + token.length + 1 };
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** After a name: the end of the text, a space, or ordinary punctuation (so "@Dr Sara" is not found inside "@Dr Sarah"). */
const AFTER = '(?=$|[\\s.,;:!?،؛؟)\\]”"\'])';

/** True when the text still holds this exact "@Name" as a word of its own (at the start or after a space). */
export function holdsMention(text: string, token: string): boolean {
  return new RegExp(`(^|\\s)${escape(token)}${AFTER}`, 'iu').test(text);
}

/** The account ids that are sent with the comment: the colleagues chosen in the picker whose "@Name" is still in the text, at most `TEAM_MENTIONS_MAX`. */
export function mentionsStillIn(text: string, picked: ReadonlyMap<string, string>): string[] {
  const out: string[] = [];
  for (const [userId, token] of picked) if (holdsMention(text, token)) out.push(userId);
  return out.slice(0, TEAM_MENTIONS_MAX);
}

export interface MentionPart {
  text: string;
  /** The member this chip names (set only for an "@Name" that is a colleague of the case). */
  userId?: string;
}

/**
 * A comment cut into plain words and "@Name" chips. A chip is an "@" + the name of a member of the case (with or without "Dr"), at the start or after a space.
 * The longest name wins ("@Dr Sara Adel" before "@Dr Sara"). Nothing else is ever turned into a chip.
 */
export function splitMentions(text: string, members: readonly Pick<TeamMember, 'userId' | 'name'>[]): MentionPart[] {
  const names: Array<{ token: string; userId: string }> = [];
  for (const m of members) {
    const forms = new Set([`@${m.name.trim()}`, mentionToken(m.name, 'en'), mentionToken(m.name, 'ar')]);
    for (const token of forms) if (token.length > 1) names.push({ token, userId: m.userId });
  }
  if (!names.length || !text.includes('@')) return [{ text }];
  names.sort((a, b) => b.token.length - a.token.length);
  const re = new RegExp(`(^|\\s)(${names.map((n) => escape(n.token)).join('|')})${AFTER}`, 'giu');
  const byToken = new Map(names.map((n) => [n.token.toLowerCase(), n.userId]));
  const parts: MentionPart[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const lead = m[1] ?? '';
    const token = m[2]!;
    const start = (m.index ?? 0) + lead.length;
    if (start > last) parts.push({ text: text.slice(last, start) });
    parts.push({ text: token, userId: byToken.get(token.toLowerCase())! });
    last = start + token.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts.length ? parts : [{ text }];
}

/** Does this comment mention the viewer? (Their own comment never does.) */
export function mentionsViewer(text: string, viewer: Pick<TeamMember, 'userId' | 'name'>): boolean {
  if (!text.includes('@')) return false;
  return splitMentions(text, [viewer]).some((p) => p.userId === viewer.userId);
}
