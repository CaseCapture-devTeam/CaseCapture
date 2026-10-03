import { describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { auditActionLabel, endedReasonLabel } from './labels';

describe('the owner console explains why a period started or ended', () => {
  const t = i18n.t.bind(i18n);
  it('a paid renewal that started by itself has a plain name in the audit log and the ended-because column (EN and AR)', async () => {
    expect(auditActionLabel(t, 'subscription.queued_started')).toBe('Paid renewal started early (cases used up)');
    expect(endedReasonLabel(t, 'renewed_early')).toBe('Cases used up, a paid renewal started early');
    await i18n.changeLanguage('ar');
    expect(auditActionLabel(i18n.t.bind(i18n), 'subscription.queued_started')).toBe('بدأ تجديد مدفوع مبكرًا (انتهت الحالات)');
    expect(endedReasonLabel(i18n.t.bind(i18n), 'renewed_early')).toBe('انتهت الحالات وبدأ تجديد مدفوع مبكرًا');
    await i18n.changeLanguage('en');
  });
  it('no reason shows a dash; an unknown code shows as it is', () => {
    expect(endedReasonLabel(t, null)).toBe('—');
    expect(endedReasonLabel(t, 'something_new')).toBe('something_new');
  });
});
