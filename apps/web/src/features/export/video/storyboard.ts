import { DEFAULT_ASPECT, aspectOf } from './fit';
import { FPS, hasContent, snapToFrame } from './timeline';
import { DEFAULT_STYLE, VIDEO_STYLES, type VideoStyleId } from './style';
import { templateFor, type ChapterWords, type EndPart, type Part } from './templates';
import type { ChapterId, Scene, StoryInput, StoryItem, StoryPhoto, StoryText, Storyboard, VideoFormat, VideoLength } from './types';
import { VIDEO_WORDS, castLead } from './words';
import { videoMissing } from './readiness';

/**
 * THE STORYBOARD: a pure function of the allow-listed `StoryInput`. It decides which scenes the film has (the whole case story, told the way the specialty tells it:
 * `templates.ts`), how long each one lasts, and exactly which words and which pictures every scene shows. Every line, every row and every picture has an id and an `on` flag,
 * and `applyEdits` changes a storyboard without touching the case: the studio lists what the film will say, and the dentist switches things off, rewrites a line, puts the
 * pictures in another order, chooses the cover and the before / after pair. It touches no browser, so everything about the film's shape is testable on its own.
 */

export { videoMissing };

/** The room between scenes is in the look (`style.ts`); a film is never shorter than this. */
export const MIN_SECONDS = 15;
/** The dentist's own hello is at most this long. */
export const MAX_HELLO_SECONDS = 10;
/** A "short" film aims at this many seconds and may run to the maximum. */
export const SHORT_TARGET = 30;
export const SHORT_MAX = 36;
/** A "full" film runs up to this long. */
export const FULL_MAX = 90;
/**
 * The "whole story" film (tooth by tooth, every picture) runs up to this long: three minutes. Chosen so that a case with five or six treated teeth and about twenty pictures is told
 * in full at a calm pace, and so that the file stays under the size WhatsApp takes at a sharp bit rate (see `record.ts`).
 */
export const STORY_MAX = 180;
/** How far the scenes may be squeezed before a scene is dropped instead. */
export const MIN_SQUEEZE = 0.72;
/** The most findings, and the most plan stages, a full film tells (the rest would only repeat). */
export const MAX_LIST = 8;

export const DEFAULT_ACCENT = VIDEO_STYLES.clean.accent;
export const DEFAULT_DEEP = VIDEO_STYLES.clean.deep;

export const SIZES: Record<VideoFormat, { width: number; height: number }> = {
  story: { width: 1080, height: 1920 },
  square: { width: 1080, height: 1080 },
  wide: { width: 1920, height: 1080 },
};

export type Orient = 'tall' | 'square' | 'wide';
export const orientOf = (width: number, height: number): Orient => (height > width * 1.2 ? 'tall' : width > height * 1.2 ? 'wide' : 'square');

/** How many rows of each kind one scene holds. */
export const ROWS: Record<Orient, { findings: number; plan: number; steps: number; photos: number }> = {
  tall: { findings: 4, plan: 4, steps: 3, photos: 4 },
  square: { findings: 3, plan: 3, steps: 2, photos: 3 },
  wide: { findings: 3, plan: 3, steps: 2, photos: 3 },
};

export interface StoryboardOptions {
  /** The dentist's own hello is the first scene: its length (at most 10 seconds) and the width over height of the clip. */
  hello?: { seconds: number; aspect: number } | null;
  /** The animated dentist and patient open and close the film. */
  characters?: boolean;
  format?: VideoFormat;
  length?: VideoLength;
  style?: VideoStyleId;
  /** Draw "Made with CaseCapture" on the closing card (when the plan has the line). The charge for removing it belongs to the studio; the engine only draws or omits it. */
  brandLine?: boolean;
}

/** Cut a text to `max` characters at a word end ("..." marks the cut). Pure. */
export function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const at = cut.lastIndexOf(' ');
  return `${(at > max * 0.55 ? cut.slice(0, at) : cut).replace(/[\s,;:.-]+$/u, '')}…`;
}

const wordCount = (s: string): number => (s.trim() ? s.trim().split(/\s+/).length : 0);
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const onItems = (items: readonly StoryItem[]): StoryItem[] => items.filter((i) => i.on && i.text.trim());
const onPhotos = (photos: readonly StoryPhoto[]): StoryPhoto[] => photos.filter((p) => p.on);

