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
  };
}

const hoursOf = (text: string): number | null => (/^\d{1,3}$/.test(text.trim()) ? Number(text.trim()) : null);

/** Field -> error code (empty = fine to save). */
export function paymentsAutoProblems(f: PaymentsAutoForm): Record<string, string> {
  const out: Record<string, string> = {};
  if (f.holdOn && (f.holdAbove === null || f.holdAbove <= 0)) out.holdAbove = 'limit_invalid';
  if (f.capOn && (f.dailyCap === null || f.dailyCap <= 0)) out.dailyCap = 'limit_invalid';
  const h = hoursOf(f.recentHours);
  if (h === null || h < 1 || h > 168) out.recentHours = 'hours_invalid';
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
  };
}
