import { TEAM_LINK_AUTHOR_ID } from '@casecapture/shared';
import i18n from '@/i18n';
import type { CaseJourney, CaseRecord, PhotoRecord } from '@/domain/types';
import { deriveJourney, parseJourney, putMark, writeJourney } from '@/features/cases/journey';
import { pointKeyOfChip } from '@/features/cases/pointPhotos';
import { DEFAULT_OUTPUT } from '@/features/cases/repo';
import { buildContext } from '@/features/export/context';
import { buildInteractiveHtml } from '@/features/export/html';
import type { EditWords } from '@/features/export/html/editable';
import { chipKey } from '@/lib/chipAlias';
import { mergeJournals, teamView, type JournalEntry, type StepStatusEntry } from '../journal';
import { undoneIds } from '../linkMarks';
import type { SharedCase, SharedPhoto } from '../store';
import { LINK_VIEWER } from './store';

/**
 * THE PAGE INSIDE THE FRAME. The shared case page (`buildCaseHtml`, the page a share link shows) made on the device from the team copy of the case, with small edit buttons (the page's
 * `editable` mode). Built here, in the outer page, from what the link store decrypted; the frame that shows it can reach nothing of ours.
 *
 * What the page shows is the case as it stands NOW: the shared copy, then the ticks and pictures the team (the link included) added after the copy was made, judged by the team's own rules
 * (`teamView`) and without the changes the lead took back with Undo. Pictures come from the thumbnails the copy carries at first (instant), and from the real pictures once they are downloaded.
 *
 * It also hands back `map`: exactly which buttons the page has (which steps, which plan lines, which diagnosis lines). The outer page accepts a message from the frame only if it names one of these.
 */

export interface LinkPageMap {
  /** `<stage id>|<stored step key>` of every step that has buttons. */
  steps: ReadonlySet<string>;
  /** The ids of the plan rows that have a button. */
  planIds: ReadonlySet<string>;
  /** The diagnosis lines that take a photo: the words as printed, and the point key a photo on them is linked under. */
  dx: ReadonlyArray<{ text: string; point: string }>;
}

export interface LinkPageInput {
  shared: SharedCase;
  lang: 'en' | 'ar';
  /** The picture of a shared photo as a Blob: the real one if it is on hand, else null (the thumbnail is used). */
  full: (photo: SharedPhoto) => Blob | null;
  restore?: { top: number; left: number } | null;
}

const ROLE_CODE = { before: 'b', during: 'd', after: 'a' } as const;

/** A data URL as a Blob (no network, works wherever `atob` does). */
export function dataUrlToBlob(url: string): Blob {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url);
  if (!m) return new Blob([], { type: 'image/jpeg' });
  const type = m[1] || 'image/jpeg';
  if (!m[2]) return new Blob([decodeURIComponent(m[3]!)], { type });
  const bin = atob(m[3]!);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** The latest time anything happened on the case, or null when no real time is known (0 is never "1 January 1970"). */
export function changedAtOf(shared: Pick<SharedCase, 'body' | 'journals'>): number | null {
  let at = shared.body.updatedAt;
  for (const list of shared.journals) for (const e of list) if (e.at > at) at = e.at;
  return Number.isFinite(at) && at > 0 ? at : null;
}

/** The shared case as it stands now: the ticks the team added on top of the copy, and the links of pictures nobody has folded in yet. */
export function caseNow(shared: SharedCase): CaseRecord {
  const base: CaseRecord = structuredClone(shared.body);
  const all = mergeJournals(shared.journals);
  const view = teamView(base, shared.specialty, shared.members, all, LINK_VIEWER.userId);
  const rejected = new Set(view.rejected.map((r) => r.entry.id));
  const undone = undoneIds(all);

  // 1. ticks: the latest valid entry of each step wins (the same order the journal and the lead's device use)
  const latest = new Map<string, StepStatusEntry>();
  for (const e of all) {
    if (e.type !== 'step_status' || rejected.has(e.id) || (e.by.userId === TEAM_LINK_AUTHOR_ID && undone.has(e.id))) continue;
    const key = `${e.stageId}|${e.stepKey}`;
    const prev = latest.get(key);
    if (!prev || e.at > prev.at || (e.at === prev.at && e.id > prev.id)) latest.set(key, e);
  }
  let j: CaseJourney = parseJourney(base.journey) ?? { v: 1 };
  for (const [key, e] of latest) j = putMark(j, key, e.status === 'planned' ? null : e.status === 'done' ? { s: 'done', at: e.doneAt ?? e.at } : { s: 'skipped' }, e.at);

  // 2. pictures that wait to be folded in: on their step (the shared copy's own pictures are linked already)
  const photos = { ...(j.photos ?? {}) };
  for (const p of shared.photos) {
    if (!p.waiting || !p.stageId || !p.stepKey || !p.role) continue;
    const key = `${p.stageId}|${p.stepKey}`;
    if (!(photos[key] ?? []).some((x) => x.id === p.id)) photos[key] = [...(photos[key] ?? []), { id: p.id, r: ROLE_CODE[p.role] }];
  }
  j = { ...j, photos };
  writeJourney(base, j);
  if (shared.pointPhotos) base.pointPhotos = shared.pointPhotos;
  return base;
}

