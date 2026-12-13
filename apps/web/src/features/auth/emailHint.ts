/**
 * A gentle "Did you mean gmail.com?" for the commonest typing slips in the part of an e-mail after the @. A plain lookup table (no guessing by distance),
 * so a real, unusual domain such as gmx.com or yahoo.co.uk is never "corrected". It only suggests; the sign-up never waits for it or blocks on it.
 */

/** The correct domain -> the misspellings we recognise for it. */
const MISSPELLINGS: Record<string, readonly string[]> = {
  'gmail.com': [
    'gmial.com', 'gamil.com', 'gmai.com', 'gmal.com', 'gmil.com', 'gmaill.com', 'gmeil.com', 'gnail.com', 'gmaul.com', 'gmqil.com', 'gimail.com', 'gemail.com', 'gmail.con',
    'gmail.cm', 'gmail.co', 'gmail.om', 'gmail.comm', 'gmail.vom', 'gmail.xom', 'gmail.coom', 'gmail.ocm', 'gmail.cpm', 'gmail.clm', 'gmail.cim',
  ],
  'hotmail.com': [
    'hotmial.com', 'hotmai.com', 'hotmal.com', 'hotmil.com', 'hotnail.com', 'homail.com', 'hotmaill.com', 'hotmeil.com', 'htmail.com', 'hotmali.com',
    'hotmail.con', 'hotmail.cm', 'hotmail.co', 'hotmail.comm', 'hotmail.om', 'hotmail.vom', 'hotmail.ocm',
  ],
  'outlook.com': [
    'outlok.com', 'outllok.com', 'outloook.com', 'outlock.com', 'outook.com', 'otlook.com', 'oultook.com', 'outloo.com', 'outlookk.com', 'outlokk.com',
    'outlook.con', 'outlook.cm', 'outlook.co', 'outlook.comm', 'outlook.om', 'outlook.vom', 'outlook.ocm',
  ],
  'yahoo.com': [
    'yahooo.com', 'yaho.com', 'yahho.com', 'yhoo.com', 'yaoo.com', 'yahou.com', 'yaahoo.com', 'yahool.com', 'yahoe.com',
    'yahoo.con', 'yahoo.cm', 'yahoo.co', 'yahoo.comm', 'yahoo.om', 'yahoo.vom', 'yahoo.ocm',
  ],
  'icloud.com': [
    'icoud.com', 'iclod.com', 'iclould.com', 'iclound.com', 'icluod.com', 'icloude.com', 'iciloud.com', 'iclaud.com',
    'icloud.con', 'icloud.cm', 'icloud.co', 'icloud.comm', 'icloud.om', 'icloud.vom', 'icloud.ocm',
  ],
};

const CORRECT_DOMAIN: ReadonlyMap<string, string> = new Map(Object.entries(MISSPELLINGS).flatMap(([correct, wrong]) => wrong.map((w): [string, string] => [w, correct])));

/**
 * The whole corrected address ("name@gmail.com") when the part after the @ is a known misspelling, otherwise null (also for anything that is not
 * shaped like an address yet, so nothing shows while the dentist is still typing). The part before the @ is kept exactly as typed.
 */
export function suggestEmailDomain(email: string): string | null {
  const text = email.trim();
  const at = text.indexOf('@');
  if (at < 1 || at !== text.lastIndexOf('@')) return null;
  const correct = CORRECT_DOMAIN.get(text.slice(at + 1).toLowerCase());
  return correct ? `${text.slice(0, at)}@${correct}` : null;
}
