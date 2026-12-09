import type { TFunction } from 'i18next';
import type { AUTO_CHECKS } from '@casecapture/shared';
import { toMs, undoLeftMs, type AutoDecision, type RechargeFields } from '@/features/billing/autoDecision';
import { formatEgp } from './format';

/**
 * How the console talks about the automatic decision on a payment request: one label per row (Auto / For you / Suspicious, or
 * Would approve / Would hold in a dry run, Manual when this method's automatic approval is off), the failed checks in plain words, and the time left to undo. Pure: no React.
 */

export type AutoCheckId = (typeof AUTO_CHECKS)[number];
export type AutoLabelKind = 'auto' | 'for_you' | 'suspicious' | 'would_approve' | 'would_hold' | 'manual' | 'not_read';
export interface AutoLabel {
  kind: AutoLabelKind;
  tone: 'ok' | 'warn' | 'danger' | 'neutral';
  /** The checks that failed, in the order the server listed them. */
  failed: AutoCheckId[];
}

/** A failed one of these says the payment may be a copy, an edited picture or a forgery, not just a mismatch the owner can sort out. */
const SUSPICIOUS: readonly AutoCheckId[] = ['ref_unused', 'image_unique', 'unedited'];

export const failedChecks = (auto: AutoDecision | null | undefined): AutoCheckId[] => (auto?.checks ?? []).filter((c) => !c.ok).map((c) => c.id);

/** The label of a row, or null when the system made no decision at all (an older request, or a typed one). A method whose automatic approval is off is still labelled "manual", with its checks. */
export function autoLabelOf(r: Pick<RechargeFields, 'auto' | 'read' | 'ai'>): AutoLabel | null {
  const a = r.auto;
  if (!a) return null;
  // A failed read means none of the check reasons are real; the receipt simply was not read.
  if (r.ai?.ok === false) return { kind: 'not_read', tone: 'neutral', failed: [] };
  const failed = failedChecks(a);
  if (a.mode === 'off') return { kind: 'manual', tone: 'neutral', failed };
  if (a.mode === 'dry_run') return a.outcome === 'approve' ? { kind: 'would_approve', tone: 'neutral', failed } : { kind: 'would_hold', tone: 'neutral', failed };
  if (a.outcome === 'approve') return { kind: 'auto', tone: 'ok', failed };
  return failed.some((id) => SUSPICIOUS.includes(id)) ? { kind: 'suspicious', tone: 'danger', failed } : { kind: 'for_you', tone: 'warn', failed };
}

/** Why it was held, in a few plain words each ("amount read EGP 50 ≠ EGP 500", "first payment"). */
function reasonTexts(t: TFunction, r: Pick<RechargeFields, 'auto' | 'read'> & { amount: number }, lang: string): string[] {
  return failedChecks(r.auto).map((id) => {
    if (id === 'amount' && r.read?.amount !== undefined) return t('console.payAuto.amountRead', { read: formatEgp(r.read.amount, lang), asked: formatEgp(r.amount, lang) });
    return t(`console.payAuto.check.${id}.short`);
  });
}

/** The sub-line under the label. */
export function autoSubLine(t: TFunction, r: Pick<RechargeFields, 'auto' | 'read' | 'ai' | 'autoApprovedAt'> & { amount: number }, lang: string, now = Date.now()): string {
  const label = autoLabelOf(r);
  if (!label) return '';
  const sep = t('console.payAuto.reasonSep');
  const reasons = reasonTexts(t, r, lang).join(sep);
  switch (label.kind) {
    case 'auto': {
      const at = toMs(r.autoApprovedAt) ?? r.auto?.at ?? null;
      return t('console.payAuto.subApproved', { when: at === null ? '—' : agoText(at, lang, now) });
    }
    case 'manual':
      return reasons ? t('console.payAuto.subManualHeld', { reasons }) : t('console.payAuto.subManual');
    case 'would_approve':
      return t('console.payAuto.subDryApprove');
    case 'would_hold':
      return t('console.payAuto.subDryHold', { reasons });
    case 'not_read':
      return t('console.payAuto.subNotRead');
    default:
      return t('console.payAuto.subHeld', { reasons });
  }
}

const locale = (lang: string) => (lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB');

/** "2 minutes ago", in the language in use. */
export function agoText(at: number, lang: string, now = Date.now()): string {
  const rtf = new Intl.RelativeTimeFormat(locale(lang), { numeric: 'auto' });
  const diff = at - now;
  const mins = Math.round(diff / 60_000);
  if (Math.abs(mins) < 60) return rtf.format(mins, 'minute');
  const hours = Math.round(diff / 3_600_000);
  if (Math.abs(hours) < 48) return rtf.format(hours, 'hour');
  return rtf.format(Math.round(diff / 86_400_000), 'day');
}

/** "2 days" / "5 hours" / "12 minutes": the biggest whole unit of the time left (at least one minute). */
export function remainingText(ms: number, lang: string): string {
  const fmt = (n: number, unit: 'day' | 'hour' | 'minute') => new Intl.NumberFormat(locale(lang), { style: 'unit', unit, unitDisplay: 'long' }).format(n);
  if (ms >= 86_400_000) return fmt(Math.floor(ms / 86_400_000), 'day');
  if (ms >= 3_600_000) return fmt(Math.floor(ms / 3_600_000), 'hour');
  return fmt(Math.max(1, Math.floor(ms / 60_000)), 'minute');
}

/** Can the owner still undo this automatic approval? (It is approved, and the server's undo window is still open.) */
export const canUndoAuto = (r: Pick<RechargeFields, 'undoUntil'> & { status: string }, now = Date.now()): boolean => r.status === 'approved' && undoLeftMs(r, now) > 0;
