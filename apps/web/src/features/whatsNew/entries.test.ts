import { describe, expect, it } from 'vitest';
import { SCENE_COUNT, TEAM_ONLY_SCENES } from '@/features/howItWorks/logic';
import { ENTRY_MAX_CHARS, WHATS_NEW_ENTRIES } from './entries';
import { groupByMonth, monthLabel, unseenEntryIds, visibleEntries, watchableScene } from './logic';

describe('the What’s new list (entries.ts)', () => {
  it('has a unique, stable, kebab-case id on every line', () => {
    const ids = WHATS_NEW_ENTRIES.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id, id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it('has both languages on every line, short enough to read at a glance', () => {
    for (const e of WHATS_NEW_ENTRIES) {
      for (const text of [e.en, e.ar]) {
        expect(text.trim(), e.id).not.toBe('');
        expect(text.length, `${e.id} (${text.length} characters)`).toBeLessThanOrEqual(ENTRY_MAX_CHARS);
      }
      // The Arabic line really is Arabic and the English one really is not.
      expect(e.ar, e.id).toMatch(/[؀-ۿ]/);
      expect(e.en, e.id).not.toMatch(/[؀-ۿ]/);
    }
  });

  it('never uses an em dash in what a dentist reads', () => {
    for (const e of WHATS_NEW_ENTRIES) {
      expect(e.en, e.id).not.toContain('—');
      expect(e.ar, e.id).not.toContain('—');
    }
  });

  it('gives every line a real month, newest first', () => {
    const months = WHATS_NEW_ENTRIES.map((e) => e.month);
    for (const m of months) expect(m).toMatch(/^\d{4}-(0[1-9]|1[0-2])$/);
    expect([...months].sort().reverse()).toEqual(months);
  });

  it('points every scene at a scene the story has, and a team scene only from a team-only line', () => {
    for (const e of WHATS_NEW_ENTRIES) {
      if (e.scene === undefined) continue;
      expect(Number.isInteger(e.scene) && e.scene >= 1 && e.scene <= SCENE_COUNT, e.id).toBe(true);
      if (TEAM_ONLY_SCENES.includes(e.scene)) expect(e.teamsOnly, e.id).toBe(true);
    }
  });

  it('starts with the seed lines of October 2026, newest first', () => {
    expect(WHATS_NEW_ENTRIES.slice(0, 12).map((e) => e.id)).toEqual([
      'pictures-self-repair', 'tooth-popup-steady', 'notify-phone', 'tooth-smart', 'photo-pen-zoom', 'team-network',
      'progress-mouth', 'team-tabs-tour', 'how-it-works-parts', 'chart-more-options', 'mouth-chart', 'journey-plan-steps',
    ]);
    expect(WHATS_NEW_ENTRIES.filter((e) => e.teamsOnly).map((e) => e.id)).toEqual(['notify-phone', 'team-network', 'team-tabs-tour']);
    expect(WHATS_NEW_ENTRIES.filter((e) => e.scene !== undefined).map((e) => [e.id, e.scene])).toEqual([['notify-phone', 26], ['tooth-smart', 23], ['photo-pen-zoom', 25], ['progress-mouth', 24]]);
  });
});

describe('reading the list', () => {
  const list = [
    { id: 'c', month: '2026-11', en: 'C', ar: 'ج' },
    { id: 'b', month: '2026-10', en: 'B', ar: 'ب', teamsOnly: true as const, scene: 26 },
    { id: 'a', month: '2026-10', en: 'A', ar: 'أ', scene: 23 },
  ];

  it('hides the team-only lines unless Team cases is on', () => {
    expect(visibleEntries(false, list).map((e) => e.id)).toEqual(['c', 'a']);
    expect(visibleEntries(true, list).map((e) => e.id)).toEqual(['c', 'b', 'a']);
  });

  it('marks as new the lines above the newest one the dentist has seen, however many lines were added at the top', () => {
    expect(unseenEntryIds(null, true, list)).toEqual(['c', 'b', 'a']);
    expect(unseenEntryIds(null, false, list)).toEqual(['c', 'a']);
    expect(unseenEntryIds('c', true, list)).toEqual([]);
    expect(unseenEntryIds('a', true, list)).toEqual(['c', 'b']);
    expect(unseenEntryIds('a', false, list)).toEqual(['c']);
    // A line added at the top later is the only new one.
    const later = [{ id: 'd', month: '2026-11', en: 'D', ar: 'د' }, ...list];
    expect(unseenEntryIds('c', true, later)).toEqual(['d']);
  });

  it('marks nothing when the seen note names a line that is not in the list (removed, or from a newer app)', () => {
    expect(unseenEntryIds('gone', true, list)).toEqual([]);
  });

  it('groups the lines under their month, keeping the order', () => {
    expect(groupByMonth(list).map((g) => [g.month, g.entries.map((e) => e.id)])).toEqual([['2026-11', ['c']], ['2026-10', ['b', 'a']]]);
    expect(groupByMonth([])).toEqual([]);
  });

  it('writes the month in the app language', () => {
    expect(monthLabel('2026-10', 'en')).toBe('October 2026');
    expect(monthLabel('2026-01', 'en')).toBe('January 2026');
    expect(monthLabel('2026-10', 'ar')).toContain('أكتوبر');
  });

  it('offers a Watch link only for a scene the dentist has', () => {
    const noTeam = Array.from({ length: SCENE_COUNT }, (_, i) => i + 1).filter((n) => !TEAM_ONLY_SCENES.includes(n));
    expect(watchableScene(list[2]!, noTeam)).toBe(23);
    expect(watchableScene(list[1]!, noTeam)).toBeNull();
    expect(watchableScene(list[1]!, [...noTeam, 26])).toBe(26);
    expect(watchableScene(list[0]!, noTeam)).toBeNull();
  });
});