/** How long a scene lasts at the standard pace, from what it has to say and show. */
export function sceneSeconds(s: Scene): number {
  switch (s.kind) {
    case 'hello':
      return s.seconds;
    case 'cast':
      return s.role === 'intro' ? clamp(3 + (wordCount(s.patient.text) + wordCount(s.dentist.text)) * 0.16, 4.4, 6.5) : 3.8;
    case 'intro':
      return 2.6 + (s.cover?.on ? 0.6 : 0);
    case 'problem':
      return clamp(2.4 + wordCount(s.body.on ? s.body.text : '') * 0.17, 3.8, 6.5) + (onPhotos(s.photos).length > 1 ? 0.4 : 0);
    case 'findings': {
      const rows = onItems(s.items);
      return Math.max(2.6, 1.4 + rows.reduce((a, r) => a + 0.6 + wordCount(r.text) * 0.12 + (onPhotos(r.photos).length ? 0.5 : 0), 0));
    }
    case 'gallery':
      return Math.max(2.6, 2 + 0.9 * onPhotos(s.photos).length + (s.note?.on ? wordCount(s.note.text) * 0.12 : 0));
    case 'plan': {
      const rows = onItems(s.items);
      return Math.max(2.6, 1.4 + rows.reduce((a, r) => a + 0.55 + wordCount(r.text) * 0.1 + wordCount(r.sub) * 0.07, 0));
    }
    case 'steps': {
      const rows = onItems(s.items);
      return Math.max(2.8, 1.4 + rows.reduce((a, r) => a + 0.75 + wordCount(r.text) * 0.1 + (onPhotos(r.photos).length ? 0.5 : 0), 0));
    }
    case 'tooth':
      // the chart comes in and zooms (about two seconds), then the problem, what is done and why are read
      return clamp(4.6 + (s.problem.on ? wordCount(s.problem.text) * 0.08 : 0) + (s.treatment.on ? wordCount(s.treatment.text) * 0.08 : 0) + (s.why.on ? wordCount(s.why.text) * 0.2 : 0), 5, 10);
    case 'toothPhotos':
      return Math.max(2.8, 2.2 + 0.9 * onPhotos(s.photos).length);
    case 'after':
      return 2.8 + (onPhotos(s.photos).length > 1 ? 0.4 : 0);
    case 'wipe':
      return 3.8;
    case 'card':
      return 3;
  }
}

/** How much a scene matters when the film has to be squeezed: the lowest goes first (and, among equals, the latest). */
function priority(s: Scene): number {
  switch (s.kind) {
    case 'hello':
    case 'intro':
    case 'card':
      return 100;
    case 'cast':
      // the dentist switched the characters on: they are kept before any other part is let go
      return 92;
    case 'wipe':
      return 95;
    case 'after':
      return 90;
    case 'problem':
      return 85;
    case 'steps':
      return s.id.endsWith('-1') ? 80 : 36;
    case 'findings':
    case 'plan':
      return s.id.endsWith('-1') ? 75 : 40;
    case 'gallery':
      return /(^|-)more(-\d+)?$/.test(s.id) ? 30 : 60;
    case 'tooth':
      return 80;
    case 'toothPhotos':
      // the first page of a chapter is kept longer than its later pages
      return s.id.endsWith('-p1') ? 72 : 55;
  }
}

/**
 * Lay the scenes that are on out in time: their natural seconds times the pace, squeezed (never below `MIN_SQUEEZE`) to fit `max`, with scenes dropped from the lowest
 * priority up when even that is not enough. Every start and end sits on a frame. Returns scenes with their times and the film's length. A scene that is switched on
 * but has nothing left to show is skipped.
 */
export function schedule(scenes: readonly Scene[], o: { pace: number; max: number; drop?: boolean }): { scenes: Scene[]; duration: number } {
  const out = scenes.map((s) => ({ ...s, start: 0, end: 0 })) as Scene[];
  const playing = (s: Scene) => hasContent(s);
  // the dentist's own hello keeps the length of the clip: it is not scaled by the pace, not squeezed and never dropped, and the film's maximum is for the rest
  const fixed = (s: Scene) => s.kind === 'hello';
  const natural = (s: Scene) => (fixed(s) ? sceneSeconds(s) : sceneSeconds(s) * o.pace);
  const total = () => out.filter((s) => playing(s) && !fixed(s)).reduce((a, s) => a + natural(s), 0);
  const squeeze = () => {
    const t = total();
    return t > o.max ? Math.max(MIN_SQUEEZE, o.max / t) : 1;
  };
  let factor = squeeze();
  // squeezed scenes are rounded DOWN to a frame, so the sum can never come out over the maximum
  const lengthOf = (s: Scene) => Math.max(1 / FPS, fixed(s) ? snapToFrame(natural(s)) : factor < 1 ? Math.floor(natural(s) * factor * FPS + 1e-9) / FPS : snapToFrame(natural(s)));
  // then drop, never the opening, the card, the wipe and the result
  if (o.drop) {
    while (out.filter((s) => playing(s) && !fixed(s)).reduce((a, s) => a + lengthOf(s), 0) > o.max + 1e-6) {
      const candidates = out.map((s, i) => ({ s, i })).filter((x) => playing(x.s) && priority(x.s) < 90);
      if (!candidates.length) break;
      let worst = candidates.reduce((w, c) => (priority(c.s) < priority(w.s) || (priority(c.s) === priority(w.s) && c.i > w.i) ? c : w));
      if (worst.s.kind === 'toothPhotos') {
        // pages of a tooth's pictures go from the longest chapter first (its latest page), so no chapter is emptied while a longer one still has pages
        const pagesOf = (unit: string) => out.filter((x) => x.kind === 'toothPhotos' && x.unit === unit && playing(x)).length;
        const level = priority(worst.s);
        const same = candidates.filter((c) => c.s.kind === 'toothPhotos' && priority(c.s) === level);
        worst = same.reduce((w, c) => {
          const a = pagesOf((c.s as Extract<Scene, { kind: 'toothPhotos' }>).unit);
          const b = pagesOf((w.s as Extract<Scene, { kind: 'toothPhotos' }>).unit);
          return a > b || (a === b && c.i > w.i) ? c : w;
        });
      }
      worst.s.on = false;
      factor = squeeze();
    }
  }
  let t = 0;
  for (const s of out) {
    if (!playing(s)) {
      s.start = t;
      s.end = t;
      continue;
    }
    s.start = snapToFrame(t);
    t = s.start + lengthOf(s);
    s.end = snapToFrame(t);
    t = s.end;
  }
  // a film is never shorter than the minimum: the closing card is held
  const last = [...out].reverse().find(playing);
  let duration = t;
  if (last && duration < MIN_SECONDS) {
    last.end = snapToFrame(last.end + (MIN_SECONDS - duration));
    duration = last.end;
  }
  return { scenes: out, duration: snapToFrame(duration) };
}

