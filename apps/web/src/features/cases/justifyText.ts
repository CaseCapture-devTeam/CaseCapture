/** The reasons for one point of the plan are stored as one text joined by "; " (the slides and checks already read it as text). */
const REASON_SEP = '; ';
export const splitReasons = (text: string): string[] =>
  text
    .split(/\s*[;؛]\s*/)
    .map((r) => r.trim())
    .filter(Boolean);
export const joinReasons = (reasons: readonly string[]): string => reasons.map((r) => r.trim()).filter(Boolean).join(REASON_SEP);

