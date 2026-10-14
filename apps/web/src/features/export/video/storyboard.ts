import type { CaseVideoFormat } from '@casecapture/shared';
import type { Scene, StoryInput, Storyboard, VideoMissing } from './types';
import { VIDEO_WORDS } from './words';

/**
 * THE STORYBOARD: a pure function of the allow-listed `StoryInput`. It decides which scenes the film has, how long each one lasts (15 to 30 seconds in all, longer
 * for more to read) and exactly which words and which photo ids every scene shows. It touches no browser, so everything about the film's shape is testable on its own.
 */

/** Seconds the next scene takes to fade in over the end of the one before. */
export const FADE = 0.35;
export const MIN_SECONDS = 15;
export const MAX_SECONDS = 30;
export const DEFAULT_ACCENT = '#0780a6';
export const DEFAULT_DEEP = '#0b3c7d';

export const SIZES: Record<CaseVideoFormat, { width: number; height: number }> = {
  story: { width: 1080, height: 1920 },
  square: { width: 1080, height: 1080 },
};

/** What is missing for the film: it needs at least one before photo and one after photo. `null` = nothing is missing. */
export function videoMissing(hasBefore: boolean, hasAfter: boolean): VideoMissing | null {
  if (hasBefore && hasAfter) return null;
  return !hasBefore && !hasAfter ? 'both' : hasBefore ? 'after' : 'before';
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

/** How long each scene lasts, from what it has to say. */
export const SECONDS = {
  intro: 2.6,
  problem: (body: string): number => Math.min(6, Math.max(3.8, 2.4 + wordCount(body) * 0.17)),
  findings: (n: number): number => Math.max(2.2, 1 + 0.7 * n),
  plan: (n: number): number => Math.max(2.2, 1 + 0.6 * n),
  steps: (n: number): number => Math.max(2.4, 1.2 + 0.8 * n),
  after: 2.6,
  wipe: 3.2,
  card: 2.8,
} as const;

/** `buildStoryboard` for a case that has what the film needs. Throws `Error('video_missing_<what>')` for a case without before or after photos (ask `videoMissing` first). */
export function buildStoryboard(input: StoryInput, format: CaseVideoFormat): Storyboard {
  const missing = videoMissing(input.before.length > 0, input.after.length > 0);
  if (missing) throw new Error(`video_missing_${missing}`);
  const W = VIDEO_WORDS[input.lang];
  const rtl = input.lang === 'ar';
  const { width, height } = SIZES[format];
  const before = input.before.slice(0, 2);
  const after = input.after.slice(0, 2);
  const findings = input.findings.map((f) => clip(f, 72)).filter(Boolean).slice(0, 3);
  const plan = input.plan.filter((p) => p.title.trim()).slice(0, 3);
  const steps = input.steps.filter((s) => s.name.trim()).slice(0, 3);
  const problem = clip(input.problem, 150);
  const pill = [input.caseType.trim() ? clip(input.caseType, 40) : '', W.tagline].filter(Boolean).join('  ·  ');
  const clinicName = clip(input.clinic.name || input.clinic.doctor, 44);
  const doctor = input.clinic.name ? clip(input.clinic.doctor, 44) : '';

  const wanted: { kind: Scene['kind']; seconds: number; make: (start: number, end: number) => Scene }[] = [];
  wanted.push({ kind: 'intro', seconds: SECONDS.intro, make: (start, end) => ({ kind: 'intro', start, end, clinicName, doctor, pill }) });
  wanted.push({ kind: 'problem', seconds: SECONDS.problem(problem), make: (start, end) => ({ kind: 'problem', start, end, title: W.problem, body: problem, photos: before, badge: W.before }) });
  if (findings.length) wanted.push({ kind: 'findings', seconds: SECONDS.findings(findings.length), make: (start, end) => ({ kind: 'findings', start, end, title: W.findings, items: findings }) });
  if (plan.length) {
    wanted.push({
      kind: 'plan',
      seconds: SECONDS.plan(plan.length),
      make: (start, end) => ({ kind: 'plan', start, end, title: W.plan, items: plan.map((p, i) => ({ n: String(i + 1), title: clip(p.title, 44), sub: clip(p.sub, 64) })) }),
    });
  }
  if (steps.length) {
    wanted.push({
      kind: 'steps',
      seconds: SECONDS.steps(steps.length),
      make: (start, end) => ({ kind: 'steps', start, end, title: W.steps, done: W.done, items: steps.map((s) => ({ date: s.date, name: clip(s.name, 52), photoId: s.photoId })) }),
    });
  }
  wanted.push({ kind: 'after', seconds: SECONDS.after, make: (start, end) => ({ kind: 'after', start, end, title: W.result, photos: after, badge: W.after }) });
  wanted.push({
    kind: 'wipe',
    seconds: SECONDS.wipe,
    make: (start, end) => ({
      kind: 'wipe',
      start,
      end,
      title: W.wipe,
      before: before[0]!,
      after: after[0]!,
      beforeLabel: W.before,
      afterLabel: W.after,
      caption: clip(input.caseType.trim() || input.clinic.speciality, 44),
      sub: input.range,
    }),
  });
  wanted.push({
    kind: 'card',
    seconds: SECONDS.card,
    make: (start, end) => ({
      kind: 'card',
      start,
      end,
      clinicName,
      doctor,
      speciality: clip(input.clinic.speciality, 48),
      whatsapp: input.clinic.whatsapp,
      cta: input.clinic.whatsapp ? W.cta : '',
      madeWith: input.madeWith,
    }),
  });

  let t = 0;
  const scenes: Scene[] = [];
  for (const w of wanted) {
    const end = Math.round((t + w.seconds) * 100) / 100;
    scenes.push(w.make(t, end));
    t = end;
  }
  const duration = Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, t));
  // A film that is shorter than the minimum holds its closing card; one that is longer than the maximum is cut by the clock (never happens with the caps above).
  const last = scenes[scenes.length - 1]!;
  if (last.end < duration) last.end = duration;

  const photoIds = new Set<string>([...before, ...after]);
  for (const s of steps) if (s.photoId) photoIds.add(s.photoId);
  return {
    lang: input.lang,
    rtl,
    format,
    width,
    height,
    duration: Math.round(duration * 100) / 100,
    scenes,
    photoIds: [...photoIds],
    hasLogo: input.clinic.hasLogo,
    colors: input.clinic.colors ?? { accent: DEFAULT_ACCENT, deep: DEFAULT_DEEP },
    sample: input.sample,
    sampleMark: input.sampleMark,
  };
}