// ----------------------------------------------------------------------------------------------------------------- building

interface Ctx {
  input: StoryInput;
  W: ReturnType<typeof wordsFor>;
  C: ChapterWords;
  orient: Orient;
  short: boolean;
  /** The "whole story" film: tooth by tooth, every picture. */
  story: boolean;
}

const wordsFor = (lang: 'en' | 'ar') => VIDEO_WORDS[lang];

function text(id: string, value: string, typed = false): StoryText {
  return { id, text: value, on: !!value.trim(), typed };
}

function photo(c: Ctx, id: string, photoId: string, caption = ''): StoryPhoto {
  const p = c.input.pics[photoId];
  return { id, photoId, aspect: p ? aspectOf(p.w, p.h) : DEFAULT_ASPECT, on: true, caption };
}

function photosOf(c: Ctx, scene: string, ids: readonly string[], caption = (_: string) => ''): StoryPhoto[] {
  return ids.map((pid, i) => photo(c, `${scene}.photo.${i + 1}`, pid, caption(pid)));
}

function item(c: Ctx, id: string, o: { text: string; sub?: string; date?: string; typed?: boolean; photoIds?: readonly string[] }): StoryItem {
  return { id, on: !!o.text.trim(), text: o.text, sub: o.sub ?? '', date: o.date ?? '', typed: o.typed ?? false, photos: photosOf(c, id, o.photoIds ?? []) };
}

const pages = <T>(xs: readonly T[], per: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += per) out.push(xs.slice(i, i + per));
  return out;
};

type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type SceneIn = DistOmit<Scene, 'start' | 'end' | 'on'>;

