import type { TFunction } from 'i18next';
import { localDayKey } from '@/features/support/logic';
import { TEAM_LINK_AUTHOR_ID } from '@casecapture/shared';
import { mergeJournals, teamView, type TeamView } from './journal';
import { undoneIds } from './linkMarks';
import { mentionsViewer } from './mentions';
import { bold, plain } from './page/rich';
import type { SharedCase } from './store';

/**
 * Everything that happened on a shared case, as sentences, newest first: a step ticked, a comment, a suggestion and its answer, photos a colleague added, a
 * colleague joining. Pure (no React, no storage, no clock): it is made from what the page already holds (the merged journals, the team) and nothing is
 * asked of the server. An entry the team rules left out (`view.rejected`: a tick by someone who does not own the stage, a removed member's entry ...) is not
 * shown, so the feed never claims something the journey does not show.
 *
 * The words that should be bold on screen (a step, a stage) are wrapped with `bold` (see `page/rich.tsx`); `plain` takes the markers away.
 */

export type ActivityKind = 'step' | 'comment' | 'suggest' | 'decision' | 'photos' | 'joined';

export interface ActivityRow {
  /** The id of the entry (of the newest one, for pictures that were merged into a row); the member's id for a "joined" row. */
  id: string;
  at: number;
  /** Who did it. */
  userId: string;
  name: string;
  /** The viewer did it. */
  mine: boolean;
  kind: ActivityKind;
  /** The sentence, with the bold markers. */
  text: string;
  /** The stage the row is about when the case still has it: the row is a way to go there. */
  stageId?: string;
  /** By someone else and newer than the viewer's last visit. */
  isNew: boolean;
  /** Pictures merged into this row (photos rows only). */
  count?: number;
  /** A change made through the link for another app: the lead can take it back (`canUndo`) until it is `undone`. */
  link?: { entryId: string; undone: boolean; canUndo: boolean };
}

export interface ActivityOptions {
  /** The viewer's last visit (ms). Rows by other people after it are "new"; null / missing = nothing is new. */
  since?: number | null;
  /** Prints a step the app wrote in the language in use (display only: the entries and the case keep the stored text). Missing: as stored. */
  say?: (text: string) => string;
}

/** Pictures by one person on one stage that follow each other within this many minutes read as one row. */
export const PHOTO_MERGE_MS = 10 * 60_000;
export const EXCERPT_MAX = 120;

