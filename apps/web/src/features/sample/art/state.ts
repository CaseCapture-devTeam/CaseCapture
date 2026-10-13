/**
 * From the chart of findings + the planned-treatment chart + the mouth look, work out what every tooth looks like in a phase.
 * The "before" phase is the findings; "during" has the first part of the plan done (root canals, fillings, extractions, cleaning);
 * "after" has the whole plan done. Unknown option ids are ignored. All drawings read this one result.
 */
import { clamp, hashStr } from './common';
import { archOrder, parseFdi, type Fdi } from './anatomy';
import type { ArtInput, Dentition, MouthLook, Phase } from './types';

/** What the visible crown of a tooth is. */
export type Crown = 'natural' | 'crown' | 'implantCrown' | 'healingCap' | 'pontic' | 'steel' | 'veneer' | 'onlay';

export interface ToothState {
  fdi: Fdi;
  /** Is a tooth (or its replacement) in the mouth? */
  present: boolean;
  /** The bone here holds an implant fixture (visible in X-rays). */
  implant: boolean;
  crown: Crown;
  /** Bridge unit (abutment crown or pontic): joined to the neighbours. */
  bridge: boolean;
  /** 0 none, 1 initial, 2 moderate, 3 deep. */
  caries: 0 | 1 | 2 | 3;
  filling: null | 'composite' | 'amalgam';
  rct: boolean;
  post: boolean;
  /** Periapical lesion (a dark halo around the root tip in X-rays). */
  lesion: boolean;
  impacted: boolean;
  fractured: boolean;
  discoloured: boolean;
  enamelDefect: boolean;
  /** 0..1 exposed root (gum recession) on this tooth. */
  recession: number;
  /** 0..1 bone loss around this tooth. */
  boneLoss: number;
  mobile: boolean;
  /** Hopeless tooth, planned for extraction. */
  hopeless: boolean;
  /** Unerupted permanent tooth (a bud under a primary tooth, seen in X-rays only). */
  bud: boolean;
  /** Extra rotation in degrees from malposition. */
  rotate: number;
  wear: number;
  spaceMaintainer: boolean;
  /** An endodontic file at working length (middle of a root canal treatment, X-rays). */
  file: boolean;
}

export interface Resolved {
  phase: Phase;
  dentition: Dentition;
  look: Look;
  /** Every tooth of the dentition (present or not), keyed by FDI. */
  teeth: Map<string, ToothState>;
  upperOrder: string[];
  lowerOrder: string[];
  seed: number;
}

/** MouthLook values already picked for one phase. */
export interface Look {
  crowding: number;
  spacing: number;
  whiteness: number;
  gingiva: 'healthy' | 'mild' | 'inflamed' | 'recession';
  calculus: number;
  wear: number;
  overjet: number;
  overbite: number;
  molarClass: 1 | 2 | 3;
  appliance: 'none' | 'braces' | 'aligner' | 'retainer' | 'splint';
}

const PHASES: Phase[] = ['before', 'during', 'after'];

/** The value of a per-phase field: the phase's own, else the nearest earlier one, else the default. */
export function pick<T>(rec: Partial<Record<Phase, T>> | undefined, phase: Phase, dflt: T): T {
  if (!rec) return dflt;
  for (let i = PHASES.indexOf(phase); i >= 0; i--) {
    const v = rec[PHASES[i]];
    if (v !== undefined) return v;
  }
  return dflt;
}

const root = (id: string): string => id.split('.')[0];

const PLAN_ALIAS: Record<string, string> = { filling: 'restoration', bridgeabutment: 'bridgeAbutment', bridgepontic: 'bridgePontic' };
const planRoot = (id: string): string => {
  const r = root(id);
  return PLAN_ALIAS[r] ?? PLAN_ALIAS[r.toLowerCase()] ?? r;
};
const STATUS_ALIAS: Record<string, string> = { filling: 'restoration', bridgeAbutment: 'abutment', bridgePontic: 'pontic', bridgepontic: 'pontic', bridgeabutment: 'abutment' };
const statusRoot = (id: string): string => {
  const r = root(id);
  return STATUS_ALIAS[r] ?? r;
};

/** Plan items done by the middle of treatment. */
const DURING = new Set(['extraction', 'restoration', 'rct', 'retreatment', 'postCore', 'scaling', 'perioSurgery', 'pulpotomy', 'sealant', 'fluoride', 'implant', 'orthoMove', 'spaceMaintainer', 'lesionSurgery', 'recontour']);