/** `buildStoryboard` for a case that has what the film needs. Throws `Error('video_missing_<what>')` for a case without before or after photos (ask `videoMissing` first). */
export function buildStoryboard(input: StoryInput, options: VideoFormat | StoryboardOptions = 'story'): Storyboard {
  const o: StoryboardOptions = typeof options === 'string' ? { format: options } : options;
  const format = o.format ?? 'story';
  const length = o.length ?? 'short';
  const style = o.style ?? DEFAULT_STYLE;
  const missing = videoMissing(input.before.length > 0, input.after.length > 0);
  if (missing) throw new Error(`video_missing_${missing}`);
  const tpl = templateFor(input.specialtyId);
  const { width, height } = SIZES[format];
  const orient = orientOf(width, height);
  const c: Ctx = { input, W: wordsFor(input.lang), C: tpl.words[input.lang], orient, short: length === 'short', story: length === 'story' };
  const rows = ROWS[orient];
  const { W, C } = c;
  const short = c.short;
  const story = c.story;

  const problem = clip(input.problem, 150);
  const pill = [input.caseType.trim() ? clip(input.caseType, 40) : '', W.tagline].filter(Boolean).join('  ·  ');
  const clinicName = clip(input.clinic.name || input.clinic.doctor, 44);
  const doctor = input.clinic.name ? clip(input.clinic.doctor, 44) : '';
  const list: SceneIn[] = [];
  const push = (s: SceneIn) => void list.push(s);

  const who = clip(input.clinic.doctor || input.clinic.name, 44);
  if (o.hello && o.hello.seconds > 0) {
    const seconds = snapToFrame(Math.min(MAX_HELLO_SECONDS, o.hello.seconds));
    push({ id: 'hello', chapter: 'open', kind: 'hello', title: text('hello.title', who ? `${W.helloFrom} ${who}` : W.helloPlain), seconds, aspect: o.hello.aspect > 0 ? o.hello.aspect : 9 / 16 });
  }
  push({ id: 'intro', chapter: 'open', kind: 'intro', clinicName, doctor, pill, cover: null });
  if (o.characters) {
    const lead = castLead(input.lang, who);
    push({
      id: 'cast-intro',
      chapter: 'open',
      kind: 'cast',
      role: 'intro',
      lead: text('cast-intro.lead', [lead, clip(input.problem, 90)].filter(Boolean).join(': ')),
      patient: text('cast-intro.patient', W.castAsk),
      dentist: text('cast-intro.dentist', W.castLook),
    });
  }

  const before = input.before;
  const after = input.after;
  const gallery = (id: string, chapter: ChapterId, title: string, ids: readonly string[], badge = '', note = ''): SceneIn => ({
    id,
    chapter,
    kind: 'gallery',
    title: text(`${id}.title`, title),
    photos: photosOf(c, id, ids),
    badge,
    note: note ? text(`${id}.note`, note) : null,
  });

  /** Pictures that do not fit one page: as many galleries as they need (the first keeps `id`, the next ones are `id-2`, `id-3`…). */
  const galleryPages = (id: string, chapter: ChapterId, title: string, ids: readonly string[], badge = ''): void => {
    pages(ids, rows.photos).forEach((pg, i) => push(gallery(i === 0 ? id : `${id}-${i + 1}`, chapter, title, pg, badge)));
  };

  const part = (p: Part): void => {
    switch (p) {
      case 'problem':
        push({ id: 'problem', chapter: 'problem', kind: 'problem', title: text('problem.title', C.problem), body: text('problem.body', problem), photos: photosOf(c, 'problem', before.slice(0, 2)), badge: W.before });
        if (story) galleryPages('problem-more', 'problem', W.before, before.slice(2), W.before);
        else if (!short && before.length > 2) push(gallery('problem-more', 'problem', W.before, before.slice(2, 2 + rows.photos), W.before));
        break;
      case 'records': {
        if (story) {
          galleryPages('records', 'records', C.records, input.records);
          break;
        }
        const ids = input.records.slice(0, short ? 0 : rows.photos);
        if (ids.length) push(gallery('records', 'records', C.records, ids));
        break;
      }
      case 'xrayBefore': {
        if (story) {
          galleryPages('xray-before', 'records', C.xrayBefore, input.xrays.before, W.before);
          break;
        }
        const ids = input.xrays.before.slice(0, short ? 0 : rows.photos);
        if (ids.length) push(gallery('xray-before', 'records', C.xrayBefore, ids, W.before));
        break;
      }
      case 'findings': {
        const all = input.findings.filter((f) => f.text.trim());
        // a short film tells one finding, the first that has a picture
        const picked = short ? [all.find((f) => f.photoIds.length) ?? all[0]].filter((f): f is NonNullable<typeof f> => !!f) : all.slice(0, MAX_LIST);
        pages(picked, rows.findings).forEach((pg, pi) => {
          const id = `findings-${pi + 1}`;
          push({
            id,
            chapter: 'findings',
            kind: 'findings',
            title: text(`${id}.title`, C.findings),
            items: pg.map((f, i) => item(c, `${id}.item.${i + 1}`, { text: clip(f.text, 90), typed: f.typed, photoIds: f.photoIds })),
          });
        });
        break;
      }
      case 'plan': {
        const all = input.plan.filter((p2) => p2.title.trim());
        const picked = short ? all.slice(0, rows.plan) : all.slice(0, MAX_LIST);
        pages(picked, rows.plan).forEach((pg, pi) => {
          const id = `plan-${pi + 1}`;
          push({
            id,
            chapter: 'plan',
            kind: 'plan',
            title: text(`${id}.title`, C.plan),
            items: pg.map((p2, i) => item(c, `${id}.item.${i + 1}`, { text: clip(p2.title, 48), sub: short ? '' : clip(p2.sub, 64), typed: p2.typed })),
          });
        });
        break;
      }
    }
  };

  const treatment = (): void => {
    const nonEmpty = input.chapters.filter((ch) => ch.steps.length);
    if (short) {
      // the best moments of the treatment: the first step, one from the middle and the last, in one scene
      const all = nonEmpty.flatMap((ch) => ch.steps);
      const spread = all.length <= 3 ? all : [all[0]!, all[Math.floor((all.length - 1) / 2)]!, all[all.length - 1]!];
      if (spread.length) {
        push({
          id: 'treatment-1-1',
          chapter: 'treatment',
          kind: 'steps',
          title: text('treatment-1-1.title', C.treatment),
          done: W.done,
          part: '',
          items: spread.slice(0, rows.steps).map((s, i) => item(c, `treatment-1-1.item.${i + 1}`, { text: clip(s.name, 64), date: s.date, typed: s.typed, photoIds: s.photoIds.slice(0, 1) })),
        });
      }
      return;
    }
    nonEmpty.forEach((ch0, ci) => {
      // the "whole story" tells the steps that are about a tooth in that tooth's chapter; the others are told here
      const ch = story ? { ...ch0, steps: ch0.steps.filter((st) => !st.unit) } : ch0;
      if (!ch.steps.length) return;
      const pgs = pages(ch.steps, rows.steps);
      pgs.forEach((pg, pi) => {
        const id = `treatment-${ci + 1}-${pi + 1}`;
        push({
          id,
          chapter: 'treatment',
          kind: 'steps',
          title: text(`${id}.title`, ch.title || C.treatment, ch.typed),
          done: W.done,
          part: pgs.length > 1 ? `${pi + 1}/${pgs.length}` : '',
          items: pg.map((s, i) => item(c, `${id}.item.${i + 1}`, { text: clip(s.name, 64), date: s.date, typed: s.typed, photoIds: s.photoIds.slice(0, 2) })),
        });
      });
      // the pictures a row has no room for (a row shows two) are not lost in the "whole story": they follow in a gallery
      if (story) galleryPages(`treatment-${ci + 1}-more`, 'treatment', ch.title || C.treatment, ch.steps.flatMap((st) => st.photoIds.slice(2)));
    });
    if (story) teethChapters();
  };

  /** The chapters of the "whole story": for every treated tooth (or group of teeth) the chart zooms to it, then all its pictures. */
  const teethChapters = (): void => {
    const roleLabel = { before: W.before, during: W.during, after: W.after };
    input.teeth.forEach((t, ti) => {
      const id = `tooth-${ti + 1}`;
      const problem = t.problems.length ? t.problems.map((p2) => p2.text).join('. ') : '';
      // the label on the chart names the first problem and how many more there are; the whole list is in the problem line under the chart
      const tag = t.problems.length ? `${t.problems[0]!.tag}${t.problems.length > 1 ? ` +${t.problems.length - 1}` : ''}` : t.watched ? W.watched : t.treatment;
      const color = t.problems[0]?.color ?? DEFAULT_ACCENT;
      const why = t.reasons.length ? `${W.why}: ${t.reasons.join(' · ')}` : '';
      push({
        id,
        chapter: 'tooth',
        kind: 'tooth',
        unit: t.id,
        fdis: t.fdis,
        title: text(`${id}.title`, clip(t.label, 48)),
        tag: text(`${id}.tag`, clip(tag, 48)),
        problem: text(`${id}.problem`, clip(problem, 120)),
        treatment: text(`${id}.treatment`, t.watched ? '' : clip(t.treatment, 80)),
        why: text(`${id}.why`, clip(why, 140)),
        color,
        watched: t.watched,
      });
      const pgs = pages(t.photos, rows.photos);
      pgs.forEach((pg, pi) => {
        const pid = `${id}-p${pi + 1}`;
        push({
          id: pid,
          chapter: 'tooth',
          kind: 'toothPhotos',
          unit: t.id,
          fdis: t.fdis,
          title: text(`${pid}.title`, clip(t.label, 48)),
          part: pgs.length > 1 ? `${pi + 1}/${pgs.length}` : '',
          photos: pg.map((ph, i) => ({
            ...photo(c, `${pid}.photo.${i + 1}`, ph.id, clip(ph.caption, 60)),
            role: ph.role,
            ...(ph.date ? { date: ph.date } : {}),
          })),
          badges: roleLabel,
        });
      });
    });
  };

  const end = (p: EndPart): void => {
    if (p === 'xrayAfter') {
      if (story) {
        galleryPages('xray-after', 'result', C.xrayAfter, input.xrays.after, W.after);
        return;
      }
      const ids = input.xrays.after.slice(0, short ? 0 : rows.photos);
      if (ids.length) push(gallery('xray-after', 'result', C.xrayAfter, ids, W.after));
      return;
    }
    push({ id: 'result', chapter: 'result', kind: 'after', title: text('result.title', C.result), photos: photosOf(c, 'result', after.slice(0, 2)), badge: W.after });
    if (story) galleryPages('result-more', 'result', W.after, after.slice(2), W.after);
    else if (!short && after.length > 2) push(gallery('result-more', 'result', W.after, after.slice(2, 2 + rows.photos), W.after));
  };

  for (const p of tpl.before) part(p);
  treatment();
  for (const p of tpl.after) end(p);
  if (!tpl.after.includes('result')) end('result');

  push({
    id: 'wipe',
    chapter: 'wipe',
    kind: 'wipe',
    title: text('wipe.title', C.wipe),
    before: photo(c, 'wipe.before', before[0]!),
    after: photo(c, 'wipe.after', after[0]!),
    beforeLabel: W.before,
    afterLabel: W.after,
    caption: text('wipe.caption', clip(input.caseType.trim() || input.clinic.speciality, 44)),
    sub: input.range,
  });
  if (o.characters) {
    push({ id: 'cast-outro', chapter: 'close', kind: 'cast', role: 'outro', lead: text('cast-outro.lead', C.result), patient: text('cast-outro.patient', W.castThanks), dentist: text('cast-outro.dentist', W.castDone) });
  }
  push({
    id: 'card',
    chapter: 'close',
    kind: 'card',
    clinicName,
    doctor,
    speciality: clip(input.clinic.speciality, 48),
    whatsapp: input.clinic.whatsapp,
    cta: input.clinic.whatsapp ? W.cta : '',
    madeWith: o.brandLine === false ? null : input.madeWith,
  });

  const pace = VIDEO_STYLES[style].pace * tpl.pace;
  const max = short ? SHORT_MAX : story ? STORY_MAX : FULL_MAX;
  const timed = schedule(list.map((s) => ({ ...s, on: true, start: 0, end: 0 }) as Scene), { pace, max, drop: true });
  const aspects: Record<string, number> = {};
  for (const [id, p] of Object.entries(input.pics)) aspects[id] = aspectOf(p.w, p.h);
  const sb: Storyboard = {
    lang: input.lang,
    rtl: input.lang === 'ar',
    format,
    width,
    height,
    length,
    style,
    template: tpl.id,
    duration: timed.duration,
    maxDuration: max,
    pace,
    scenes: timed.scenes,
    aspects,
    photoIds: [],
    wipePool: { before: [...before], after: [...after] },
    hasLogo: input.clinic.hasLogo,
    brand: input.clinic.colors,
    sample: input.sample,
    sampleMark: input.sampleMark,
    hello: o.hello && o.hello.seconds > 0 ? { seconds: snapToFrame(Math.min(MAX_HELLO_SECONDS, o.hello.seconds)), aspect: o.hello.aspect > 0 ? o.hello.aspect : 9 / 16 } : null,
    characters: !!o.characters,
    chart: input.chart,
  };
  sb.photoIds = photoIdsOf(sb);
  return sb;
}

