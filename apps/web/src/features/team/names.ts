/** "Dr Sara Adel" / "د. سارة": a colleague's name with the title said once (a name that already starts with one is left as it is). */
export function drName(name: string, lang: string): string {
  const n = name.trim();
  if (!n) return '';
  if (lang === 'ar') return /^(د\.|د\s|دكتور|الدكتور|دكتورة|الدكتورة)/.test(n) ? n : `د. ${n}`;
  return /^dr\.?(\s|$)/i.test(n) ? n : `Dr ${n}`;
}
