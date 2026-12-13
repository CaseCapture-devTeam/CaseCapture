/**
 * Types for the sample-case illustrations (pure SVG drawings, no photographs).
 * Other builders import this file; do not rename or remove the existing fields.
 */

export type DrawingKind =
  | 'smile'
  | 'retracted'
  | 'lateralRight'
  | 'lateralLeft'
  | 'occlusalUpper'
  | 'occlusalLower'
  | 'pano'
  | 'periapical'
  | 'bitewing'
  | 'ceph'
  | 'profile'
  | 'lesion';

export type Phase = 'before' | 'during' | 'after';
export type Dentition = 'permanent' | 'mixed' | 'primary';

/** What the mouth looks like in each phase, beyond the tooth chart. All fields optional; a phase that is not given repeats the nearest earlier one. */
export interface MouthLook {
  dentition?: Dentition;
  /** 0 = perfectly aligned, 1 = severe crowding/rotations (frontal and occlusal views). */
  crowding?: Partial<Record<Phase, number>>;
  /** Spacing (diastema) 0..1. */
  spacing?: Partial<Record<Phase, number>>;
  /** Tooth whiteness: 0 = dark yellow/brown stained, 0.5 = natural ivory A2-A3, 1 = bleach white. */
  whiteness?: Partial<Record<Phase, number>>;
  gingiva?: Partial<Record<Phase, 'healthy' | 'mild' | 'inflamed' | 'recession'>>;
  /** Plaque / calculus amount 0..1 at the gingival margins (periodontal story). */
  calculus?: Partial<Record<Phase, number>>;
  /** Incisal wear / tooth surface loss 0..1 (worn dentition, bruxism). */
  wear?: Partial<Record<Phase, number>>;
  /** Overjet in mm and overbite in mm (lateral views). Class of molar relationship 1|2|3. */
  overjet?: Partial<Record<Phase, number>>;
  overbite?: Partial<Record<Phase, number>>;
  molarClass?: 1 | 2 | 3;
  /** Fixed orthodontic appliance or aligner attachments visible in this phase. */
  appliance?: Partial<Record<Phase, 'none' | 'braces' | 'aligner' | 'retainer' | 'splint'>>;
  /** The skeleton for ceph/profile: SNA, SNB, ANB-consistent; U1 to SN angle, IMPA, mandibular plane angle (SN-GoGn), plus airway width mm. */
  ceph?: { sna: number; snb: number; u1sn: number; impa: number; sngogn: number; airway?: number };
  /** Optional per-phase changes of the dental angles of `ceph` (for instance U1 to SN and IMPA after treatment). Skeletal values stay as in `ceph`. */
  cephChange?: Partial<Record<Phase, Partial<{ u1sn: number; impa: number; sngogn: number; airway: number }>>>;
  /** Face profile convexity: 'convex'|'straight'|'concave', and mandible 'normal'|'retrognathic'|'prognathic'. */
  face?: { profile: 'convex' | 'straight' | 'concave'; mandible?: 'normal' | 'retrognathic' | 'prognathic' };
  /** The mucosal lesion for the 'lesion' kind. */
  lesion?: { kind: 'whiteNet' | 'ulcer' | 'redPatch' | 'whitePlaque'; site: 'buccal' | 'gingiva' | 'tongue' | 'palate'; size: number };
  /** For periapical/pano emphasis. */
  focusTooth?: string; // FDI
  /** A seed for tiny natural variations (same input, same picture). */
  seed?: number;
}

export interface ArtInput {
  look: MouthLook;
  /**
   * The case's tooth chart of FINDINGS (ToothChartData: teeth keyed by FDI, each with `status` option ids such as
   * 'missing', 'caries.deep', 'filling', 'crown', 'rct', 'implant', 'bridgeAbutment', 'bridgePontic', 'extraction'...).
   */
  chart: { teeth: Record<string, { status: string[] }> };
  /**
   * The planned-treatment chart (teeth keyed by FDI with `plan` option ids such as 'crown', 'implant', 'filling',
   * 'rct', 'extraction', 'veneer'...). The 'after' phase shows planned work DONE.
   */
  plan: { teeth: Record<string, { plan: string[] }> };
}

export interface Drawing {
  svg: string;
  w: number;
  h: number;
  alt: { en: string; ar: string };
}

export type ArtLang = 'en' | 'ar';
