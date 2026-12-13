/** `16:30` as the patient reads a time: "4:30 pm" in English, "4:30 م" in Arabic (Western digits, like the rest of the page). Null-safe: anything that is not `HH:MM` gives the text back unchanged. */
export function formatTimeLabel(time: string, lang: 'en' | 'ar'): string {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!m) return time;
  const h = Number(m[1]);
  const minutes = m[2]!;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  if (lang === 'ar') return `${h12}:${minutes} ${h >= 12 ? 'م' : 'ص'}`;
  return `${h12}:${minutes} ${h >= 12 ? 'pm' : 'am'}`;
}
