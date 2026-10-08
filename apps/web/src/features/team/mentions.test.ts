import { describe, expect, it } from 'vitest';
import { TEAM_MENTIONS_MAX } from '@casecapture/shared';
import type { TeamMember } from './journal';
import { holdsMention, insertMention, mentionCandidates, mentionQueryAt, mentionToken, mentionsStillIn, mentionsViewer, splitMentions } from './mentions';

const m = (userId: string, name: string, role: TeamMember['role'] = 'contributor'): TeamMember => ({ userId, name, role, joinedAt: 1 });
const team = [m('lead', 'Yousef Nabil', 'lead'), m('sara', 'Sara Adel'), m('nour', 'Dr Nour Hassan'), m('me', 'Mona Fathy'), m('ar', 'سارة علي')];

describe('the @ being typed', () => {
  it('opens at the start and after a space or a line break, with what was typed after it', () => {
    expect(mentionQueryAt('@', 1)).toEqual({ start: 0, query: '' });
    expect(mentionQueryAt('hello @sa', 9)).toEqual({ start: 6, query: 'sa' });
    expect(mentionQueryAt('hello\n@Dr Sa', 12)).toEqual({ start: 6, query: 'Dr Sa' });
    expect(mentionQueryAt('@sara and more', 5)).toEqual({ start: 0, query: 'sara' });
  });
  it('does not open inside an e-mail address, after a space after the sign, or when too long', () => {
    expect(mentionQueryAt('mail me at a@b', 14)).toBeNull();
    expect(mentionQueryAt('call @ now', 7)).toBeNull();
    expect(mentionQueryAt('hello', 5)).toBeNull();
    expect(mentionQueryAt(`@${'x'.repeat(40)}`, 41)).toBeNull();
    expect(mentionQueryAt('@a\nb', 4)).toBeNull();
  });
});

describe('who the picker offers', () => {
  it('leaves the writer out, includes the lead, and filters by every typed word', () => {
    const all = mentionCandidates(team, 'me', '').map((x) => x.userId);
    expect([...all].sort()).toEqual(['ar', 'lead', 'nour', 'sara']);
    expect(mentionCandidates(team, 'me', 'sa').map((x) => x.userId)).toEqual(['sara', 'nour']); // "Hassan" holds "sa" too, but "Sara" starts with it
    expect(mentionCandidates(team, 'me', 'dr nour').map((x) => x.userId)).toEqual(['nour']);
    expect(mentionCandidates(team, 'me', 'adel sara').map((x) => x.userId)).toEqual(['sara']);
    expect(mentionCandidates(team, 'me', 'zzz')).toEqual([]);
  });
  it('finds an Arabic name, with or without the title', () => {
    expect(mentionCandidates(team, 'me', 'سارة').map((x) => x.userId)).toEqual(['ar']);
    expect(mentionCandidates(team, 'me', 'د. سارة').map((x) => x.userId)).toEqual(['ar']);
  });
  it('names that start with what was typed come first', () => {
    const t2 = [m('a', 'Ahmed Sara'), m('b', 'Sara Zaki'), m('c', 'Mustafa Alsarawi')];
    expect(mentionCandidates(t2, 'x', 'sar').map((x) => x.userId).slice(0, 2).sort()).toEqual(['a', 'b']);
    expect(mentionCandidates(t2, 'x', 'sar').map((x) => x.userId)[2]).toBe('c');
  });
});

describe('the name in the text', () => {
  it('is "@" + the name with its title said once, in the language of the writer', () => {
    expect(mentionToken('Sara Adel', 'en')).toBe('@Dr Sara Adel');
    expect(mentionToken('Dr Nour Hassan', 'en')).toBe('@Dr Nour Hassan');
    expect(mentionToken('سارة علي', 'ar')).toBe('@د. سارة علي');
  });
  it('replaces the "@query" and puts the caret after the name and a space', () => {
    expect(insertMention('hi @sa there', 3, 6, '@Dr Sara Adel')).toEqual({ text: 'hi @Dr Sara Adel there', caret: 17 });
    expect(insertMention('hi @sa', 3, 6, '@Dr Sara Adel')).toEqual({ text: 'hi @Dr Sara Adel ', caret: 17 });
  });
  it('is found again only as a word of its own', () => {
    expect(holdsMention('thanks @Dr Sara Adel, see you', '@Dr Sara Adel')).toBe(true);
    expect(holdsMention('@Dr Sara Adel', '@Dr Sara Adel')).toBe(true);
    expect(holdsMention('thanks @Dr Sara Adelman', '@Dr Sara Adel')).toBe(false);
    expect(holdsMention('mail@Dr Sara Adel', '@Dr Sara Adel')).toBe(false);
    expect(holdsMention('thanks @dr sara adel', '@Dr Sara Adel')).toBe(true);
  });
  it('sends only the ids whose "@Name" is still in the text, at most five', () => {
    const picked = new Map([
      ['sara', '@Dr Sara Adel'],
      ['nour', '@Dr Nour Hassan'],
    ]);
    expect(mentionsStillIn('ok @Dr Sara Adel please', picked)).toEqual(['sara']);
    expect(mentionsStillIn('nothing here', picked)).toEqual([]);
    expect(mentionsStillIn('@Dr Sara Adel @Dr Nour Hassan', picked)).toEqual(['sara', 'nour']);
    const six = new Map(Array.from({ length: 6 }, (_, i) => [`u${i}`, `@Dr U${i}`] as const));
    expect(mentionsStillIn(Array.from(six.values()).join(' '), six)).toHaveLength(TEAM_MENTIONS_MAX);
  });
});

describe('chips', () => {
  it('cuts a comment into words and "@Name" chips of members of the case, the longest name first', () => {
    const parts = splitMentions('Please check @Dr Sara Adel, and @Dr Nour Hassan. Also @someone and a@b.', team);
    expect(parts.filter((p) => p.userId).map((p) => [p.text, p.userId])).toEqual([
      ['@Dr Sara Adel', 'sara'],
      ['@Dr Nour Hassan', 'nour'],
    ]);
    expect(parts.map((p) => p.text).join('')).toBe('Please check @Dr Sara Adel, and @Dr Nour Hassan. Also @someone and a@b.');
  });
  it('knows a name without the title, and an Arabic name', () => {
    expect(splitMentions('@Sara Adel look', team).find((p) => p.userId)?.userId).toBe('sara');
    expect(splitMentions('شكرًا @د. سارة علي.', team).find((p) => p.userId)?.userId).toBe('ar');
  });
  it('a text with no @, or no matching member, is one plain part', () => {
    expect(splitMentions('no sign here', team)).toEqual([{ text: 'no sign here' }]);
    expect(splitMentions('@Dr Nobody', team).every((p) => !p.userId)).toBe(true);
    expect(splitMentions('@Dr Sara Adel', [])).toEqual([{ text: '@Dr Sara Adel' }]);
  });
  it('does not turn a longer name into a chip of a shorter one', () => {
    expect(splitMentions('@Dr Sara Adelman', team).some((p) => p.userId)).toBe(false);
  });
  it('knows when the viewer is mentioned', () => {
    expect(mentionsViewer('hi @Dr Sara Adel', team[1]!)).toBe(true);
    expect(mentionsViewer('hi @Dr Nour Hassan', team[1]!)).toBe(false);
    expect(mentionsViewer('no sign', team[1]!)).toBe(false);
  });
});
