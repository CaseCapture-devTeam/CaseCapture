/** The numbers of a periodontal chart: sites probed, bleeding, pockets, deepest site, mobility and furcation. Pure and tested. */
import { localUnit, type Lang } from '../schema';
import { PERIO_NORMS } from '../norms.perio';
import { SITES, siteName, type PerioChartData, type SiteIndex } from './model';
import { isUpper } from '../teeth/numbering';

export interface DeepestSite {
  tooth: string;
  site: SiteIndex;
  pd: number;
}

export interface PerioSummary {
  /** Teeth the chart counts: the permanent teeth that are present (and third molars when they are on the chart). */
  teeth: number;
  /** Teeth with at least one probing depth. */
  teethProbed: number;
  sitesProbed: number;
  /** Bleeding sites, counted only among the probed ones. */
  sitesBop: number;
  /** Shares of the probed sites (percent, two decimals); null before anything is probed. */
  bopPct: number | null;
  sites4: number;
  sites6: number;
  pct4: number | null;
  pct6: number | null;
  meanPd: number | null;
  deepest: DeepestSite | null;
  /** Teeth with at least one site of 4 mm or more / 6 mm or more, in chart order. */
  teethPocket4: string[];
  teethPocket6: string[];
  mobility: { tooth: string; grade: number }[];
  furcation: { tooth: string; degree: number }[];
  plaqueTeeth: number;
  /**
   * Full-mouth plaque score: teeth marked with plaque as a share of the teeth on the chart (percent, two decimals; one mark per tooth,
   * a simplification of O'Leary's per-surface record). null while no tooth is marked: nothing marked cannot be told from "not assessed".
   * It is PRINTED only when the dentist confirms plaque was assessed for the whole mouth (`plaqueWholeMouth`); otherwise the table shows the count of marked teeth.
   */
  plaquePct: number | null;
  /** Teeth with a recession of 1 mm or more on either side. */
  recessionTeeth: number;
}

/** A percentage with two decimals, from whole numbers (so 3 of 30 is exactly 10, never 10.000000000000002). */
export const pct = (n: number, of: number): number | null => (of > 0 ? Math.round((n * 10000) / of) / 100 : null);

export function summarizePerio(data: PerioChartData, teeth: readonly string[]): PerioSummary {
  let sitesProbed = 0;
  let sitesBop = 0;
  let sites4 = 0;
  let sites6 = 0;
  let sum = 0;
  let deepest: DeepestSite | null = null;
  const teethPocket4: string[] = [];
  const teethPocket6: string[] = [];
  const mobility: PerioSummary['mobility'] = [];
  const furcation: PerioSummary['furcation'] = [];
  let teethProbed = 0;
  let plaqueTeeth = 0;
  let recessionTeeth = 0;

  for (const fdi of teeth) {
    const t = data.teeth[fdi];
    if (!t) continue;
    let probed = 0;
    let has4 = false;
    let has6 = false;
    for (const s of SITES) {
      const pd = t.pd[s];
      if (pd === null) continue;
      probed++;
      sitesProbed++;
      sum += pd;
      if (t.bop.includes(s)) sitesBop++;
      if (pd >= PERIO_NORMS.pd.watch) {
        sites4++;
        has4 = true;
      }
      if (pd >= PERIO_NORMS.pd.deep) {
        sites6++;
        has6 = true;
      }
      if (!deepest || pd > deepest.pd) deepest = { tooth: fdi, site: s, pd };
    }
    if (probed) teethProbed++;
    if (has4) teethPocket4.push(fdi);
    if (has6) teethPocket6.push(fdi);
    if ((t.mob ?? 0) > 0) mobility.push({ tooth: fdi, grade: t.mob! });
    if ((t.fur ?? 0) > 0) furcation.push({ tooth: fdi, degree: t.fur! });
    if (t.plaque) plaqueTeeth++;
    if ((t.recB ?? 0) > 0 || (t.recL ?? 0) > 0) recessionTeeth++;
  }

  return {
    teeth: teeth.length,
    teethProbed,
    sitesProbed,
    sitesBop,
    bopPct: pct(sitesBop, sitesProbed),
    sites4,
    sites6,
    pct4: pct(sites4, sitesProbed),
    pct6: pct(sites6, sitesProbed),
    meanPd: sitesProbed ? Math.round((sum / sitesProbed) * 10) / 10 : null,
    deepest,
    teethPocket4,
    teethPocket6,
    mobility,
    furcation,
    plaqueTeeth,
    plaquePct: plaqueTeeth > 0 ? pct(plaqueTeeth, teeth.length) : null,
    recessionTeeth,
  };
}

/** "16 DB · 7 mm": where the deepest site is, for a sentence or a table cell (`numbered` turns a tooth number into the chart's system). */
export function deepestText(d: DeepestSite, numbered: (fdi: string) => string, lang: Lang = 'en'): string {
  return `${numbered(d.tooth)} ${siteName(d.site, isUpper(d.tooth))} · ${d.pd} ${localUnit('mm', lang)}`;
}
