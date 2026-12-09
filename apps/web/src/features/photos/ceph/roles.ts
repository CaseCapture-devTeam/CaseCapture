/**
 * The roles a numeric column of a report table can play, and the header words that name them (English, German, Spanish, Arabic).
 * Pure data and one matcher; used by the table model (table.ts) to bind header words to columns.
 */

export type Role = 'value' | 'norm' | 'sd' | 'dev' | 'range' | 'other';

const VOCAB: [Role, RegExp][] = [
  ['sd', /^(?:std\.?\s*dev\.?|standard\s*deviation|sd|s\.d\.|std\.?\s*abw\.?|standardabweichung|desv\.?\s*est(?:andar)?\.?|desviacion\s*estandar|d\.e\.|ds|σ|الانحراف المعياري)$/],
  ['dev', /^(?:dev(?:iation)?\.?(?:\s*norm)?|diff(?:erence)?\.?|delta|Δ|abweichung|abw\.?|desv\.?|desviacion|diferencia|z[-\s]?score|الفرق|الانحراف)$/],
  ['norm', /^(?:norm(?:al)?|norm\s*value|mean|standard|ref(?:erence)?|average|avg|soll(?:wert)?|normwert|norma|media|promedio|population|ideal|target|مرجع|معيار|الطبيعي|المعدل|المعياري)$/],
  ['value', /^(?:value|measured|measured\s*value|patient|pt|actual|result|results|current|reading|case|ist(?:wert)?|messwert|valor|medida|resultado|paciente|القيمة|المريض|المقاس|النتيجة)$/],
  ['range', /^(?:range|min|max|min\s*[-/]\s*max|normal\s*range|bereich|rango)$/],
];

const clean = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[()[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * The role a header phrase names, or null. The whole phrase is tried first ("std dev" is a spread, "dev norm" a deviation), then its
 * words from left to right ("mean ± sd": the norm column, whose spread is printed in the same cell).
 */
export function roleOfHeader(phrase: string, extra?: Partial<Record<Role, string[]>>): Role | null {
  const p = clean(phrase);
  if (!p) return null;
  const tryOne = (s: string): Role | null => {
    for (const [role, re] of VOCAB) if (re.test(s)) return role;
    for (const [role, words] of Object.entries(extra ?? {})) if ((words ?? []).includes(s)) return role as Role;
    return null;
  };
  const whole = tryOne(p);
  if (whole) return whole;
  for (const w of p.split(/[\s±/]+/)) {
    const r = w ? tryOne(w) : null;
    if (r) return r;
  }
  return null;
}
