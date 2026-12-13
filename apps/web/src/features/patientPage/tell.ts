import { toothName } from '@/features/specialties/widgets/teeth/numbering';
import { findingPhotosOf, type PageContent } from './content';
import type { PagePromptReason } from './store';

/**
 * The message the dentist sends the patient on WhatsApp, in short organised blocks: a greeting, who made the page (or the good news that just came),
 * a list of what the page holds, the link on a line of its own, and a closing line that says the page is private. It is written in the dentist's own
 * language (the app's: the page has both languages and no longer has one of its own), from the words in `patientPage.caption.*`.
 * Pure: the caller hands over the translator (`t` with `lng`), so a test needs no app. It never promises a result and never prints a tooth number:
 * the tooth is named in plain words ("upper right first molar"). The list only says what the page really holds, and the numbers (progress, next visit)
 * only when the uploaded page shows them (`fresh`).
 */

export type TellT = (key: string, options: Record<string, unknown>) => string;

/** What the page really holds, so the message lists only that. */
export interface CaptionPage {
  found: boolean;
  teeth: boolean;
  steps: boolean;
  photos: boolean;
  /** Steps done of all steps, only when the page shows them; null = no progress line. */
  progress: { done: number; total: number } | null;
  /** The next visit as the page words it ("Tuesday 14 October 2026"), or null. */
  nextVisit: string | null;
  /** The page has the "send us your questions" button. */
  ask: boolean;
}

export interface CaptionInput {
  /** The language of the message: the dentist's app language. */
  lang: 'ar' | 'en';
  /** The patient's link. */
  url: string;
  /** The patient's first name, only when the page shows it (the dentist's "Show the first name" switch); else null. */
  firstName: string | null;
  /** What just finished. Absent (or a plain step) = the plain "here is your page" message. */
  reason?: PagePromptReason;
  /** The stage's title as the patient page words it (only for a finished stage). */
  stageTitle?: string;
  /** The doctor as the page prints it. */
  doctor?: string;
  /** The clinic's name. */
  clinic?: string;
  /** What the page holds. Absent = no list at all. */
  page?: CaptionPage;
}

const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * What a page holds, from its content in the message language. `fresh` = the uploaded page shows this very content: only then are the
 * progress (once a first step is done) and the next visit quoted (an older page may show other numbers).
 */
export function captionPageOf(content: PageContent, opts: { fresh: boolean }): CaptionPage {
  const { total, done } = content.progress;
  return {
    found: content.found.length > 0 || (content.alsoNoted?.length ?? 0) > 0,
    teeth: !!content.teeth && content.teeth.items.length > 0,
    steps: content.stages.some((s) => s.steps.length > 0),
    photos: content.photos.length > 0 || content.stages.some((s) => s.steps.some((x) => (x.photos?.length ?? 0) > 0)) || findingPhotosOf(content).length > 0,
    // Before the first step is done there is nothing to be proud of yet: the plan line says enough.
    progress: opts.fresh && total > 0 && done > 0 ? { done, total } : null,
    nextVisit: opts.fresh ? content.nextVisit : null,
    ask: !!content.whatsapp,
  };
}

/** The news that just came (a tooth, some teeth or a stage finished), or null for the plain message. */
function newsLines(input: CaptionInput, say: (key: string, vars?: Record<string, unknown>) => string): string[] | null {
  const { lang, reason } = input;
  if (!reason) return null;
  if (reason.kind === 'tooth') {
    const count = reason.count ?? 1;
    if (count > 1) return [say('news.teeth', { count }), say('updated')];
    // The English page words a tooth in lower case inside a sentence ("your upper right first molar").
    const tooth = lang === 'en' ? lowerFirst(toothName(reason.fdi, lang)) : toothName(reason.fdi, lang);
    return [say('news.tooth', { tooth }), say('updated')];
  }
  if (reason.kind === 'stage' && input.stageTitle?.trim()) return [say('news.stage', { stage: input.stageTitle.trim() }), say('updated')];
  return null;
}

/** The WhatsApp message for the patient. Blocks are separated by one empty line; a block with nothing to say is left out. */
export function patientCaption(input: CaptionInput, t: TellT): string {
  const { lang, url, firstName, page } = input;
  // A name or a clinic with "&" or an apostrophe must reach the patient as typed, so nothing is escaped.
  const say = (key: string, vars: Record<string, unknown> = {}): string => t(`patientPage.caption.${key}`, { ...vars, lng: lang, interpolation: { escapeValue: false } });
  const doctor = input.doctor?.trim();
  const clinic = input.clinic?.trim();

  const hello = firstName ? say('hello', { first: firstName }) : say('helloPlain');
  const news = newsLines(input, say);
  const intro = doctor ? (clinic ? say('introClinic', { doctor, clinic }) : say('intro', { doctor })) : say('introPlain');

  const bullets: string[] = [];
  if (page?.found) bullets.push(say('found'));
  if (page?.teeth) bullets.push(say('teeth'));
  if (page?.steps) bullets.push(say('steps'));
  if (page?.progress) bullets.push(page.progress.done >= page.progress.total ? say('progressAll') : say('progress', { done: page.progress.done, total: page.progress.total }));
  if (page?.photos) bullets.push(say('photos'));
  if (page?.nextVisit) bullets.push(say('nextVisit', { date: page.nextVisit }));
  if (page?.ask) bullets.push(say('ask'));

  const blocks: string[][] = [[hello], news ?? [intro]];
  if (bullets.length) blocks.push([say('listTitle'), ...bullets.map((b) => `• ${b}`)]);
  blocks.push([say('openTitle'), url]);
  blocks.push([say('private'), say('reply')]);
  return blocks.map((b) => b.join('\n')).join('\n\n');
}