// ----------------------------------------------------------------------------------------------------------------- reading a storyboard

/** Every picture a scene draws that is on (the scene itself, its rows and their pictures). */
export function scenePhotos(s: Scene): StoryPhoto[] {
  switch (s.kind) {
    case 'hello':
    case 'cast':
      return [];
    case 'intro':
      return s.cover?.on ? [s.cover] : [];
    case 'problem':
    case 'gallery':
    case 'after':
    case 'toothPhotos':
      return onPhotos(s.photos);
    case 'tooth':
      return [];
    case 'findings':
    case 'plan':
    case 'steps':
      return onItems(s.items).flatMap((i) => onPhotos(i.photos));
    case 'wipe':
      return [s.before, s.after].filter((p) => p.on);
    case 'card':
      return [];
  }
}

/** The ids of the case photos the scenes that play draw, each once. */
export function photoIdsOf(sb: Pick<Storyboard, 'scenes'>): string[] {
  return [...new Set(sb.scenes.filter(hasContent).flatMap((s) => scenePhotos(s).map((p) => p.photoId)))];
}

/** Every word the film draws, scene by scene (a test reads this to prove nothing of the patient is in it). */
export function storyboardTexts(sb: Storyboard): string[] {
  const out: string[] = [];
  const row = (i: StoryItem) => out.push(i.text, i.sub, i.date, ...onPhotos(i.photos).map((p) => p.caption));
  for (const s of sb.scenes.filter(hasContent)) {
    switch (s.kind) {
      case 'hello':
        out.push(s.title.text);
        break;
      case 'cast':
        out.push(s.lead.on ? s.lead.text : '', s.patient.on ? s.patient.text : '', s.dentist.on ? s.dentist.text : '');
        break;
      case 'intro':
        out.push(s.clinicName, s.doctor, s.pill);
        break;
      case 'problem':
        out.push(s.title.text, s.body.on ? s.body.text : '', s.badge, ...onPhotos(s.photos).map((p) => p.caption));
        break;
      case 'findings':
      case 'plan':
        out.push(s.title.text);
        onItems(s.items).forEach(row);
        break;
      case 'steps':
        out.push(s.title.text, s.done, s.part);
        onItems(s.items).forEach(row);
        break;
      case 'gallery':
        out.push(s.title.text, s.badge, s.note?.on ? s.note.text : '', ...onPhotos(s.photos).map((p) => p.caption));
        break;
      case 'tooth':
        out.push(...[s.title, s.tag, s.problem, s.treatment, s.why].map((t) => (t.on ? t.text : '')));
        break;
      case 'toothPhotos':
        out.push(s.title.text, s.part, ...onPhotos(s.photos).flatMap((p) => [p.caption, p.date ?? '', p.role ? s.badges[p.role] : '']));
        break;
      case 'after':
        out.push(s.title.text, s.badge);
        break;
      case 'wipe':
        out.push(s.title.text, s.beforeLabel, s.afterLabel, s.caption.on ? s.caption.text : '', s.sub);
        break;
      case 'card':
        out.push(s.clinicName, s.doctor, s.speciality, s.whatsapp, s.cta, s.madeWith ?? '');
        break;
    }
  }
  if (sb.sample) out.push(sb.sampleMark);
  return out.filter((x) => x !== '');
}

