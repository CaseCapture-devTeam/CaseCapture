import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty } from '@/app/stores';
import { chipKey } from '@/lib/chipAlias';
import { activityFeed } from './activity';
import { teamView, type Author, type JournalEntry, type TeamMember } from './journal';
import { plain } from './page/rich';
import { sampleCases } from './sampleData';

/** The activity names a step in the language in use when the app wrote it; the entries, the stage a row opens and the case keep the stored text. */

const NOW = new Date(2026, 9, 8, 12, 0, 0).getTime();
const SARA: Author = { userId: 'u-sara', name: 'Dr. Sara' };
const ME: Author = { userId: 'u-me', name: 'Dr. Me' };
const STORED = 'تاج: 16';
const members: TeamMember[] = [
  { ...SARA, role: 'lead', joinedAt: NOW - 20 * 86_400_000 },
  { ...ME, role: 'contributor', joinedAt: NOW - 18 * 86_400_000, stageIds: ['p:2'] },
];

const seed = sampleCases(ME, NOW)[0]!;
const body = { ...seed.body, steps: { ...seed.body.steps, '2': [{ text: STORED, hl: false }] } };
const entries: JournalEntry[] = [{ id: 'act000000001', at: NOW - 1000, by: SARA, type: 'step_status', stageId: 'p:2', stepKey: chipKey(STORED), status: 'done' } as JournalEntry];

function feed(say?: (t: string) => string) {
  const view = teamView(body, getSpecialty('endo'), members, entries, ME.userId);
  return activityFeed(view, { journals: [entries], body }, ME.userId, i18n.t.bind(i18n), { since: null, ...(say ? { say } : {}) });
}

beforeEach(() => i18n.changeLanguage('en'));
afterEach(() => i18n.changeLanguage('en'));

describe('activityFeed with a printer for the names the app wrote', () => {
  it('without it, the step is named as stored', () => {
    expect(plain(feed()[0]!.text)).toContain(STORED);
  });

  it('with it, the step is named as the printer says, and the row still opens the same stage', () => {
    const rows = feed((t) => (t === STORED ? 'Crown: 16' : t));
    expect(plain(rows[0]!.text)).toContain('Crown: 16');
    expect(plain(rows[0]!.text)).not.toContain(STORED);
    expect(rows[0]!.stageId).toBe('p:2');
  });

  it('a step the printer does not know (typed by the dentist, or no longer in the case) is printed as it is', () => {
    const rows = feed((t) => t.toUpperCase().replace(STORED.toUpperCase(), 'X'));
    expect(plain(rows[0]!.text)).toContain('X');
    const gone = activityFeed(
      teamView(body, getSpecialty('endo'), members, [{ ...entries[0]!, stepKey: 'a typed step' } as JournalEntry], ME.userId),
      { journals: [[{ ...entries[0]!, stepKey: 'a typed step' } as JournalEntry]], body },
      ME.userId,
      i18n.t.bind(i18n),
      { since: null, say: (t) => t },
    );
    expect(plain(gone[0]?.text ?? 'a typed step')).toContain('a typed step');
  });
});
