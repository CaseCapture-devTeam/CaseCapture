import { CHANGE_ITEMS_MAX, STEP_TEXT_MAX, type EntryDraft, type ProposalChange } from '../journal';
import type { LinkPageMap } from './buildPage';

/**
 * WHAT THE FRAME MAY ASK. The page inside the frame runs in a sandbox and can only post messages to the page around it (see features/export/html/editable.ts). A message is the only way the
 * frame can make anything happen, so it is treated as untrusted input: this file accepts exactly four shapes, with exactly their fields, and only when they name something the page really
 * has a button for (`LinkPageMap`, made together with the page). Anything else, a forged message, an extra field, a wrong type, a step or a plan row that is not on the page, is `null`: ignored,
 * nothing changes. (The caller also checks that the message came from the frame's own window.)
 */

export type EditRequest =
  | { action: 'tick'; stage: string; step: string; to: 'done' | 'planned' }
  | { action: 'stepPhoto'; stage: string; step: string }
  | { action: 'plan'; row: string }
  | { action: 'dxPhoto'; line: number };

const FIELDS: Record<EditRequest['action'], readonly string[]> = {
  tick: ['action', 'step', 'stage', 'to', 'type', 'v'],
  stepPhoto: ['action', 'step', 'stage', 'type', 'v'],
  plan: ['action', 'row', 'type', 'v'],
  dxPhoto: ['action', 'line', 'type', 'v'],
};

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const idText = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200;

/** The request a message makes, or null for anything that is not exactly one of the four shapes on a button the page has. */
export function readEditMessage(data: unknown, map: LinkPageMap): EditRequest | null {
  if (!isPlain(data) || data.type !== 'cc-edit' || data.v !== 1) return null;
  const action = data.action;
  if (action !== 'tick' && action !== 'stepPhoto' && action !== 'plan' && action !== 'dxPhoto') return null;
  const keys = Object.keys(data).sort();
  if (keys.join('|') !== [...FIELDS[action]].sort().join('|')) return null;
  switch (action) {
    case 'tick':
      return idText(data.stage) && idText(data.step) && (data.to === 'done' || data.to === 'planned') && map.steps.has(`${data.stage}|${data.step}`) ? { action, stage: data.stage, step: data.step, to: data.to } : null;
    case 'stepPhoto':
      return idText(data.stage) && idText(data.step) && map.steps.has(`${data.stage}|${data.step}`) ? { action, stage: data.stage, step: data.step } : null;
    case 'plan':
      return idText(data.row) && map.planIds.has(data.row) ? { action, row: data.row } : null;
    case 'dxPhoto':
      return typeof data.line === 'number' && Number.isInteger(data.line) && data.line >= 0 && data.line < map.dx.length ? { action, line: data.line } : null;
  }
}

/** Where the frame is scrolled to (`{ type: 'cc-pos', top, left }`), or null for anything else. */
export function readPosMessage(data: unknown): { top: number; left: number } | null {
  if (!isPlain(data) || data.type !== 'cc-pos' || Object.keys(data).sort().join('|') !== 'left|top|type') return null;
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 10_000_000;
  return ok(data.top) && ok(data.left) ? { top: data.top, left: data.left } : null;
}

/* ------------------------------ the journal entries a request becomes ------------------------------ */

/** A tick: done (with the time) or back to planned. */
export const tickDraft = (stage: string, step: string, to: 'done' | 'planned', now: number): EntryDraft => ({ type: 'step_status', stageId: stage, stepKey: step, status: to, ...(to === 'done' ? { doneAt: now } : {}) });

/** A change to a plan line: the values to add and the values to take out. The link's changes go into the case by themselves; the reason is a fixed line. */
export function planDraft(proposalId: string, rowId: string, change: { add: readonly string[]; remove: readonly string[] }, reason: string): EntryDraft {
  const clean = (list: readonly string[]) => [...new Set(list.map((x) => x.trim().slice(0, STEP_TEXT_MAX)).filter(Boolean))].slice(0, CHANGE_ITEMS_MAX);
  const c: ProposalChange = { ...(change.add.length ? { add: clean(change.add) } : {}), ...(change.remove.length ? { remove: clean(change.remove) } : {}) };
  return { type: 'proposal', proposalId, target: { kind: 'plan_row', rowId }, change: c, reason };
}

/** The change that takes a plan change back (what it added is taken out, what it took out is added). */
export const inversePlan = (change: ProposalChange): { add: string[]; remove: string[] } => ({ add: [...(change.remove ?? [])], remove: [...(change.add ?? [])] });