/** The scene on screen at second `t` (the later one while two meet), or the last one past the end. */
export function sceneAt(sb: Storyboard, t: number): Scene {
  const on = sb.scenes.filter(hasContent);
  let found = on[0] ?? sb.scenes[0]!;
  for (const s of on) if (t >= s.start - 1e-9) found = s;
  return found;
}

/** The moments the music marks: the start of every scene after the first; the new smile and the before / after are the big ones. */
export function cuesOf(sb: Storyboard): { t: number; big?: boolean }[] {
  return sb.scenes
    .filter(hasContent)
    .slice(1)
    .map((s) => ({ t: s.start, ...(s.kind === 'after' || s.kind === 'wipe' ? { big: true } : {}) }));
}

/** A line of the outline the studio shows ("What the video will say"). */
export interface OutlineLine {
  /** The id to switch off or to edit. */
  id: string;
  kind: 'title' | 'body' | 'row' | 'note' | 'caption';
  text: string;
  /** A second line (the first step of a plan row), or ''. */
  sub: string;
  date: string;
  on: boolean;
  typed: boolean;
  photos: { id: string; photoId: string; on: boolean }[];
}
export interface OutlineScene {
  id: string;
  chapter: ChapterId;
  kind: Scene['kind'];
  /** The scene is switched on AND has something to show. */
  playing: boolean;
  on: boolean;
  start: number;
  end: number;
  lines: OutlineLine[];
  /** The pictures of the scene itself (a gallery, the before and after pictures), in the order they are shown. */
  photos: { id: string; photoId: string; on: boolean }[];
}

