import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty } from '@/app/stores';
import { PHOTO_MERGE_MS, activityFeed, countNew, excerpt, groupByDay, type ActivityRow } from './activity';
import { teamView, type Author, type EntryDraft, type JournalEntry, type TeamMember } from './journal';
import { plain } from './page/rich';
import { sampleCases } from './sampleData';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = new Date(2026, 9, 8, 12, 0, 0).getTime();
const SARA: Author = { userId: 'u-sara', name: 'Dr. Sara' };
const OMAR: Author = { userId: 'u-omar', name: 'Dr. Omar' };
const ME: Author = { userId: 'u-me', name: 'Dr. Me' };
const BLOB = 'abcdefghijklmnop';

const seed = sampleCases(ME, NOW)[0]!;
const members: TeamMember[] = [
  { ...SARA, role: 'lead', joinedAt: NOW - 20 * DAY },
  { ...OMAR, role: 'contributor', joinedAt: NOW - 19 * DAY, stageIds: ['p:1'] },
  { ...ME, role: 'contributor', joinedAt: NOW - 18 * DAY, stageIds: ['p:2'] },
];

let n = 0;
const id = () => `act${String(++n).padStart(9, '0')}`;
const e = (by: Author, at: number, rest: EntryDraft): JournalEntry => ({ id: id(), at, by, ...rest }) as JournalEntry;

function feed(entries: JournalEntry[], viewer: Author = ME, since: number | null = null, team: TeamMember[] = members): ActivityRow[] {
  const sp = getSpecialty('endo');
  const view = teamView(seed.body, sp, team, entries, viewer.userId);
  return activityFeed(view, { journals: [entries], body: seed.body }, viewer.userId, i18n.t.bind(i18n), { since });
}
const texts = (rows: ActivityRow[]) => rows.map((r) => plain(r.text));

beforeEach(async () => {
  n = 0;
  await i18n.changeLanguage('en');
});
afterEach(() => i18n.changeLanguage('en'));

