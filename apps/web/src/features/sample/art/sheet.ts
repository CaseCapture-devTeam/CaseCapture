/**
 * Realistic test mouths ("stories") and the contact-sheet page that shows every drawing kind for them. Used by the tests and by the
 * developer script `apps/web/scripts/sample-art-sheet.mjs`; nothing in the app imports it.
 */
import { scopeIds } from './common';
import { drawing } from './index';
import type { ArtInput, ArtLang, DrawingKind, Phase } from './types';

export interface Story {
  id: string;
  title: string;
  input: ArtInput;
  kinds: DrawingKind[];
  phases: Phase[];
}

const T = (status: string[]) => ({ status });
const P = (plan: string[]) => ({ plan });

export const STORIES: Story[] = [
  {
    id: 'ortho',
    title: 'Crowded upper arch, Class II, braces (orthodontics)',
    kinds: ['smile', 'retracted', 'lateralRight', 'lateralLeft', 'occlusalUpper', 'occlusalLower', 'pano', 'ceph', 'profile'],
    phases: ['before', 'during', 'after'],
    input: {
      look: {
        crowding: { before: 0.85, during: 0.4, after: 0.03 },
        spacing: { before: 0, after: 0 },
        overjet: { before: 7, during: 4.5, after: 2.5 },
        overbite: { before: 4.2, during: 3, after: 2.2 },
        molarClass: 2,
        appliance: { before: 'none', during: 'braces', after: 'retainer' },
        whiteness: { before: 0.5 },
        ceph: { sna: 83, snb: 77, u1sn: 112, impa: 98, sngogn: 34, airway: 10 },
        cephChange: { during: { u1sn: 107, impa: 95 }, after: { u1sn: 103, impa: 92 } },
        face: { profile: 'convex', mandible: 'retrognathic' },
        seed: 4,
      },
      chart: { teeth: { '13': T(['malposition']), '12': T(['malposition']), '22': T(['malposition']), '23': T(['malposition']), '18': T(['impacted']), '28': T(['impacted']) } },
      plan: { teeth: { '14': P(['extraction']), '24': P(['extraction']), '13': P(['orthoMove']), '12': P(['orthoMove']), '22': P(['orthoMove']), '23': P(['orthoMove']) } },
    },
  },
  {
    id: 'implant',
    title: 'Missing 36 with an implant planned, healthy gums (implant / prosthodontics)',
    kinds: ['retracted', 'occlusalLower', 'pano', 'periapical', 'lateralRight', 'smile'],
    phases: ['before', 'during', 'after'],
    input: {
      look: { focusTooth: '36', gingiva: { before: 'healthy' }, seed: 8 },
      chart: { teeth: { '36': T(['missing']), '46': T(['restoration.amalgam']), '16': T(['restoration.composite']), '26': T(['crown']), '38': T(['missing']), '48': T(['missing']) } },
      plan: { teeth: { '36': P(['implant']) } },
    },
  },
  {
    id: 'resto',
    title: 'Deep caries 16 with root canal and crown planned (restorative / endodontics)',
    kinds: ['retracted', 'occlusalUpper', 'bitewing', 'periapical', 'pano'],
    phases: ['before', 'during', 'after'],
    input: {
      look: { focusTooth: '16', seed: 12 },
      chart: { teeth: { '16': T(['caries.deep', 'pulp']), '26': T(['restoration.composite']), '46': T(['restoration.amalgam']), '47': T(['caries']), '36': T(['caries.initial']), '11': T(['restoration.composite']) } },
      plan: { teeth: { '16': P(['rct', 'crown']), '47': P(['restoration']), '36': P(['restoration']) } },
    },
  },
  {
    id: 'endo',
    title: 'Lower molar 46 with a periapical lesion (endodontics)',
    kinds: ['periapical', 'bitewing'],
    phases: ['before', 'during', 'after'],
    input: {
      look: { focusTooth: '46', seed: 5 },
      chart: { teeth: { '46': T(['caries.deep', 'pulp']), '47': T(['restoration.amalgam']), '45': T(['restoration.composite']) } },
      plan: { teeth: { '46': P(['rct', 'postCore', 'crown']) } },
    },
  },
  {
    id: 'child',
    title: 'Child, mixed dentition, caries in the primary molars (paediatric)',
    kinds: ['retracted', 'occlusalLower', 'pano', 'smile'],
    phases: ['before', 'after'],
    input: {
      look: { dentition: 'mixed', whiteness: { before: 0.62 }, seed: 3 },
      chart: { teeth: { '75': T(['caries.deep', 'pulp']), '85': T(['caries']), '74': T(['restoration.composite']), '65': T(['caries']), '16': T(['enamelDefect']) } },
      plan: { teeth: { '75': P(['pulpotomy', 'ssc']), '85': P(['restoration']), '65': P(['restoration']), '16': P(['sealant']) } },
    },
  },
  {
    id: 'rehab',
    title: 'Worn dentition, bruxism, crowns and veneers (full-mouth rehabilitation)',
    kinds: ['smile', 'retracted', 'occlusalUpper', 'pano'],
    phases: ['before', 'after'],
    input: {
      look: { wear: { before: 0.8, after: 0 }, whiteness: { before: 0.32, after: 0.7 }, calculus: { before: 0.2, after: 0 }, appliance: { before: 'none', after: 'splint' }, seed: 9 },
      chart: { teeth: { '11': T(['wear', 'fractured']), '21': T(['wear']), '12': T(['wear']), '22': T(['wear']), '13': T(['wear']), '23': T(['wear']), '16': T(['wear', 'restoration.amalgam']), '26': T(['wear', 'caries']), '46': T(['crown']), '36': T(['missing']) } },
      plan: { teeth: { '11': P(['veneer']), '21': P(['veneer']), '12': P(['veneer']), '22': P(['veneer']), '13': P(['veneer']), '23': P(['veneer']), '16': P(['crown']), '26': P(['crown']), '36': P(['implant']) } },
    },
  },
  {
    id: 'perio',
    title: 'Inflamed gums, calculus, recession (periodontics)',
    kinds: ['smile', 'retracted', 'occlusalLower', 'pano'],
    phases: ['before', 'after'],
    input: {
      look: { gingiva: { before: 'inflamed', after: 'healthy' }, calculus: { before: 0.85, after: 0 }, whiteness: { before: 0.42, after: 0.5 }, seed: 6 },
      chart: { teeth: { '31': T(['periodontal', 'mobile']), '41': T(['periodontal', 'mobile']), '36': T(['periodontal']), '46': T(['periodontal']), '16': T(['periodontal']), '26': T(['periodontal']), '21': T(['recession']), '11': T(['recession']) } },
      plan: { teeth: { '31': P(['scaling']), '41': P(['scaling']), '36': P(['perioSurgery']), '46': P(['perioSurgery']), '16': P(['scaling']), '26': P(['scaling']) } },
    },
  },
  {
    id: 'cosmetic',
    title: 'Discoloured smile, fractured and mottled front teeth (cosmetic)',
    kinds: ['smile', 'retracted'],
    phases: ['before', 'after'],
    input: {
      look: { whiteness: { before: 0.12, after: 0.92 }, seed: 2 },
      chart: { teeth: { '11': T(['discoloured', 'fractured']), '21': T(['discoloured', 'enamelDefect']), '12': T(['discoloured']), '22': T(['discoloured']) } },
      plan: { teeth: { '11': P(['veneer']), '21': P(['veneer']), '12': P(['whitening']), '22': P(['whitening']), '13': P(['whitening']), '23': P(['whitening']) } },
    },
  },
  {
    id: 'classIII',
    title: 'Class III skeleton, concave profile, aligners (orthodontics)',
    kinds: ['ceph', 'profile', 'lateralLeft', 'retracted'],
    phases: ['before', 'after'],
    input: {
      look: {
        crowding: { before: 0.3, after: 0 },
        overjet: { before: -1, after: 2 },
        overbite: { before: 1, after: 2 },
        molarClass: 3,
        appliance: { before: 'none', after: 'aligner' },
        ceph: { sna: 79, snb: 83, u1sn: 100, impa: 86, sngogn: 28, airway: 13 },
        cephChange: { after: { u1sn: 104, impa: 90 } },
        face: { profile: 'concave', mandible: 'prognathic' },
        seed: 10,
      },
      chart: { teeth: {} },
      plan: { teeth: { '11': P(['orthoMove']), '21': P(['orthoMove']) } },
    },
  },
  {
    id: 'medicine',
    title: 'White lacy pattern on the cheek, an ulcer on the tongue, a red patch on the palate (oral medicine)',
    kinds: ['lesion'],
    phases: ['before', 'after'],
    input: { look: { lesion: { kind: 'whiteNet', site: 'buccal', size: 16 }, seed: 5 }, chart: { teeth: {} }, plan: { teeth: {} } },
  },
];