const gradeCaries = (id: string): 1 | 2 | 3 => {
  const l = id.toLowerCase();
  if (/deep|extensive|pulp|cavit|large/.test(l)) return 3;
  if (/initial|early|white|enamel|incipient|fissure/.test(l)) return 1;
  return 2;
};
const fillingKind = (id: string): 'composite' | 'amalgam' => (/amalgam|metal|gold/.test(id.toLowerCase()) ? 'amalgam' : 'composite');

export function resolveLook(look: MouthLook, phase: Phase, input: ArtInput): Look {
  const planIds = Object.values(input.plan.teeth).flatMap((t) => t.plan.map(planRoot));
  const has = (id: string) => planIds.includes(id);
  const after = phase === 'after';
  let whiteness = pick(look.whiteness, phase, 0.5);
  if (after && has('whitening')) whiteness = Math.max(whiteness, 0.85);
  let gingiva = pick(look.gingiva, phase, 'healthy' as Look['gingiva']);
  let calculus = pick(look.calculus, phase, 0);
  if (phase !== 'before' && has('scaling')) {
    if (look.calculus?.[phase] === undefined) calculus = 0;
    if (look.gingiva?.[phase] === undefined && gingiva !== 'recession') gingiva = phase === 'after' ? 'healthy' : 'mild';
  }
  return {
    crowding: pick(look.crowding, phase, 0),
    spacing: pick(look.spacing, phase, 0),
    whiteness,
    gingiva,
    calculus,
    wear: pick(look.wear, phase, 0),
    overjet: pick(look.overjet, phase, 2.5),
    overbite: pick(look.overbite, phase, 2.5),
    molarClass: look.molarClass ?? 1,
    appliance: pick(look.appliance, phase, 'none' as Look['appliance']),
  };
}

const blank = (f: Fdi): ToothState => ({
  fdi: f,
  present: true,
  implant: false,
  crown: 'natural',
  bridge: false,
  caries: 0,
  filling: null,
  rct: false,
  post: false,
  lesion: false,
  impacted: false,
  fractured: false,
  discoloured: false,
  enamelDefect: false,
  recession: 0,
  boneLoss: 0,
  mobile: false,
  hopeless: false,
  bud: false,
  rotate: 0,
  wear: 0,
  spaceMaintainer: false,
  file: false,
});