describe('activityFeed: one sentence per kind of entry', () => {
  it('a tick, a skip and a step put back are said with the step in bold', () => {
    const rows = feed([
      e(SARA, NOW - 3 * HOUR, { type: 'step_status', stageId: 'p:0', stepKey: 'access cavity', status: 'done' }),
      e(SARA, NOW - 2 * HOUR, { type: 'step_status', stageId: 'p:0', stepKey: 'locate canals', status: 'skipped' }),
      e(SARA, NOW - HOUR, { type: 'step_status', stageId: 'p:0', stepKey: 'access cavity', status: 'planned' }),
    ]);
    expect(texts(rows).filter((x) => !x.includes('joined'))).toEqual(['Dr. Sara put Access cavity back to planned', 'Dr. Sara skipped Locate canals', 'Dr. Sara ticked Access cavity']);
    expect(rows[0]!.text).toContain('Access cavity');
    expect(rows[0]!.kind).toBe('step');
    expect(rows[0]!.stageId).toBe('p:0');
  });

  it('what the viewer did starts with "You"', () => {
    const rows = feed([e(ME, NOW - HOUR, { type: 'step_status', stageId: 'p:2', stepKey: 'master cone fit', status: 'done' }), e(ME, NOW - 2 * HOUR, { type: 'comment', stageId: 'p:2', text: 'On it.' })]);
    expect(texts(rows)[0]).toBe('You ticked Master cone fit');
    expect(texts(rows)[1]).toMatch(/^You commented on .+: “On it\.”$/);
    expect(rows[0]!.mine).toBe(true);
  });

  it('a comment names the stage and shows at most its first 120 characters', () => {
    const long = 'word '.repeat(60);
    const rows = feed([e(SARA, NOW - HOUR, { type: 'comment', stageId: 'p:1', text: long })]);
    const row = rows.find((r) => r.kind === 'comment')!;
    const quoted = plain(row.text).match(/“(.*)”/)![1]!;
    expect(quoted.endsWith('…')).toBe(true);
    expect(quoted.length).toBeLessThanOrEqual(121);
    expect(row.text).toContain('');
    expect(row.stageId).toBe('p:1');
  });

  it('a suggestion says where, and a suggested new stage says its name', () => {
    const rows = feed([
      e(OMAR, NOW - 2 * HOUR, { type: 'proposal', proposalId: 'prop00000001', target: { kind: 'stage_steps', stageId: 'p:2' }, change: { add: ['X'] }, reason: 'why' }),
      e(OMAR, NOW - HOUR, { type: 'proposal', proposalId: 'prop00000002', target: { kind: 'new_stage', specialty: 'prostho', title: 'Prosthodontics' }, change: { add: ['Crown 16'] }, reason: 'why' }),
    ]);
    const s = texts(rows).filter((x) => x.includes('suggested'));
    expect(s[0]).toBe('Dr. Omar suggested a new stage: Prosthodontics');
    expect(s[1]).toMatch(/^Dr\. Omar suggested adding 1 step to .+/);
    expect(rows.find((r) => r.kind === 'suggest' && r.stageId)!.stageId).toBe('p:2');
  });

  it('an answer says who decided, whose suggestion it was and where', () => {
    const rows = feed([
      e(OMAR, NOW - 3 * HOUR, { type: 'proposal', proposalId: 'prop00000001', target: { kind: 'stage_steps', stageId: 'p:2' }, change: { add: ['X'] }, reason: 'why' }),
      e(SARA, NOW - 2 * HOUR, { type: 'proposal_decision', proposalId: 'prop00000001', decision: 'accepted' }),
      e(ME, NOW - 4 * HOUR, { type: 'proposal', proposalId: 'prop00000002', target: { kind: 'stage_steps', stageId: 'p:2' }, change: { add: ['Y'] }, reason: 'why' }),
      e(SARA, NOW - HOUR, { type: 'proposal_decision', proposalId: 'prop00000002', decision: 'declined' }),
    ]);
    const d = texts(rows).filter((x) => /accepted|declined/.test(x));
    expect(d[0]).toMatch(/^Dr\. Sara declined a suggestion from you in /);
    expect(d[1]).toMatch(/^Dr\. Sara accepted a suggestion from Dr\. Omar in /);
    expect(rows.filter((r) => r.kind === 'decision')).toHaveLength(2);
  });

  it('the lead answering their own page says "You"', () => {
    const lead = feed(
      [
        e(OMAR, NOW - 2 * HOUR, { type: 'proposal', proposalId: 'prop00000001', target: { kind: 'stage_steps', stageId: 'p:1' }, change: { add: ['X'] }, reason: 'why' }),
        e(SARA, NOW - HOUR, { type: 'proposal_decision', proposalId: 'prop00000001', decision: 'accepted' }),
      ],
      SARA,
    );
    expect(texts(lead)[0]).toMatch(/^You accepted a suggestion from Dr\. Omar in /);
  });

  it('a colleague who joined is a row of its own, from the team list; the lead is not "joined"', () => {
    const rows = feed([]);
    expect(texts(rows)).toEqual(['You joined the case', 'Dr. Omar joined the case']);
    expect(rows.map((r) => r.kind)).toEqual(['joined', 'joined']);
    expect(rows[0]!.at).toBe(NOW - 18 * DAY);
    expect(rows.every((r) => r.stageId === undefined)).toBe(true);
  });
});

