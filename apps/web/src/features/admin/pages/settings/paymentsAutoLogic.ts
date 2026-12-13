import type { PaymentsAutoSettings } from '@/features/billing/autoDecision';

/**
 * The form behind Settings -> Payments -> "Recharge without typing". A limit that is switched off is `null` on the server; in the form
 * the switch and the amount are separate, so typing a new amount never loses the switch (and the amount box may be empty for a moment).
 * Amounts are piasters everywhere; the money box shows pounds.
 */
export interface PaymentsAutoForm {
  read: boolean;
  autoInstapay: boolean;
  autoVodafone: boolean;
  dryRun: boolean;
  holdFirst: boolean;
  holdOn: boolean;
  holdAbove: number | null;
  capOn: boolean;
  dailyCap: number | null;
  undoDays: 1 | 3 | 7;
  /** Kept as typed text so an empty or half-typed box does not jump; checked by {@link paymentsAutoProblems}. */
  recentHours: string;
  /** Which AI reads the screenshots. */
  reader: PaymentsAutoSettings['reader'];
  /** Typed text, like `recentHours`. */
  readsPerHour: string;
  /** The daily AI budget in US dollars, typed text ("1", "0.5"). */
  aiDaily: string;
}

export const UNDO_CHOICES = [1, 3, 7] as const;
/** What a limit starts at when the owner switches it on (500 EGP and 1,000 EGP: the owner's own first numbers). */
export const DEFAULT_HOLD_ABOVE = 50_000;
export const DEFAULT_DAILY_CAP = 100_000;

export function toForm(s: PaymentsAutoSettings): PaymentsAutoForm {
  return {
    read: s.read,
    autoInstapay: s.auto.instapay,
    autoVodafone: s.auto.vodafone_cash,
    dryRun: s.dryRun,
    holdFirst: s.holdFirst,
    holdOn: s.holdAbove !== null,
    holdAbove: s.holdAbove,
    capOn: s.dailyCap !== null,
    dailyCap: s.dailyCap,
    undoDays: s.undoDays,
    recentHours: String(s.recentHours),
    reader: s.reader,
    readsPerHour: String(s.readsPerHour),
    aiDaily: centsToDollars(s.aiDailyCapCents),
  };
}

/** 100 cents -> "1", 50 cents -> "0.5", 125 -> "1.25". */
export const centsToDollars = (cents: number): string => String(cents / 100);

/** "1" / "0.5" / "1.25" / "1,5" -> cents; null when it is not an amount of dollars from 0 to 1,000. */
export function dollarsToCents(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(t)) return null;
  const cents = Math.round(Number(t) * 100);
  return cents >= 0 && cents <= 100_000 ? cents : null;
}

const readsOf = (text: string): number | null => (/^\d{1,3}$/.test(text.trim()) ? Number(text.trim()) : null);

const hoursOf = (text: string): number | null => (/^\d{1,3}$/.test(text.trim()) ? Number(text.trim()) : null);

/** Field -> error code (empty = fine to save). */
export function paymentsAutoProblems(f: PaymentsAutoForm): Record<string, string> {
  const out: Record<string, string> = {};
  if (f.holdOn && (f.holdAbove === null || f.holdAbove <= 0)) out.holdAbove = 'limit_invalid';
  if (f.capOn && (f.dailyCap === null || f.dailyCap <= 0)) out.dailyCap = 'limit_invalid';
  const h = hoursOf(f.recentHours);
  if (h === null || h < 1 || h > 168) out.recentHours = 'hours_invalid';
  const reads = readsOf(f.readsPerHour);
  if (reads === null || reads < 1 || reads > 100) out.readsPerHour = 'reads_invalid';
  if (dollarsToCents(f.aiDaily) === null) out.aiDaily = 'budget_invalid';
  return out;
}

/** The body the server takes. Call only when {@link paymentsAutoProblems} is empty. */
export function toSettings(f: PaymentsAutoForm): PaymentsAutoSettings {
  return {
    read: f.read,
    auto: { instapay: f.autoInstapay, vodafone_cash: f.autoVodafone },
    dryRun: f.dryRun,
    holdFirst: f.holdFirst,
    holdAbove: f.holdOn ? f.holdAbove : null,
    dailyCap: f.capOn ? f.dailyCap : null,
    undoDays: f.undoDays,
    recentHours: hoursOf(f.recentHours) ?? 24,
    reader: f.reader,
    readsPerHour: readsOf(f.readsPerHour) ?? 10,
    aiDailyCapCents: dollarsToCents(f.aiDaily) ?? 100,
  };
}
