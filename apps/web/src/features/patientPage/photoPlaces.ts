import type { PageContent } from './content';

/**
 * WHERE A PHOTO SHOWS ON THE PATIENT'S PAGE, read from the content the page is made of (so the dentist's dialog and the page can never disagree: there is one set of placement
 * rules, the ones that build the content, and this only reads the result). Pure.
 *
 * Build the content with the photo ticked (the dialog builds one with every photo ticked to tell where each would go) and ask `photoPlaces`.
 */

/** One place a photo is shown. Words are the page's own words in the language of the content it was read from. */
export type PhotoPlace =
  /** "Your situation" at the top: the cover, the before / after and any other photo that belongs to no step and no finding. */
  | { kind: 'situation' }
  /** Under a step of "Step by step". `folded`: its stage is finished, so the stage is closed on the page and its photos show on the closed line (a small strip). */
  | { kind: 'step'; stageId: string; stepKey: string; step: string; folded: boolean }
  /** Under the lines of the general "What we found" (a finding with no tooth or group story). */
  | { kind: 'found' }
  /** Beside its finding in "What we found" (a tap opens the tooth's story) and in that tooth's story. `line` = the finding's words when the page prints them. */
  | { kind: 'tooth'; fdi: string; label: string; line?: string }
  /** The same for a group of teeth. */
  | { kind: 'group'; id: string; name: string; line?: string };

/** Whether stage number `index` of the page starts OPEN: the finished ones are folded, the others open, and when every stage is finished the last one stays open. */
export function stageIsOpen(content: Pick<PageContent, 'stages'>, index: number): boolean {
  const s = content.stages[index];
  if (!s) return false;
  const allDone = content.stages.length > 0 && content.stages.every((x) => x.state === 'done');
  return s.state !== 'done' || (allDone && index === content.stages.length - 1);
}

/** Every place each photo of the content is shown, by photo id. A photo the page does not show is not in the map. */
export function photoPlaces(content: PageContent): Map<string, PhotoPlace[]> {
  const out = new Map<string, PhotoPlace[]>();
  const add = (id: string, place: PhotoPlace) => out.set(id, [...(out.get(id) ?? []), place]);
  for (const p of content.photos) add(p.id, { kind: 'situation' });
  content.stages.forEach((s, i) => {
    for (const x of s.steps) for (const p of x.photos ?? []) add(p.id, { kind: 'step', stageId: s.id, stepKey: x.key, step: x.text, folded: !stageIsOpen(content, i) });
  });
  for (const p of content.foundPhotos ?? []) add(p.id, { kind: 'found' });
  for (const g of content.teeth?.groups ?? []) {
    for (const p of g.foundPhotos ?? []) add(p.id, { kind: 'group', id: g.id, name: g.name.text, ...lineOf(g.found, p.line) });
  }
  for (const t of content.teeth?.items ?? []) {
    for (const p of t.foundPhotos ?? []) add(p.id, { kind: 'tooth', fdi: t.fdi, label: t.label, ...lineOf(t.found, p.line) });
  }
  return out;
}

const lineOf = (lines: readonly { key: string; text: string }[], key: string | undefined): { line?: string } => {
  const text = key ? lines.find((l) => l.key === key)?.text : undefined;
  return text ? { line: text } : {};
};

/** The distinct places a set of photos are shown (the same place once), in the order they are met. */
export function placesOf(places: ReadonlyMap<string, readonly PhotoPlace[]>, ids: readonly string[]): PhotoPlace[] {
  const seen = new Set<string>();
  const out: PhotoPlace[] = [];
  for (const id of ids) {
    for (const p of places.get(id) ?? []) {
      const key = p.kind === 'step' ? `step:${p.stageId}|${p.stepKey}` : p.kind === 'tooth' ? `tooth:${p.fdi}` : p.kind === 'group' ? `group:${p.id}` : p.kind;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(p);
    }
  }
  return out;
}