describe('activityFeed: photos', () => {
  const photo = (by: Author, at: number, stageId = 'p:1') => e(by, at, { type: 'photo_added', stageId, blobId: BLOB, r: 'd', w: 100, h: 100 });

  it('photos by one person on one stage within ten minutes are one row, with the newest time', () => {
    const rows = feed([photo(OMAR, NOW - 30 * 60_000), photo(OMAR, NOW - 25 * 60_000), photo(OMAR, NOW - 21 * 60_000)]);
    const p = rows.filter((r) => r.kind === 'photos');
    expect(p).toHaveLength(1);
    expect(p[0]!.count).toBe(3);
    expect(p[0]!.at).toBe(NOW - 21 * 60_000);
    expect(plain(p[0]!.text)).toMatch(/^Dr\. Omar added 3 photos to /);
    expect(p[0]!.text).toContain('');
  });

  it('one photo reads "1 photo"', () => {
    const p = feed([photo(OMAR, NOW - HOUR)]).find((r) => r.kind === 'photos')!;
    expect(plain(p.text)).toMatch(/^Dr\. Omar added 1 photo to /);
  });

  it('a gap longer than ten minutes, another person, another stage or any other entry in between starts a new row', () => {
    const gap = feed([photo(OMAR, NOW - HOUR), photo(OMAR, NOW - HOUR + PHOTO_MERGE_MS + 1)]).filter((r) => r.kind === 'photos');
    expect(gap).toHaveLength(2);
    const edge = feed([photo(OMAR, NOW - HOUR), photo(OMAR, NOW - HOUR + PHOTO_MERGE_MS)]).filter((r) => r.kind === 'photos');
    expect(edge).toHaveLength(1);
    const people = feed([photo(OMAR, NOW - HOUR), photo(SARA, NOW - HOUR + 60_000)]).filter((r) => r.kind === 'photos');
    expect(people).toHaveLength(2);
    const stages = feed([photo(SARA, NOW - HOUR, 'p:1'), photo(SARA, NOW - HOUR + 60_000, 'p:2')]).filter((r) => r.kind === 'photos');
    expect(stages).toHaveLength(2);
    const between = feed([photo(OMAR, NOW - HOUR), e(SARA, NOW - HOUR + 60_000, { type: 'comment', stageId: 'p:1', text: 'nice' }), photo(OMAR, NOW - HOUR + 120_000)]).filter((r) => r.kind === 'photos');
    expect(between).toHaveLength(2);
  });
});

