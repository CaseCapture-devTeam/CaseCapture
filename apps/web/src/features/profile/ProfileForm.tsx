import { useTranslation } from 'react-i18next';
import { CLINIC_TYPES, CITY_MAX, GOVERNORATES } from '@casecapture/shared';
import { Checkbox, Field, Input, cx, inputCls } from '@/ui/primitives';
import { SPECIALTY_IDS, specialtyLabel } from '@/features/admin/labels';
import type { ProfileForm as Form } from './profileLogic';

/** The five questions, as fields. Shared by the first-time dialog and Settings → Account. */
export function ProfileFields({ form, onChange, errors = {}, idPrefix = 'pf' }: { form: Form; onChange: (patch: Partial<Form>) => void; errors?: Record<string, string>; idPrefix?: string }) {
  const { t, i18n } = useTranslation();
  const selectCls = cx(inputCls, 'h-12 appearance-auto py-0');
  return (
    <div className="flex flex-col gap-4">
      <Field label={t('profile.governorate')} htmlFor={`${idPrefix}-gov`}>
        <select id={`${idPrefix}-gov`} value={form.governorate} onChange={(e) => onChange({ governorate: e.target.value as Form['governorate'] })} className={selectCls}>
          <option value="">{t('profile.choose')}</option>
          {GOVERNORATES.map((g) => (
            <option key={g} value={g}>
              {t(`profile.governorates.${g}`)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('profile.city')} htmlFor={`${idPrefix}-city`} hint={t('profile.cityHint')}>
        <Input id={`${idPrefix}-city`} value={form.city} maxLength={CITY_MAX} onChange={(e) => onChange({ city: e.target.value })} className={cx('h-12', errors.city && '!border-danger')} autoComplete="address-level2" />
      </Field>
      <Field label={t('profile.specialty')} htmlFor={`${idPrefix}-spec`}>
        <select id={`${idPrefix}-spec`} value={form.mainSpecialty} onChange={(e) => onChange({ mainSpecialty: e.target.value })} className={selectCls}>
          <option value="">{t('profile.choose')}</option>
          {SPECIALTY_IDS.map((id) => (
            <option key={id} value={id}>
              {specialtyLabel(id, i18n.language)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('profile.clinicType')} htmlFor={`${idPrefix}-clinic`}>
        <select id={`${idPrefix}-clinic`} value={form.clinicType} onChange={(e) => onChange({ clinicType: e.target.value as Form['clinicType'] })} className={selectCls}>
          <option value="">{t('profile.choose')}</option>
          {CLINIC_TYPES.map((c) => (
            <option key={c} value={c}>
              {t(`profile.clinicTypes.${c}`)}
            </option>
          ))}
        </select>
      </Field>
      <div className="rounded-xl bg-surface-2 p-3.5">
        <Checkbox checked={form.marketingOptIn} onChange={(v) => onChange({ marketingOptIn: v })}>
          {t('profile.marketing')}
        </Checkbox>
        <p className="mt-1 ps-7 text-[12.5px] leading-snug text-ink-3">{t('profile.marketingHint')}</p>
      </div>
    </div>
  );
}
