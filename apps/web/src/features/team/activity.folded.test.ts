import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty } from '@/app/stores';
import { activityFeed } from './activity';
import { teamView, type Author, type EntryDraft, type JournalEntry, type TeamMember } from './journal';
import { activityJournalsOf, journalsOf, type StampedRow } from './pull';
import { plain } from './page/rich';
import { sampleCases } from './sampleData';

const HOUR = 3_600_000;
const NOW = new Date(2026, 9, 8, 12, 0, 0).getTime();
const LEAD: Author = { userId: 'u-lead', name: 'Dr. Lead' };
const NADA: Author = { userId: 'u-nada', name: 'Dr. Nada' };
const BLOB = 'abcdefghijklmnop';

const seed = sampleCases(LEAD, NOW)[0]!;
const members: TeamMember[] = [
  { ...LEAD, role: 'lead', joinedAt: NOW - 20 * HOUR },
  { ...NADA, role: 'contributor', joinedAt: NOW - 19 * HOUR, stageIds: ['p:1'] },
];

let n = 0;
const entry = (by: Author, at: number, rest: EntryDraft): JournalEntry => ({ id: `fld${String(++n).padStart(9, '0')}`, at, by, ...rest }) as JournalEntry;
const row = (seq: number, kind: StampedRow['kind'], e: JournalEntry): StampedRow => ({ seq, authorId: e.by.userId, kind, entry: e });

const tick = (at: number, stepKey: string) => entry(NADA, at, { type: 'step_status', stageId: 'p:1', stepKey, status: 'done' });
const photo = (at: number) => entry(NADA, at, { type: 'photo_added', stageId: 'p:1', blobId: BLOB, r: 'b', w: 10, h: 10 });

function rowsAndEntries() {
  const t1 = tick(NOW - 5 * HOUR, 'a');
  const p1 = photo(NOW - 4 * HOUR);
  const p2 = photo(NOW - 4 * HOUR + 60_000);
  const comment = entry(LEAD, NOW - HOUR, { type: 'comment', stageId: 'p:1', text: 'Nice' });
  const rows: StampedRow[] = [row(1, 'step', t1), row(2, 'photo', p1), row(3, 'photo', p2), row(4, 'comment', comment)];
  return { rows, all: [t1, p1, p2, comment] };
}

function feedOf(foldedSeq: number, viewer: Author, dropStepsOf?: string) {
  const { rows, all } = rowsAndEntries();
  const sp = getSpecialty('endo');
  const journals = journalsOf(rows, { foldedSeq, ...(dropStepsOf ? { dropStepsOf } : {}) }, []);
  const activityJournals = activityJournalsOf(rows, []);
  const view = teamView(seed.body, sp, members, journals.flat(), viewer.userId);
  const rowsOut = activityFeed(view, { journals, activityJournals, body: seed.body, specialty: sp, members }, viewer.userId, i18n.t.bind(i18n));
  return { rowsOut, all, journals };
}
const texts = (r: { text: string }[]) => r.map((x) => plain(x.text));

beforeEach(async () => {
  n = 0;
  await i18n.changeLanguage('en');
});
afterEach(() => i18n.changeLanguage('en'));

describe('activityFeed: rows a checkpoint of the body already holds', () => {
  it('the lead still sees a colleague tick and pictures that the folded body already holds', () => {
    const { rowsOut, journals } = feedOf(3, LEAD, LEAD.userId);
    // The screens that apply the journals do not get them (they are in the body) ...
    expect(journals.flat().some((e) => e.type === 'photo_added' || e.type === 'step_status')).toBe(false);
    // ... the feed tells them.
    const said = texts(rowsOut);
    expect(said.some((x) => x.startsWith('Dr. Nada ticked'))).toBe(true);
    expect(said.some((x) => /^Dr\. Nada added 2 photos to /.test(x))).toBe(true);
    expect(said.some((x) => x.startsWith('You commented'))).toBe(true);
  });

  it('a colleague view (nothing folded) is the same as before: each entry once, the pictures grouped', () => {
    const { rowsOut } = feedOf(0, NADA);
    const said = texts(rowsOut);
    expect(said.filter((x) => x.includes('ticked'))).toHaveLength(1);
    const photos = rowsOut.filter((r) => r.kind === 'photos');
    expect(photos).toHaveLength(1);
    expect(photos[0]!.count).toBe(2);
  });

  it('the same feed with and without the extra rows when nothing is folded', () => {
    const { rows } = rowsAndEntries();
    const sp = getSpecialty('endo');
    const journals = journalsOf(rows, { foldedSeq: 0 }, []);
    const view = teamView(seed.body, sp, members, journals.flat(), LEAD.userId);
    const t = i18n.t.bind(i18n);
    const withAll = activityFeed(view, { journals, activityJournals: activityJournalsOf(rows, []), body: seed.body, specialty: sp, members }, LEAD.userId, t).map((r) => r.id);
    const without = activityFeed(view, { journals, body: seed.body }, LEAD.userId, t).map((r) => r.id);
    expect(withAll).toEqual(without);
  });

  it('an extra row the team rules reject (a stage the colleague does not own) is not shown', () => {
    const bad = entry(NADA, NOW - 3 * HOUR, { type: 'step_status', stageId: 'p:0', stepKey: 'x', status: 'done' });
    const sp = getSpecialty('endo');
    const view = teamView(seed.body, sp, members, [], LEAD.userId);
    const rows = activityFeed(view, { journals: [], activityJournals: [[bad]], body: seed.body, specialty: sp, members }, LEAD.userId, i18n.t.bind(i18n));
    expect(rows.some((r) => r.kind === 'step')).toBe(false);
  });
});

describe('activityFeed: a colleague suggesting steps', () => {
  it('says how many steps were suggested for the stage', () => {
    const sp = getSpecialty('endo');
    const prop = entry(NADA, NOW - HOUR, {
      type: 'proposal',
      proposalId: 'prop00000001',
      target: { kind: 'stage_steps', stageId: 'p:1' },
      change: { add: ['One', 'Two'] },
      reason: 'Needed',
    });
    const view = teamView(seed.body, sp, members, [prop], LEAD.userId);
    const rows = activityFeed(view, { journals: [[prop]], body: seed.body }, LEAD.userId, i18n.t.bind(i18n));
    expect(texts(rows).some((x) => /^Dr\. Nada suggested adding 2 steps to /.test(x))).toBe(true);
  });

  it('says it in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    const sp = getSpecialty('endo');
    const prop = entry(NADA, NOW - HOUR, {
      type: 'proposal',
      proposalId: 'prop00000002',
      target: { kind: 'stage_steps', stageId: 'p:1' },
      change: { add: ['One', 'Two'] },
      reason: 'Needed',
    });
    const view = teamView(seed.body, sp, members, [prop], LEAD.userId);
    const rows = activityFeed(view, { journals: [[prop]], body: seed.body }, LEAD.userId, i18n.t.bind(i18n));
    expect(texts(rows).some((x) => x.includes('اقترح إضافة خطوتين إلى'))).toBe(true);
  });
});