export function resolve(input: ArtInput, phase: Phase): Resolved {
  const dentition = input.look.dentition ?? 'permanent';
  const look = resolveLook(input.look, phase, input);
  const chart = input.chart?.teeth ?? {};
  const plan = input.plan?.teeth ?? {};

  // Third molars exist only when the chart says something about them.
  const hasThird = (fdi: string): boolean => {
    const e = chart[fdi];
    return !!e && e.status.some((x) => statusRoot(x) !== 'missing');
  };
  const upperOrder = archOrder(true, dentition, hasThird);
  const lowerOrder = archOrder(false, dentition, hasThird);
  const teeth = new Map<string, ToothState>();

  const ids = [...upperOrder, ...lowerOrder];
  for (const id of ids) {
    const f = parseFdi(id);
    if (!f) continue;
    const t = blank(f);
    const st = (chart[id]?.status ?? []).map((s) => ({ id: s, r: statusRoot(s) }));
    for (const { id: sid, r } of st) {
      switch (r) {
        case 'missing':
          t.present = false;
          break;
        case 'caries':
          t.caries = Math.max(t.caries, gradeCaries(sid)) as ToothState['caries'];
          break;
        case 'restoration':
          t.filling = fillingKind(sid);
          break;
        case 'rct':
          t.rct = true;
          t.discoloured = true;
          break;
        case 'crown':
          t.crown = 'crown';
          break;
        case 'abutment':
          t.crown = 'crown';
          t.bridge = true;
          break;
        case 'pontic':
          t.crown = 'pontic';
          t.bridge = true;
          break;
        case 'implant':
          t.implant = true;
          t.crown = 'implantCrown';
          break;
        case 'impacted':
          t.impacted = true;
          break;
        case 'extraction':
          t.hopeless = true;
          break;
        case 'mobile':
          t.mobile = true;
          t.boneLoss = Math.max(t.boneLoss, 0.5);
          break;
        case 'fractured':
          t.fractured = true;
          break;
        case 'pulp':
          t.lesion = true;
          t.discoloured = true;
          break;
        case 'periodontal':
          t.boneLoss = Math.max(t.boneLoss, 0.45);
          break;
        case 'recession':
          t.recession = Math.max(t.recession, 0.55);
          break;
        case 'wear':
          t.wear = Math.max(t.wear, 0.5);
          break;
        case 'discoloured':
          t.discoloured = true;
          break;
        case 'enamelDefect':
          t.enamelDefect = true;
          break;
        case 'malposition':
          t.rotate = (hashStr(id) % 2 ? 1 : -1) * 16;
          break;
        default:
          break;
      }
    }
    if (t.hopeless && !t.caries) t.caries = 3;
    // Mixed dentition: the permanent canines/premolars that are not up yet are buds (not in the mouth).
    teeth.set(id, t);
  }

  // Mixed dentition: permanent successors under the primary canine and molars (X-ray only).
  if (dentition === 'mixed') {
    for (const q of [1, 2, 3, 4]) {
      for (const num of [3, 4, 5]) {
        const f = parseFdi(`${q}${num}`);
        if (f) teeth.set(f.fdi, { ...blank(f), present: false, bud: true });
      }
    }
  }

  // Apply the plan.
  if (phase !== 'before') {
    for (const [id, entry] of Object.entries(plan)) {
      const t = teeth.get(id);
      if (!t) continue;
      const items = entry.plan.map(planRoot);
      const todo = (i: string) => items.includes(i) && (phase === 'after' || DURING.has(i));
      const wasMissing = !t.present;
      if (todo('extraction')) {
        t.present = false;
        t.hopeless = false;
        t.lesion = false;
        t.caries = 0;
        t.filling = null;
        t.rct = false;
        t.crown = 'natural';
        t.bridge = false;
      }
      if (todo('implant')) {
        t.implant = true;
        t.present = false;
        if (phase === 'after') {
          t.present = true;
          t.crown = 'implantCrown';
        } else {
          t.present = true;
          t.crown = 'healingCap';
        }
        t.lesion = false;
        t.caries = 0;
        t.filling = null;
        t.rct = false;
        t.hopeless = false;
      }
      if (!t.present && !t.implant && !todo('bridgePontic')) continue;
      if (todo('rct') || todo('retreatment')) {
        if (phase === 'during' && !t.rct) {
          t.file = true;
          if (t.caries) t.caries = 0;
        } else {
          t.rct = true;
          t.lesion = false;
          if (t.caries) t.caries = 0;
        }
      }
      if (todo('postCore')) t.post = true;
      if (todo('restoration') || todo('pulpotomy') || todo('sealant')) {
        if (t.caries || todo('restoration')) t.filling = t.filling ?? (t.fdi.num >= 4 && !t.fdi.primary ? 'composite' : 'composite');
        t.caries = 0;
      }
      if (todo('onlay')) {
        t.crown = t.crown === 'natural' ? 'onlay' : t.crown;
        t.caries = 0;
        t.filling = null;
      }
      if (todo('crown') && t.crown !== 'implantCrown' && t.crown !== 'pontic') {
        t.crown = 'crown';
        t.caries = 0;
        t.filling = null;
        t.fractured = false;
        t.wear = 0;
        t.discoloured = false;
      }
      if (todo('veneer') && t.crown === 'natural') {
        t.crown = 'veneer';
        t.discoloured = false;
        t.enamelDefect = false;
        t.fractured = false;
        t.wear = 0;
        t.filling = null;
      }
      if (todo('bridgeAbutment')) {
        t.crown = 'crown';
        t.bridge = true;
        t.caries = 0;
        t.filling = null;
      }
      if (todo('bridgePontic')) {
        t.crown = 'pontic';
        t.bridge = true;
        t.present = true;
        t.caries = 0;
      }
      if (todo('ssc')) {
        t.crown = 'steel';
        t.caries = 0;
        t.filling = null;
      }
      if (todo('spaceMaintainer')) t.spaceMaintainer = true;
      if (todo('recontour')) {
        t.fractured = false;
        t.wear = 0;
      }
      if (todo('perioSurgery') || todo('scaling')) t.boneLoss = Math.max(0, t.boneLoss - 0.1);
      if (todo('orthoMove')) t.rotate = 0;
      if (todo('lesionSurgery')) t.lesion = false;
      if (wasMissing && t.crown === 'natural' && !t.implant) t.present = false;
    }
    if (phase === 'after') {
      // Malposition is corrected by the end if the look says it is aligned.
      for (const t of teeth.values()) if (look.crowding < 0.15) t.rotate = 0;
    }
  }
  // Global wear and discolouration from the look.
  for (const t of teeth.values()) {
    t.wear = clamp(Math.max(t.wear, look.wear), 0, 1);
  }
  return { phase, dentition, look, teeth, upperOrder, lowerOrder, seed: input.look.seed ?? 7 };
}

/** Is the tooth in the mouth, drawn as a crown (not a gap)? */
export const shows = (t: ToothState | undefined): boolean => !!t && t.present && !t.impacted && !t.bud;