/** A comment cut to its first words for the feed (whitespace folded; "…" when it was cut). */
export function excerpt(text: string, max: number = EXCERPT_MAX): string {
  const flat = plain(text).replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max).trimEnd()}…` : flat;
}

interface Draft {
  at: number;
  id: string;
  userId: string;
  name: string;
  kind: ActivityKind;
  stageId?: string;
  count?: number;
  link?: ActivityRow['link'];
  build: (n: number) => string;
}

/** What the feed reads of a shared case. `activityJournals` (with `specialty` and `members`) is every row the server holds; without it the feed reads `journals`. */
export type ActivitySource = Pick<SharedCase, 'journals' | 'body'> & Partial<Pick<SharedCase, 'activityJournals' | 'specialty' | 'members'>>;

export function activityFeed(view: TeamView, c: ActivitySource, viewerId: string, t: TFunction, opts: ActivityOptions = {}): ActivityRow[] {
  const since = opts.since ?? null;
  const sayStep = opts.say ?? ((text: string) => text);
  // `journals` leaves out the ticks and pictures a checkpoint of the body already holds (so they are not applied twice); the feed tells them all.
  const all = c.activityJournals ? mergeJournals([...c.activityJournals, ...c.journals]) : mergeJournals(c.journals);
  const rejected = new Set(view.rejected.map((r) => r.entry.id));
  // The extra rows were not judged by the view: judge them by the same team rules.
  if (c.activityJournals && c.specialty && c.members) for (const r of teamView(c.body, c.specialty, c.members, all, viewerId).rejected) rejected.add(r.entry.id);
  const stages = new Map(view.journey.stages.map((s) => [s.id, s]));
  const proposals = new Map(view.proposals.map((p) => [p.proposalId, p]));
  const stepName = (stageId: string, key: string): string => stages.get(stageId)?.steps.find((s) => s.key === key)?.text ?? key;
  const stepLabel = (stageId: string, key: string): string => sayStep(stepName(stageId, key));
  const stageName = (stageId: string): string => stages.get(stageId)?.title ?? t('team.proposal.thisStage');
  const planName = (rowId: string): string => c.body.plan.find((r) => r.id === rowId)?.label || t('team.proposal.thisRow');
  const known = (stageId: string): string | undefined => (stages.has(stageId) ? stageId : undefined);
  const who = (userId: string, name: string): string => (userId === viewerId ? '' : plain(name));
  const viewerMember = view.members.find((m) => m.userId === viewerId);
  // Changes made through the link for another app, and which of them the lead took back.
  const undone = undoneIds(all);
  const isLead = view.viewerRole === 'lead';
  const linkProposalIds = new Set(view.proposals.filter((p) => p.by.userId === TEAM_LINK_AUTHOR_ID).map((p) => p.proposalId));

  const drafts: Draft[] = [];
  let lastPhoto: Draft | null = null;

  const push = (d: Draft) => {
    drafts.push(d);
    lastPhoto = null;
  };

  for (const e of all) {
    if (rejected.has(e.id)) continue;
    const mine = e.by.userId === viewerId;
    const base = { at: e.at, id: e.id, userId: e.by.userId, name: e.by.name };
    const ctx = mine ? { context: 'you' } : {};
    const name = who(e.by.userId, e.by.name);
    const say = (key: string, vars: Record<string, unknown> = {}): string => t(`team.page.activity.${key}`, { who: name, ...vars, ...ctx }) as string;
    if (e.by.userId === TEAM_LINK_AUTHOR_ID) {
      // Through the link for another app: "Clinic system link: ticked Root canal: 16", with an Undo for the lead on the changes that can be taken back.
      const gone = undone.has(e.id);
      const line = (key: string, vars: Record<string, unknown> = {}): string => `${t(`team.link.activity.${key}`, vars) as string}${gone ? ` ${t('team.link.activity.undone') as string}` : ''}`;
      const link = (canUndo: boolean) => ({ entryId: e.id, undone: gone, canUndo: isLead && canUndo && !gone });
      switch (e.type) {
        case 'step_status':
          push({ ...base, kind: 'step', stageId: known(e.stageId), link: link(true), build: () => line(e.status === 'done' ? 'tick' : e.status === 'skipped' ? 'skip' : 'reset', { step: bold(stepLabel(e.stageId, e.stepKey)) }) });
          break;
        case 'comment':
          push({ ...base, kind: 'comment', stageId: known(e.stageId), link: link(false), build: () => line('comment', { where: bold(stageName(e.stageId)), text: excerpt(e.text) }) });
          break;
        case 'proposal': {
          const target = e.target;
          if (target.kind === 'new_stage') push({ ...base, kind: 'suggest', link: link(false), build: () => line('stage', { where: bold(plain(target.title)) }) });
          else {
            const where = target.kind === 'stage_steps' ? stageName(target.stageId) : planName(target.rowId);
            push({ ...base, kind: 'suggest', stageId: target.kind === 'stage_steps' ? known(target.stageId) : undefined, link: link(true), build: () => line('plan', { where: bold(where) }) });
          }
          break;
        }
        case 'photo_added':
          // (A picture on a line of the diagnosis belongs to no stage.)
          push({ ...base, kind: 'photos', stageId: e.pointKey ? undefined : known(e.stageId), count: 1, link: link(true), build: (n) => (e.pointKey ? line('photosDx', { count: n }) : line('photos', { count: n, where: bold(stageName(e.stageId)) })) });
          break;
        default:
          break;
      }
      continue;
    }
    switch (e.type) {
      case 'step_status': {
        const key = e.status === 'done' ? 'tick' : e.status === 'skipped' ? 'skip' : 'reset';
        push({ ...base, kind: 'step', stageId: known(e.stageId), build: () => say(key, { step: bold(stepLabel(e.stageId, e.stepKey)) }) });
        break;
      }
      case 'comment':
        // Round 7: a comment that @mentions the viewer reads "... mentioned you in ..." (the viewer's own comment never does).
        if (!mine && viewerMember && mentionsViewer(e.text, viewerMember)) {
          push({ ...base, kind: 'comment', stageId: known(e.stageId), build: () => t('team.net.mention.activity', { who: name, where: bold(stageName(e.stageId)), text: excerpt(e.text) }) as string });
          break;
        }
        push({ ...base, kind: 'comment', stageId: known(e.stageId), build: () => say('comment', { where: bold(stageName(e.stageId)), text: excerpt(e.text) }) });
        break;
      case 'proposal': {
        const target = e.target;
        if (target.kind === 'new_stage') push({ ...base, kind: 'suggest', build: () => say('suggestStage', { where: bold(plain(target.title)) }) });
        else {
          const where = target.kind === 'stage_steps' ? stageName(target.stageId) : planName(target.rowId);
          // Steps only to add (nothing taken away): say how many.
          const adds = target.kind === 'stage_steps' && !e.change.remove?.length ? (e.change.add?.length ?? 0) : 0;
          push({
            ...base,
            kind: 'suggest',
            stageId: target.kind === 'stage_steps' ? known(target.stageId) : undefined,
            build: () => (adds > 0 ? say('suggestAdd', { count: adds, where: bold(where) }) : say('suggest', { where: bold(where) })),
          });
        }
        break;
      }
      case 'chart_edit':
        // A colleague's tooth-chart batch (waiting for the lead, or answered later): one sentence, no words of the chart.
        push({ ...base, kind: 'suggest', stageId: e.stageId ? known(e.stageId) : undefined, build: () => say('chart') });
        break;
      case 'proposal_decision': {
        const batch = proposals.has(e.proposalId) ? undefined : view.chartBatches.find((b) => b.chartId === e.proposalId);
        if (batch) {
          // The lead's answer to a tooth-chart batch: the same decision entry, its `proposalId` is the batch's id.
          const by = batch.by.userId === viewerId ? t('team.page.activity.byYou') : t('team.page.activity.by', { name: plain(batch.by.name) });
          // A refusal carries the lead's reason when he wrote one.
          const why = e.decision === 'declined' && e.note ? `: ${excerpt(e.note)}` : '';
          push({ ...base, kind: 'decision', stageId: batch.stageId ? known(batch.stageId) : undefined, build: () => say(e.decision === 'accepted' ? 'chartApprove' : 'chartRefuse', { by }) + why });
          break;
        }
        const p = proposals.get(e.proposalId);
        // The lead's automatic "accepted" for a plan edit of the link says nothing the link's own line does not (and the marker of an undone change is not a decision).
        if (linkProposalIds.has(e.proposalId) || e.proposalId.startsWith('u-')) break;
        const target = p?.target;
        const where = !target ? t('team.proposal.thisStage') : target.kind === 'stage_steps' ? stageName(target.stageId) : target.kind === 'plan_row' ? planName(target.rowId) : plain(target.title);
        const by = !p ? '' : p.by.userId === viewerId ? t('team.page.activity.byYou') : t('team.page.activity.by', { name: plain(p.by.name) });
        push({
          ...base,
          kind: 'decision',
          stageId: target?.kind === 'stage_steps' ? known(target.stageId) : undefined,
          build: () => say(e.decision === 'accepted' ? 'accept' : 'decline', { by, where: bold(where) }),
        });
        break;
      }
      case 'photo_added': {
        const prev = lastPhoto as Draft | null;
        if (prev && prev.userId === e.by.userId && prev.stageId === known(e.stageId) && e.at - prev.at <= PHOTO_MERGE_MS) {
          // The same person kept adding pictures to the same stage: one row, newest time, a bigger count.
          prev.count = (prev.count ?? 1) + 1;
          prev.at = e.at;
          prev.id = e.id;
          break;
        }
        const d: Draft = { ...base, kind: 'photos', stageId: known(e.stageId), count: 1, build: (n) => say('photos', { count: n, where: bold(stageName(e.stageId)) }) };
        drafts.push(d);
        lastPhoto = d;
        break;
      }
      default:
        // joins and removals are read from the team list below
        break;
    }
  }

  for (const m of view.members) {
    if (m.role === 'lead') continue;
    const mine = m.userId === viewerId;
    const name = who(m.userId, m.name);
    drafts.push({
      at: m.joinedAt,
      id: `joined-${m.userId}`,
      userId: m.userId,
      name: m.name,
      kind: 'joined',
      build: () => t('team.page.activity.joined', { who: name, ...(mine ? { context: 'you' } : {}) }) as string,
    });
  }

  return drafts
    .sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
    .map((d) => {
      const mine = d.userId === viewerId;
      return {
        id: d.id,
        at: d.at,
        userId: d.userId,
        name: d.name,
        mine,
        kind: d.kind,
        text: d.build(d.count ?? 1),
        ...(d.stageId ? { stageId: d.stageId } : {}),
        isNew: !mine && since !== null && d.at > since,
        ...(d.count && d.count > 0 ? { count: d.count } : {}),
        ...(d.link ? { link: d.link } : {}),
      };
    });
}

/** How many rows are new. */
export const countNew = (rows: readonly ActivityRow[]): number => rows.reduce((n, r) => n + (r.isNew ? 1 : 0), 0);

export interface ActivityDay {
  /** Local calendar day, `YYYY-MM-DD` (what `dayLabelOf` reads). */
  key: string;
  rows: ActivityRow[];
}

/** Rows (newest first) in groups by local calendar day, newest day first. */
export function groupByDay(rows: readonly ActivityRow[]): ActivityDay[] {
  const out: ActivityDay[] = [];
  for (const r of rows) {
    const key = localDayKey(new Date(r.at).toISOString());
    const last = out[out.length - 1];
    if (last && last.key === key) last.rows.push(r);
    else out.push({ key, rows: [r] });
  }
  return out;
}
