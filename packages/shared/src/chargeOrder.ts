export type ChargeSource = 'trial' | 'plan' | 'bonus' | 'wallet';

export interface ChargeOrderInput {
  isTrial: boolean;
  trialLimit: number;
  trialUsed: number;
  monthlyLimit: number | null;
  usedThisPeriod: number;
  periodEnd: number;
  bonusRemaining: number;
  walletBalance: number;
  pricePerCase: number;
  pendingLocal?: number;
  now?: number;
}

export interface ChargeOrderResult {
  source: ChargeSource | null;
  charged: number;
  reason?: 'trial_exhausted' | 'limit_reached';
}

/**
 * One shared description of the charge order used by both the device preview and the
 * server's TypeScript reference implementation. The server's atomic SQL follows the
 * same order; see apps/api/src/services/quota.ts and its contract tests.
 */
export function selectCharge(input: ChargeOrderInput): ChargeOrderResult {
  const now = input.now ?? 0;
  const pendingLocal = Math.max(0, input.pendingLocal ?? 0);
  let trial = input.isTrial ? Math.max(0, input.trialLimit - input.trialUsed) : 0;
  let plan =
    input.isTrial
      ? 0
      : input.monthlyLimit === null
        ? Number.POSITIVE_INFINITY
        : Math.max(0, input.monthlyLimit - (now > input.periodEnd ? 0 : input.usedThisPeriod));
  let bonus = input.isTrial ? 0 : input.bonusRemaining;
  let wallet = input.walletBalance;

  const step = (): ChargeSource | null => {
    if (trial > 0) {
      trial -= 1;
      return 'trial';
    }
    if (plan > 0) {
      plan -= 1;
      return 'plan';
    }
    if (bonus > 0) {
      bonus -= 1;
      return 'bonus';
    }
    if (input.pricePerCase > 0 && wallet >= input.pricePerCase) {
      wallet -= input.pricePerCase;
      return 'wallet';
    }
    return null;
  };

  for (let i = 0; i < pendingLocal; i++) step();
  const source = step();
  if (source) {
    return { source, charged: source === 'wallet' ? input.pricePerCase : 0 };
  }
  return {
    source: null,
    charged: 0,
    reason: input.isTrial ? 'trial_exhausted' : 'limit_reached',
  };
}