/** Every word the film draws, scene by scene (a test reads this to prove nothing of the patient is in it). */
export function storyboardTexts(sb: Storyboard): string[] {
  const out: string[] = [];
  for (const s of sb.scenes) {
    switch (s.kind) {
      case 'intro':
        out.push(s.clinicName, s.doctor, s.pill);
        break;
      case 'problem':
        out.push(s.title, s.body, s.badge);
        break;
      case 'findings':
        out.push(s.title, ...s.items);
        break;
      case 'plan':
        out.push(s.title, ...s.items.flatMap((i) => [i.n, i.title, i.sub]));
        break;
      case 'steps':
        out.push(s.title, s.done, ...s.items.flatMap((i) => [i.date, i.name]));
        break;
      case 'after':
        out.push(s.title, s.badge);
        break;
      case 'wipe':
        out.push(s.title, s.beforeLabel, s.afterLabel, s.caption, s.sub);
        break;
      case 'card':
        out.push(s.clinicName, s.doctor, s.speciality, s.whatsapp, s.cta, s.madeWith ?? '');
        break;
    }
  }
  if (sb.sample) out.push(sb.sampleMark);
  return out.filter((x) => x !== '');
}

/** The scene on screen at second `t` (the later one while two fade over each other), or the last one past the end. */
export function sceneAt(sb: Storyboard, t: number): Scene {
  let found = sb.scenes[0]!;
  for (const s of sb.scenes) if (t >= s.start) found = s;
  return found;
}
