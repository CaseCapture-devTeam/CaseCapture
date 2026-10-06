import { getSpecialty } from '@/app/stores';
import type { CaseRecord, Tag } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import type { Author, JournalEntry, TeamMember } from './journal';
import type { SharedCaseSeed } from './store';

/**
 * Made-up cases for the team preview. Nothing here is a real patient: no name, no photos. The stages come from real specialties so the journey
 * renders exactly as a real case does. Every time is relative to `now`, so the preview always looks recent.
 */

export const SARA: Author = { userId: 'sample-sara', name: 'Dr. Sara Adel' };
export const OMAR: Author = { userId: 'sample-omar', name: 'Dr. Omar Nabil' };
export const SAMPLE_IDS = ['sample-1', 'sample-2'] as const;
export const SAMPLE_INVITE_ID = 'sample';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const tags = (...texts: string[]): Tag[] => texts.map((text) => ({ text, hl: false }));
/** `smp` + 9 digits: 12 characters, like a real entry id. */
const sid = (n: number): string => `smp${String(n).padStart(9, '0')}`;

function body(id: string, specialtyId: string, now: number, steps: Record<string, Tag[]>, plan: Record<string, string[]>, added: NonNullable<CaseRecord['journey']>['added']): CaseRecord {
  const c = blankCase(getSpecialty(specialtyId));
  return {
    ...c,
    id,
    syncId: `${id}-sync`,
    status: 'active',
    steps,
    plan: c.plan.map((r, i) => ({ ...r, id: `${id}-row${i}`, values: plan[r.label] ?? [] })),
    journey: added ? { v: 1, added } : undefined,
    createdAt: now - 14 * DAY,
    updatedAt: now - DAY,
  };
}

