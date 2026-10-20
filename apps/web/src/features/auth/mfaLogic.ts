import { localDay } from '@casecapture/shared';
import { userTimeZone } from '@/lib/dates';
/** Pure rules behind the two-step login screens (no React, no network), so they are easy to test. */

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
export const CODE_LENGTH = 6;

/** What someone typed or pasted into the code box → at most 6 plain digits ("123 456", "١٢٣٤٥٦" and "12-34-56" all work). */
export function normaliseCode(input: string): string {
  return input
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/\D/g, '')
    .slice(0, CODE_LENGTH);
}

export const isCompleteCode = (code: string): boolean => code.length === CODE_LENGTH && /^\d+$/.test(code);

/** A saved recovery code looks like "abcde-fghij"; we only check it is plausible (the server checks it for real). */
export function normaliseRecovery(input: string): string {
  return input.trim().toLowerCase();
}
export const isPlausibleRecovery = (input: string): boolean => input.replace(/[\s-]/g, '').length >= 8 && input.trim().length <= 40;

export type MfaMode = 'code' | 'recovery';

/** The proof to send to the server for the current mode, or null when the box is not filled in properly yet. */
export function proofFor(mode: MfaMode, value: string): { code: string } | { recoveryCode: string } | null {
  if (mode === 'code') {
    const code = normaliseCode(value);
    return isCompleteCode(code) ? { code } : null;
  }
  return isPlausibleRecovery(value) ? { recoveryCode: normaliseRecovery(value) } : null;
}

/** Codes that mean "start again from the password" rather than "try another code". */
export const MFA_RESTART_CODES: readonly string[] = ['invalid_mfa_token'];

/** The text of the .txt file offered next to the recovery codes. */
export function recoveryFileText(codes: readonly string[], account: string, when: Date, lang: 'en' | 'ar'): string {
  const head =
    lang === 'ar'
      ? ['رموز الاسترداد لكيس كابتشر', `الحساب: ${account}`, `تاريخ الإنشاء: ${localDay(when.getTime(), userTimeZone())}`, '', 'كل رمز يعمل مرة واحدة فقط. احفظ الملف في مكان آمن.', '']
      : ['CaseCapture recovery codes', `Account: ${account}`, `Created: ${localDay(when.getTime(), userTimeZone())}`, '', 'Each code works one time only. Keep this file somewhere safe.', ''];
  return [...head, ...codes.map((c, i) => `${String(i + 1).padStart(2, '0')}. ${c}`), ''].join('\n');
}

/**
 * Where the mandatory enrolment screen is:
 *  intro → scan & confirm the first code → save the recovery codes (only after ticking "I saved them" can they leave).
 */
export type EnrolStep = 'scan' | 'codes' | 'done';
export function nextEnrolStep(step: EnrolStep, event: 'enabled' | 'saved'): EnrolStep {
  if (step === 'scan' && event === 'enabled') return 'codes';
  if (step === 'codes' && event === 'saved') return 'done';
  return step;
}