describe('activityFeed: order, the team rules and "new"', () => {
  it('lists the newest first, and the same entries in any order give the same feed', () => {
    const list = [
      e(SARA, NOW - 5 * HOUR, { type: 'step_status', stageId: 'p:0', stepKey: 'access cavity', status: 'done' }),
      e(SARA, NOW - 2 * HOUR, { type: 'comment', stageId: 'p:0', text: 'one' }),
      e(OMAR, NOW - 4 * HOUR, { type: 'comment', stageId: 'p:1', text: 'two' }),
    ];
    const a = feed(list);
    const b = feed([...list].reverse());
    expect(a).toEqual(b);
    const times = a.map((r) => r.at);
    expect(times).toEqual([...times].sort((x, y) => y - x));
  });

  it('leaves out what the team rules left out (a tick by someone who does not own the stage, a removed member)', () => {
    const rows = feed([
      e(OMAR, NOW - 3 * HOUR, { type: 'step_status', stageId: 'p:0', stepKey: 'access cavity', status: 'done' }), // Omar owns p:1, not p:0
      e({ userId: 'u-stranger', name: 'Dr. Stranger' }, NOW - 2 * HOUR, { type: 'comment', stageId: 'p:0', text: 'hello' }),
    ]);
    expect(texts(rows).join('|')).not.toContain('Stranger');
    expect(texts(rows).join('|')).not.toContain('ticked');
  });

  it('marks only other people\'s rows after the last visit as new, and counts them', () => {
    const list = [
      e(SARA, NOW - 5 * HOUR, { type: 'comment', stageId: 'p:0', text: 'old' }),
      e(SARA, NOW - 2 * HOUR, { type: 'comment', stageId: 'p:0', text: 'fresh' }),
      e(ME, NOW - HOUR, { type: 'comment', stageId: 'p:2', text: 'mine' }),
    ];
    const rows = feed(list, ME, NOW - 3 * HOUR);
    expect(rows.filter((r) => r.isNew).map((r) => plain(r.text))).toEqual([expect.stringContaining('fresh')]);
    expect(countNew(rows)).toBe(1);
    expect(rows.find((r) => r.mine && r.kind === 'comment')!.isNew).toBe(false);
    // nothing is new when there is no last visit to compare with
    expect(countNew(feed(list, ME, null))).toBe(0);
    // everything by others is new for someone who never looked
    expect(countNew(feed(list, ME, 0))).toBeGreaterThanOrEqual(2);
  });

  it('a joined colleague is new too', () => {
    const rows = feed([], ME, NOW - 19 * DAY - HOUR);
    expect(rows.find((r) => r.userId === OMAR.userId)!.isNew).toBe(true);
    expect(rows.find((r) => r.mine)!.isNew).toBe(false);
  });

  it('a damaged name or comment cannot add bold markers of its own', () => {
    const rows = feed([e(SARA, NOW - HOUR, { type: 'comment', stageId: 'p:0', text: 'a b c' })]);
    const c = rows.find((r) => r.kind === 'comment')!;
    expect(c.text.match(//g)).toHaveLength(1);
  });
});

describe('excerpt and groupByDay', () => {
  it('cuts to 120 characters with an ellipsis and folds whitespace', () => {
    expect(excerpt('a   b\n c')).toBe('a b c');
    expect(excerpt('x'.repeat(120))).toHaveLength(120);
    expect(excerpt('x'.repeat(121))).toBe(`${'x'.repeat(120)}…`);
  });

  it('groups rows by calendar day, newest day first', () => {
    const rows = feed([e(SARA, NOW - HOUR, { type: 'comment', stageId: 'p:0', text: 'a' }), e(SARA, NOW - 30 * HOUR, { type: 'comment', stageId: 'p:0', text: 'b' }), e(SARA, NOW - 31 * HOUR, { type: 'comment', stageId: 'p:0', text: 'c' })]);
    const days = groupByDay(rows);
    expect(days.length).toBeGreaterThanOrEqual(3);
    expect(days[0]!.key > days[1]!.key).toBe(true);
    expect(days.flatMap((d) => d.rows)).toEqual(rows);
  });
});

describe('Arabic sentences', () => {
  it('say the same things in Arabic, with their own form for "You"', async () => {
    await i18n.changeLanguage('ar');
    const rows = feed([
      e(SARA, NOW - 3 * HOUR, { type: 'step_status', stageId: 'p:0', stepKey: 'access cavity', status: 'done' }),
      e(ME, NOW - 2 * HOUR, { type: 'step_status', stageId: 'p:2', stepKey: 'master cone fit', status: 'done' }),
      e(OMAR, NOW - HOUR, { type: 'photo_added', stageId: 'p:1', blobId: BLOB, r: 'd', w: 10, h: 10 }),
    ]);
    const all = texts(rows).join('|');
    expect(all).toMatch(/[؀-ۿ]/);
    expect(all).not.toMatch(/team\.page|\{\{/);
    expect(texts(rows)[1]).toMatch(/^أشّرت على/);
    expect(texts(rows)[0]).toMatch(/^Dr\. Omar أضاف صورة إلى/);
  });
});

describe('activityFeed: a comment that @mentions the viewer (round 7)', () => {
  it('says "mentioned you" for a comment that names the viewer, and the usual sentence for the others', () => {
    const rows = feed([
      e(SARA, NOW - 3 * HOUR, { type: 'comment', stageId: 'p:2', text: 'Please look, @Dr. Me, the cone is short.' }),
      e(OMAR, NOW - 2 * HOUR, { type: 'comment', stageId: 'p:2', text: 'Thanks @Dr. Sara for the note.' }),
      e(OMAR, NOW - HOUR, { type: 'comment', stageId: 'p:2', text: 'Nothing to add' }),
    ]);
    const comments = texts(rows).filter((x) => /Dr\. (Sara|Omar)/.test(x) && !x.includes('joined'));
    expect(comments).toEqual(['Dr. Omar commented on Obturation & restore: “Nothing to add”', 'Dr. Omar commented on Obturation & restore: “Thanks @Dr. Sara for the note.”', 'Dr. Sara mentioned you in Obturation & restore: “Please look, @Dr. Me, the cone is short.”']);
  });

  it('never says it of the viewer\'s own comment, and reads in Arabic', async () => {
    const own = feed([e(ME, NOW - HOUR, { type: 'comment', stageId: 'p:2', text: 'Note to self @Dr. Me' })]);
    expect(texts(own).some((x) => x.includes('mentioned you'))).toBe(false);
    await i18n.changeLanguage('ar');
    const ar = feed([e(SARA, NOW - HOUR, { type: 'comment', stageId: 'p:2', text: 'انظر @د. Dr. Me' })]);
    // the Arabic form of the title is a mention too
    expect(texts(ar).some((x) => x.includes('أشار إليك في'))).toBe(true);
    const ar2 = feed([e(SARA, NOW - HOUR, { type: 'comment', stageId: 'p:2', text: 'انظر @Dr. Me من فضلك' })]);
    expect(texts(ar2).some((x) => x.includes('أشار إليك في'))).toBe(true);
  });
});

describe('activityFeed: tooth chart batches', () => {
  const team = members.map((m) => (m.userId === OMAR.userId ? { ...m, charts: true } : m));
  const batch = (at: number, chartId: string, over: Record<string, unknown> = {}): JournalEntry => e(OMAR, at, { type: 'chart_edit', chartId, side: 'findings', ops: [{ fdi: '16', id: 'caries', on: true }], ...over } as EntryDraft);
  const answer = (by: Author, at: number, chartId: string, decision: 'accepted' | 'declined'): JournalEntry => e(by, at, { type: 'proposal_decision', proposalId: chartId, decision });

  it('says a colleague added on the tooth chart, and the lead approved or declined it, without a word of the chart', () => {
    const rows = feed([batch(NOW - 3 * HOUR, 'chartaaaaaa01'), batch(NOW - 2 * HOUR, 'chartaaaaaa02', { side: 'plan', ops: [{ fdi: '16', id: 'crown', on: true }], stageId: 'p:1' }), answer(SARA, NOW - HOUR, 'chartaaaaaa01', 'accepted'), answer(SARA, NOW - HOUR + 1, 'chartaaaaaa02', 'declined')], ME, null, team);
    expect(texts(rows).filter((x) => !x.includes('joined'))).toEqual([
      'Dr. Sara declined a tooth chart change from Dr. Omar',
      'Dr. Sara approved a tooth chart change from Dr. Omar',
      'Dr. Omar added on the tooth chart',
      'Dr. Omar added on the tooth chart',
    ]);
    const kinds = rows.filter((r) => !r.text.includes('joined')).map((r) => r.kind);
    expect(kinds).toEqual(['decision', 'decision', 'suggest', 'suggest']);
    // the plan batch is a way to go to its stage
    expect(rows.find((r) => r.id === rows.find((x) => x.kind === 'suggest' && x.stageId)?.id)?.stageId).toBe('p:1');
  });

  it('what the viewer did starts with "You", and the answer to the viewer\'s own batch says "from you"', () => {
    const own = feed([e(OMAR, NOW - 2 * HOUR, { type: 'chart_edit', chartId: 'chartaaaaaa03', side: 'findings', ops: [{ fdi: '16', id: 'caries', on: true }] }), answer(SARA, NOW - HOUR, 'chartaaaaaa03', 'declined')], OMAR, null, team);
    expect(texts(own).filter((x) => !x.includes('joined'))).toEqual(['Dr. Sara declined a tooth chart change from you', 'You added on the tooth chart']);
  });

  it('leaves out a batch the team rules ignore (no permission), and the answer to it is not claimed either', () => {
    const rows = feed([batch(NOW - 3 * HOUR, 'chartaaaaaa04'), answer(SARA, NOW - HOUR, 'chartaaaaaa04', 'accepted')]);
    // OMAR has no `charts` permission in `members`
    expect(texts(rows).some((x) => x.includes('tooth chart'))).toBe(false);
  });

  it('reads in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const rows = feed([batch(NOW - 3 * HOUR, 'chartaaaaaa05'), answer(SARA, NOW - HOUR, 'chartaaaaaa05', 'accepted')], ME, null, team);
    const t = texts(rows).filter((x) => x.includes('مخطط الأسنان'));
    expect(t).toHaveLength(2);
    expect(t[0]).toContain('وافق');
    expect(t[1]).toContain('أضاف');
    for (const line of t) expect(line).not.toContain('tooth chart');
  });
});