/** The two sample shared cases for one viewer: in the first they are a contributor, in the second the lead. */
export function sampleCases(viewer: Author, now: number): SharedCaseSeed[] {
  const me = (joinedAt: number, over: Partial<TeamMember>): TeamMember => ({ userId: viewer.userId, name: viewer.name, joinedAt, role: 'contributor', ...over });

  /* ---- 1. A root canal led by Dr. Sara; the viewer owns "Obturation & restore", Dr. Omar the periodontal stage ---- */
  const perio1 = 'x:sample-perio';
  const body1 = body(
    'sample-1',
    'endo',
    now,
    {
      '0': tags('Local anesthesia', 'Rubber dam isolation', 'Access cavity', 'Locate canals'),
      '1': tags('Establish glide path', 'Rotary NiTi shaping', 'NaOCl irrigation'),
      '2': tags('Master cone fit', 'Warm vertical / lateral obturation', 'Core build-up'),
    },
    { Diagnosis: ['Irreversible pulpitis'], Technique: ['Rotary NiTi'] },
    [{ id: perio1, specialty: 'perio', title: 'Periodontics', steps: tags('Scaling & root planing', 'Re-probe pockets') }],
  );
  const sara1: JournalEntry[] = [
    { id: sid(1), at: now - 6 * DAY, by: SARA, type: 'step_status', stageId: 'p:0', stepKey: 'local anesthesia', status: 'done' },
    { id: sid(2), at: now - 6 * DAY + HOUR, by: SARA, type: 'step_status', stageId: 'p:0', stepKey: 'rubber dam isolation', status: 'done' },
    { id: sid(3), at: now - 5 * DAY, by: SARA, type: 'step_status', stageId: 'p:0', stepKey: 'access cavity', status: 'done' },
    { id: sid(4), at: now - 5 * DAY + HOUR, by: SARA, type: 'step_status', stageId: 'p:0', stepKey: 'locate canals', status: 'done' },
    { id: sid(5), at: now - 5 * DAY + 2 * HOUR, by: SARA, type: 'comment', stageId: 'p:0', text: 'Four canals found, including the second mesiobuccal. Moving on to shaping.' },
    { id: sid(6), at: now - 2 * DAY, by: SARA, type: 'proposal_decision', proposalId: 'smpprop0001', decision: 'accepted', note: 'Agreed, thank you.' },
    { id: sid(7), at: now - 4 * DAY, by: SARA, type: 'comment', stageId: 'p:2', text: 'This stage is yours: tick the steps as you go, and tell me if anything changes.' },
  ];
  const omar1: JournalEntry[] = [
    { id: sid(11), at: now - 3 * DAY, by: OMAR, type: 'step_status', stageId: perio1, stepKey: 'scaling & root planing', status: 'done' },
    { id: sid(12), at: now - 3 * DAY + HOUR, by: OMAR, type: 'comment', stageId: perio1, text: 'Pockets around the neighbouring tooth were 6 mm. I would re-probe in four weeks.' },
    { id: sid(13), at: now - 3 * DAY - 2 * HOUR, by: OMAR, type: 'proposal', proposalId: 'smpprop0001', target: { kind: 'stage_steps', stageId: 'p:2' }, change: { add: ['Core build-up'] }, reason: 'The crown needs a core for retention.' },
    { id: sid(14), at: now - DAY, by: OMAR, type: 'proposal', proposalId: 'smpprop0002', target: { kind: 'stage_steps', stageId: 'p:2' }, change: { add: ['Cuspal coverage / crown'] }, reason: 'The tooth is heavily broken down; a crown protects it better than a filling.' },
  ];
  const sample1: SharedCaseSeed = {
    id: 'sample-1',
    title: 'Sample case (demo): root canal',
    titleAr: 'حالة تجريبية: علاج جذور',
    lead: SARA,
    body: body1,
    members: [
      { ...SARA, role: 'lead', specialty: 'endo', joinedAt: now - 14 * DAY },
      { ...OMAR, role: 'contributor', specialty: 'perio', joinedAt: now - 13 * DAY, stageIds: [perio1] },
      me(now - 12 * DAY, { specialty: 'prostho', stageIds: ['p:2'] }),
    ],
    journals: { [SARA.userId]: sara1, [OMAR.userId]: omar1, [viewer.userId]: [] },
  };

  /* ---- 2. A gum treatment led by the viewer; Dr. Sara owns the root-canal stage, Dr. Omar can only look ---- */
  const endo2 = 'x:sample-endo';
  const body2 = body(
    'sample-2',
    'perio',
    now,
    {
      '0': tags('Oral hygiene instruction', 'Scaling & root planing', 'Local antimicrobial'),
      '1': tags('Re-probe pockets', 'Assess bleeding on probing', 'Plaque score'),
      '2': tags('Open-flap debridement', 'Osseous surgery'),
    },
    { Diagnosis: ['Generalised periodontitis'], 'Non-surgical therapy': ['Scaling & root planing'] },
    [{ id: endo2, specialty: 'endo', title: 'Endodontics', steps: tags('Access cavity', 'Locate canals', 'Rotary NiTi shaping') }],
  );
  const sara2: JournalEntry[] = [
    { id: sid(21), at: now - 4 * DAY, by: SARA, type: 'step_status', stageId: endo2, stepKey: 'access cavity', status: 'done' },
    { id: sid(22), at: now - 4 * DAY + HOUR, by: SARA, type: 'comment', stageId: endo2, text: 'Started the root canal on the lower molar; the rest follows next week.' },
    { id: sid(23), at: now - 5 * DAY, by: SARA, type: 'proposal', proposalId: 'smpprop0003', target: { kind: 'stage_steps', stageId: 'p:1' }, change: { add: ['Plaque score'] }, reason: 'It shows us whether home care improved before we decide on surgery.' },
    { id: sid(25), at: now - 8 * HOUR, by: SARA, type: 'proposal', proposalId: 'smpprop0005', target: { kind: 'stage_steps', stageId: 'p:2' }, change: { add: ['GTR / bone graft'] }, reason: 'The defect on the lower molar is deep enough to need a graft.' },
    { id: sid(24), at: now - 3 * HOUR, by: SARA, type: 'proposal', proposalId: 'smpprop0004', target: { kind: 'new_stage', specialty: 'prostho', title: 'Prosthodontics' }, change: { add: ['Crown 16'] }, reason: 'After the root canal the tooth needs a crown, so a prosthodontics stage should be planned now.' },
  ];
  const mine2: JournalEntry[] = [
    { id: sid(31), at: now - 6 * DAY, by: viewer, type: 'step_status', stageId: 'p:0', stepKey: 'oral hygiene instruction', status: 'done' },
    { id: sid(32), at: now - 4 * DAY + 2 * HOUR, by: viewer, type: 'proposal_decision', proposalId: 'smpprop0003', decision: 'accepted' },
  ];
  const sample2: SharedCaseSeed = {
    id: 'sample-2',
    title: 'Sample case (demo): gum treatment',
    titleAr: 'حالة تجريبية: علاج اللثة',
    lead: viewer,
    body: body2,
    members: [
      me(now - 10 * DAY, { role: 'lead', specialty: 'perio' }),
      { ...SARA, role: 'contributor', specialty: 'endo', joinedAt: now - 9 * DAY, stageIds: [endo2] },
      { ...OMAR, role: 'viewer', specialty: 'perio', joinedAt: now - 8 * DAY },
    ],
    journals: { [SARA.userId]: sara2, [viewer.userId]: mine2 },
  };
  return [sample1, sample2];
}