const photoRefs = (ps: readonly StoryPhoto[]) => ps.map((p) => ({ id: p.id, photoId: p.photoId, on: p.on }));

/** The storyboard as a list a person can read and edit: every scene with its lines and pictures, in order. */
export function outline(sb: Storyboard): OutlineScene[] {
  const line = (t: StoryText, kind: OutlineLine['kind']): OutlineLine => ({ id: t.id, kind, text: t.text, sub: '', date: '', on: t.on, typed: t.typed, photos: [] });
  const row = (i: StoryItem): OutlineLine => ({ id: i.id, kind: 'row', text: i.text, sub: i.sub, date: i.date, on: i.on, typed: i.typed, photos: photoRefs(i.photos) });
  return sb.scenes.map((s): OutlineScene => {
    const base = { id: s.id, chapter: s.chapter, kind: s.kind, on: s.on, playing: hasContent(s), start: s.start, end: s.end };
    switch (s.kind) {
      case 'hello':
        return { ...base, lines: [line(s.title, 'title')], photos: [] };
      case 'cast':
        return { ...base, lines: [line(s.lead, 'title'), line(s.patient, 'body'), line(s.dentist, 'body')], photos: [] };
      case 'intro':
        return { ...base, lines: [], photos: s.cover ? photoRefs([s.cover]) : [] };
      case 'problem':
        return { ...base, lines: [line(s.title, 'title'), line(s.body, 'body')], photos: photoRefs(s.photos) };
      case 'findings':
      case 'plan':
      case 'steps':
        return { ...base, lines: [line(s.title, 'title'), ...s.items.map(row)], photos: [] };
      case 'gallery':
        return { ...base, lines: [line(s.title, 'title'), ...(s.note ? [line(s.note, 'note')] : [])], photos: photoRefs(s.photos) };
      case 'tooth':
        return { ...base, lines: [line(s.title, 'title'), line(s.tag, 'caption'), line(s.problem, 'body'), line(s.treatment, 'body'), line(s.why, 'body')], photos: [] };
      case 'toothPhotos':
        return { ...base, lines: [line(s.title, 'title')], photos: photoRefs(s.photos) };
      case 'after':
        return { ...base, lines: [line(s.title, 'title')], photos: photoRefs(s.photos) };
      case 'wipe':
        return { ...base, lines: [line(s.title, 'title'), line(s.caption, 'caption')], photos: photoRefs([s.before, s.after]) };
      case 'card':
        return { ...base, lines: [], photos: [] };
    }
  });
}

// ----------------------------------------------------------------------------------------------------------------- editing

/** What the dentist can change in the studio. Every key is an id from the storyboard (`outline`). */
export interface StoryEdits {
  /** Ids of scenes, lines, rows or pictures to switch off. */
  off?: readonly string[];
  /** Ids to switch (back) on. An id in both `off` and `on` ends up on. */
  on?: readonly string[];
  /** New words for a line or a row, by its id. */
  text?: Readonly<Record<string, string>>;
  /** The pictures of a scene or a row in a new order: the id of the scene or row, then the ids of its pictures. */
  photoOrder?: Readonly<Record<string, readonly string[]>>;
  /** The cover: the id of a case photo to show on the opening, or null for none. */
  cover?: string | null;
  /** The pair the before / after wipe is made from: ids of case photos. */
  wipe?: { before?: string; after?: string };
}

