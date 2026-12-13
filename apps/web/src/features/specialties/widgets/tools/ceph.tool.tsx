/**
 * Cephalometric analysis (`ceph`): the measurements of a lateral cephalogram with the norms of the named analyses (adult values).
 * Every number and sentence is here, with its source, so the owner reviews it in docs/clinical-norms.md.
 */
import { schemaTool, type ClinicalTool } from '../tool';
import { pagesBySet } from './setPages';
import { describeSections } from '../normsKit';
import { CEPH_STANDARD, CEPH_SECTIONS, CEPH_SCHEMA } from './cephSchema';
export * from './cephSchema';





/** The slides: the Steiner / Tweed / other rows the table always had on the first slide, then one slide for each further analysis in use. */
export const cephPages = pagesBySet(['steiner', 'tweed', 'extras']);

export const tool: ClinicalTool = schemaTool({
  schema: CEPH_SCHEMA,
  pages: cephPages,
  // the schema form with a "read values from a tracing" action on top
  editor: () => import('../CephEditor').then((m) => ({ default: m.CephEditor })),
  norms: {
    title: 'Cephalometric analysis (`ceph`)',
    order: 10,
    intro: `Cephalometric standard: ${CEPH_STANDARD.en}. Analyses the dentist can switch on: Steiner, Tweed and “other measurements” (on by default, so older cases look the same), McNamara, Ricketts, Downs, Jarabak.`,
    rows: describeSections('ceph', CEPH_SECTIONS),
    confirm: [
      { item: 'Spread of LAFH, U1–SN and the interincisal angle', question: 'The 55 % lower face height, 103° ± 6 and 131° ± 6 are the commonly taught values but their spreads are approximate. Agree?' },
      { item: 'Steiner spreads', question: 'SNA, SNB, ANB and SND have ± 2 in the tabulations. For U1–NA (22°, 4 mm) and L1–NB (25°, 4 mm) Steiner gave single values; the ± 2 used here is the spread tabulated by bceph.com. Occlusal plane to SN (14°) has no spread, so it is recorded but not graded. Agree?' },
      { item: 'SN–MP is the Steiner GoGn–SN', question: 'The existing SN–MP entry (32° ± 5) is used for Steiner’s GoGn–SN angle (32°). The two planes differ by a degree or two. Keep one entry?' },
      { item: 'Tweed FMIA 65° ± 5', question: 'FMIA is worked out as 180° − FMA − IMPA and compared with 65° ± 5. Tweed also gave 68° as the aim for FMA 25° ± 4. Keep 65°?' },
      { item: 'McNamara sex norms', question: 'Adult norms by sex are from McNamara 1984 (Co–A 99.8 / 91.0, Co–Gn 134.3 / 120.2, ANS–Me 74.6 / 66.7 mm and so on, male / female). The paper itself could not be opened: the values are as tabulated in a 2014 paper. When sex or age (under 18) is missing, the app uses the average of the two means with the larger spread (our approximation, labelled “general norm”). Agree?' },
      { item: 'Ricketts age rule', question: 'Facial depth is 87° ± 3 at 9 years, plus 0.33° a year; convexity is 2 mm ± 2 at 9 years, minus 0.2 mm a year; both stop changing at 18. The yearly rates were found in secondary sources only. Agree?' },
      { item: 'Ricketts facial axis and lower face height', question: 'Facial axis 90° ± 3.5 and lower face height angle 47° ± 4 (secondary sources). Agree?' },
      { item: 'Shared measurements keep one norm', question: 'FMA (Tweed 25° ± 3) is also the mandibular plane of Downs, Ricketts and McNamara, whose own means differ (22°, 26°). IMPA and the interincisal angle are shared the same way. Keep one norm per measurement?' },
      { item: 'Downs ranges', question: 'Downs’ ranges are the lowest to highest of 20 adolescents (convexity −8.5 to 10, A–B plane −9 to 0, Y-axis 53 to 66, occlusal plane 1.5 to 14, lower incisor to occlusal plane 3.5 to 20). A–B plane mean is −4.6° in some tabulations and −4.8° in others. Upper incisor to A–Pog could not be verified and has no norm. Agree?' },
      { item: 'Jarabak values', question: 'Saddle 123° ± 5, articular 143° ± 6, gonial 130° ± 7, sum 396° ± 6, S–Go/N–Me 62–65 %. Some tabulations give 128° and 394°. Which do you use?' },
      { item: 'Growth stage (CVM)', question: 'The six stages are described in our own words from Baccetti et al. 2005 (CS1–CS2 pre-pubertal, CS3–CS4 pubertal, CS5–CS6 post-pubertal, with the timing of the growth peak). Agree?' },
    ],
    notes: {
      wits: 'Jacobson gives 0 ± 2 mm for women and −1 ± 2 mm for men; one value (0 ± 2) is used for both.',
      lafh: 'The 55 % proportion is the commonly taught one; the ± 2 spread is approximate. Please confirm.',
      u1sn: 'Authorities quote 102° to 104°; 103° ± 6 is used (the spread is approximate). Please confirm.',
      interincisal: 'Steiner 131°, Downs 135° (range 130–150.5): 131° is used; the spread is approximate. Please confirm.',
      fma: 'Tweed range 22°–28°; the Steiner SN–MP angle below is the same idea on another plane. Downs, Ricketts and McNamara use the same angle with their own means (about 22°, 26°, 22°); one norm is kept.',
      snmp: 'Also the GoGn–SN angle of Steiner’s analysis (32°).',
      eUpper: 'Ricketts values are for adults; lips sit further back with age, so children read as "protrusive" more easily.',
      eLower: 'Same note as the upper lip.',
      aNperp: 'Male 1.1 ± 2.7, female 0.4 ± 2.3 (adults). The general norm is the average of the two means with the larger spread: our approximation, please confirm.',
      pogNperp: 'Male −0.3 ± 3.8, female −1.8 ± 4.5 (adults). General norm: average of the means, larger spread.',
      coA: 'Male 99.8 ± 6.0, female 91.0 ± 4.3 (adults). General norm: average of the means, larger spread.',
      coGn: 'Male 134.3 ± 6.8, female 120.2 ± 5.3 (adults). General norm: average of the means, larger spread.',
      mmDiff: 'Male 34.5 ± 4.0, female 29.2 ± 3.3 (adults). Worked out as Co–Gn minus Co–A when not typed.',
      lafhMm: 'Male 74.6 ± 5.0, female 66.7 ± 4.1 (adults).',
      facialDepth: 'One value for the Ricketts facial depth and the Downs facial angle (FH to N–Pog). The norm follows Ricketts’ age rule.',
      convexityMm: 'Age rule from Ricketts: please confirm the yearly change.',
      fmia: 'Worked out as 180° − FMA − IMPA when not typed.',
      jarabakSum: 'Worked out as saddle + articular + gonial when not typed.',
      jarabakRatio: 'Worked out as S–Go ÷ N–Me × 100 when not typed.',
      occSn: 'Steiner’s 14° has no published spread: the reading is shown without a High or Low word.',
      u1apog: 'Downs’ value could not be verified: shown without a High or Low word.',
      cvm: 'Own-words descriptions of the Baccetti stages; no drawings are used.',
    },
  },
});