export const EXTRA_LESIONS: Story[] = [
  { id: 'ulcer', title: 'Ulcer on the tongue', kinds: ['lesion'], phases: ['before', 'after'], input: { look: { lesion: { kind: 'ulcer', site: 'tongue', size: 9 }, seed: 6 }, chart: { teeth: {} }, plan: { teeth: {} } } },
  { id: 'red', title: 'Red patch on the palate', kinds: ['lesion'], phases: ['before', 'after'], input: { look: { lesion: { kind: 'redPatch', site: 'palate', size: 12 }, seed: 7 }, chart: { teeth: {} }, plan: { teeth: {} } } },
  { id: 'plaque', title: 'White plaque on the gum', kinds: ['lesion'], phases: ['before', 'after'], input: { look: { lesion: { kind: 'whitePlaque', site: 'gingiva', size: 14 }, seed: 8 }, chart: { teeth: {} }, plan: { teeth: {} } } },
];

export interface SheetOptions {
  lang?: ArtLang;
  /** Only these story ids (default all). */
  only?: string[];
  /** Cards per row. */
  cols?: number;
  /** Width of one card in px. */
  cardW?: number;
}

export function buildSheet(o: SheetOptions = {}): string {
  const lang = o.lang ?? 'en';
  const cols = o.cols ?? 4;
  const cardW = o.cardW ?? 440;
  const stories = [...STORIES, ...EXTRA_LESIONS].filter((s) => !o.only || o.only.includes(s.id));
  let n = 0;
  const sections = stories
    .map((st) => {
      const cards = st.kinds
        .flatMap((k) =>
          st.phases.map((ph) => {
            const d = drawing(k, ph, st.input, lang);
            const id = `d${n++}`;
            return `<figure class="card"><div class="pic" style="aspect-ratio:${d.w}/${d.h}">${scopeIds(d.svg, id)}</div><figcaption><b>${k}</b> · ${ph} <span>${(d.svg.length / 1024).toFixed(0)} KB</span></figcaption></figure>`;
          }),
        )
        .join('');
      return `<section><h2>${st.title}</h2><div class="grid">${cards}</div></section>`;
    })
    .join('');
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  return `<!doctype html><html lang="${lang}" dir="${dir}"><head><meta charset="utf-8"><title>Sample case illustrations (${lang})</title><style>
body{margin:0;padding:24px;background:#f4f2ee;font-family:system-ui,'Segoe UI',Arial,sans-serif;color:#2a2f36;width:${cols * (cardW + 18) + 48}px}
h1{font-size:26px;margin:0 0 6px}p.s{margin:0 0 20px;color:#5d6672;font-size:15px}
h2{font-size:19px;margin:30px 0 12px;padding-top:10px;border-top:2px solid #d9d4cb}
.grid{display:grid;grid-template-columns:repeat(${cols},${cardW}px);gap:16px;align-items:start}
.card{margin:0;background:#fff;border-radius:12px;padding:8px;box-shadow:0 1px 3px #0002}
.pic svg{display:block;width:100%;height:auto}figcaption{font-size:14px;padding:6px 4px 2px;color:#444}figcaption span{float:inline-end;color:#999;font-size:12px}
</style></head><body><h1>Sample case illustrations (${lang === 'ar' ? 'Arabic mark' : 'English mark'})</h1><p class="s">Every drawing is built in code from a tooth chart, a plan and a mouth look. Same chart, same picture.</p>${sections}</body></html>`;
}