export interface ApplyOptions {
  /** A line the dentist typed is only used when this says it is safe (the studio passes the patient-identity guard). Without it every line is used. */
  isSafe?: (text: string) => boolean;
  /** The pace and the length to schedule with (defaults to those the storyboard was built with). */
  max?: number;
}

/** The longest line the dentist can write for one row. */
export const EDIT_TEXT_MAX = 160;

function reorder<T extends { id: string }>(list: T[], order: readonly string[]): T[] {
  const byId = new Map(list.map((x) => [x.id, x] as const));
  const first = order.map((id) => byId.get(id)).filter((x): x is T => !!x);
  const seen = new Set(first.map((x) => x.id));
  return [...first, ...list.filter((x) => !seen.has(x.id))];
}

/**
 * The storyboard with the dentist's changes applied: things switched off or on, lines rewritten (and checked by `isSafe`), pictures reordered, the cover and the wipe pair
 * chosen. The scenes are laid out in time again, so the film is as long as what is left. The input storyboard is not changed.
 */
export function applyEdits(sb: Storyboard, edits: StoryEdits, opts: ApplyOptions = {}): Storyboard {
  const next: Storyboard = structuredClone(sb);
  const off = new Set(edits.off ?? []);
  const on = new Set(edits.on ?? []);
  const flag = (id: string, current: boolean): boolean => (on.has(id) ? true : off.has(id) ? false : current);
  const words = (id: string, current: string): string => {
    const edited = edits.text?.[id];
    if (edited === undefined) return current;
    const t = edited.replace(/\s+/g, ' ').trim().slice(0, EDIT_TEXT_MAX);
    if (!t) return current;
    return opts.isSafe && !opts.isSafe(t) ? current : t;
  };
  const photoOf = (p: StoryPhoto): StoryPhoto => ({ ...p, on: flag(p.id, p.on) });
  const fixText = (t: StoryText): StoryText => ({ ...t, text: words(t.id, t.text), on: flag(t.id, t.on) });
  const row = (i: StoryItem): StoryItem => {
    const t = words(i.id, i.text);
    return { ...i, text: t, typed: i.typed || t !== i.text, on: flag(i.id, i.on), photos: reorder(i.photos, edits.photoOrder?.[i.id] ?? []).map(photoOf) };
  };
  const asPhoto = (photoId: string, id: string, prev: StoryPhoto): StoryPhoto => ({ id, photoId, aspect: next.aspects[photoId] ?? DEFAULT_ASPECT, on: prev.on, caption: '' });

  next.scenes = next.scenes.map((s0): Scene => {
    const s = { ...s0, on: flag(s0.id, s0.on) } as Scene;
    switch (s.kind) {
      case 'hello':
        return { ...s, title: fixText(s.title) };
      case 'cast':
        return { ...s, lead: fixText(s.lead), patient: fixText(s.patient), dentist: fixText(s.dentist) };
      case 'intro': {
        if (edits.cover === null) s.cover = null;
        else if (edits.cover) s.cover = asPhoto(edits.cover, 'intro.cover', s.cover ?? { id: 'intro.cover', photoId: '', aspect: DEFAULT_ASPECT, on: true, caption: '' });
        if (s.cover) s.cover = photoOf(s.cover);
        return s;
      }
      case 'problem':
        return { ...s, title: fixText(s.title), body: fixText(s.body), photos: reorder(s.photos, edits.photoOrder?.[s.id] ?? []).map(photoOf) };
      case 'gallery':
        return { ...s, title: fixText(s.title), note: s.note ? fixText(s.note) : null, photos: reorder(s.photos, edits.photoOrder?.[s.id] ?? []).map(photoOf) };
      case 'tooth':
        return { ...s, title: fixText(s.title), tag: fixText(s.tag), problem: fixText(s.problem), treatment: fixText(s.treatment), why: fixText(s.why) };
      case 'toothPhotos':
        return { ...s, title: fixText(s.title), photos: reorder(s.photos, edits.photoOrder?.[s.id] ?? []).map(photoOf) };
      case 'after':
        return { ...s, title: fixText(s.title), photos: reorder(s.photos, edits.photoOrder?.[s.id] ?? []).map(photoOf) };
      case 'findings':
      case 'plan':
      case 'steps':
        return { ...s, title: fixText(s.title), items: s.items.map(row) } as Scene;
      case 'wipe': {
        const before = edits.wipe?.before ? asPhoto(edits.wipe.before, s.before.id, s.before) : s.before;
        const after = edits.wipe?.after ? asPhoto(edits.wipe.after, s.after.id, s.after) : s.after;
        return { ...s, title: fixText(s.title), caption: fixText(s.caption), before: photoOf(before), after: photoOf(after) };
      }
      case 'card':
        return s;
    }
  });
  const timed = schedule(next.scenes, { pace: next.pace, max: opts.max ?? next.maxDuration });
  next.scenes = timed.scenes;
  next.duration = timed.duration;
  next.photoIds = photoIdsOf(next);
  return next;
}