/** The diagnosis lines of the page that take a photo: the key findings and the problems, as the page prints them, each with the point key of the words the case itself holds. */
function diagnosisLines(printed: CaseRecord, stored: CaseRecord): Array<{ text: string; point: string }> {
  const out: Array<{ text: string; point: string }> = [];
  const add = (shown: string | undefined, kept: string | undefined) => {
    const text = (shown ?? '').trim();
    if (!text || out.some((d) => chipKey(d.text) === chipKey(text))) return;
    out.push({ text, point: pointKeyOfChip((kept ?? text).trim() || text) });
  };
  printed.findings.forEach((f, i) => add(f.text, stored.findings[i]?.text));
  for (const [slot, list] of Object.entries(printed.problem ?? {})) list.forEach((t, i) => add(t.text, stored.problem?.[slot]?.[i]?.text));
  return out;
}

export async function buildLinkPage(input: LinkPageInput): Promise<{ html: string; map: LinkPageMap }> {
  const { shared, lang } = input;
  const stored = caseNow(shared);
  const c: CaseRecord = { ...stored, output: { ...DEFAULT_OUTPUT, formats: ['html'], istyle: 'clinical', lang } };
  const sp = shared.specialty;

  // The pictures: the real one when it has been downloaded, else the small copy the shared case carries.
  let order = 0;
  const photos: PhotoRecord[] = shared.photos.map((p) => {
    const full = input.full(p);
    const blob = full ?? dataUrlToBlob(p.thumb);
    return { id: p.id, caseId: c.id, name: 'photo.jpg', category: p.category, order: order++, cover: !!p.cover, w: p.w, h: p.h, blob, thumb: blob, mime: 'image/jpeg', createdAt: c.createdAt, updatedAt: c.updatedAt };
  });

  const ctx = await buildContext(c, sp, photos, { journey: true, watermark: null, madeWith: null });
  // The treatment journey is always the steps section here (even before the first tick), because that is where the buttons are.
  ctx.journey = { ...ctx.journey, started: true };

  // What a button sends is filed under the STORED words (the page may print translated app-written names).
  const journey = deriveJourney(stored, sp);
  const stepKeys: Record<string, string[]> = {};
  for (const s of journey.stages) stepKeys[s.id] = s.steps.map((x) => x.key);
  const planIds = stored.plan.filter((r) => r.label.trim()).map((r) => r.id);
  const dx = diagnosisLines(ctx.c, stored);
  const t = i18n.getFixedT(lang);
  const words: EditWords = {
    tick: t('team.link.page.words.tick'),
    untick: t('team.link.page.words.untick'),
    photo: t('team.link.page.words.photo'),
    editPlan: t('team.link.page.words.editPlan'),
    dxPhoto: t('team.link.page.words.dxPhoto'),
  };

  const html = await buildInteractiveHtml(ctx, {
    hidePatient: false,
    compact: true,
    highlights: false,
    editable: { stepKeys, planIds, dxLines: dx.map((d) => d.text), words, restore: input.restore ?? null },
  });
  const steps = new Set<string>();
  for (const [stage, keys] of Object.entries(stepKeys)) for (const k of keys) steps.add(`${stage}|${k}`);
  return { html, map: { steps, planIds: new Set(planIds), dx } };
}

export type { JournalEntry };
