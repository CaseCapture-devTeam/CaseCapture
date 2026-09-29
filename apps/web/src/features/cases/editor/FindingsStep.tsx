import { useTranslation } from 'react-i18next';
import { Flag } from 'lucide-react';
import { useEditor, getSpecialty } from '@/app/stores';
import { caseValues } from '@/features/learning/engine';
import { Card, SectionTitle, cx } from '@/ui/primitives';
import { ChipInput, type ChipValue } from '@/ui/ChipInput';

export function FindingsStep() {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const field = `${c.specialty}|findings`;
  const values: ChipValue[] = c.findings.map((f) => ({ text: f.text, hl: false }));

  const onChange = (next: ChipValue[]) => {
    useEditor.getState().update((d) => {
      const old = d.findings;
      d.findings = next.map((v) => ({ text: v.text, flag: old.find((f) => f.text === v.text)?.flag ?? false }));
    });
  };

  const toggleFlag = (i: number) => {
    useEditor.getState().update((d) => {
      if (d.findings[i]) d.findings[i] = { ...d.findings[i], flag: !d.findings[i].flag };
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <SectionTitle title={t('steps.findings')} subtitle={t('findings.subtitle')} />
      <Card className="p-4 sm:p-5">
        <ChipInput
          field={field}
          presets={sp.findings}
          values={values}
          onChange={onChange}
          context={caseValues(c)}
          placeholder={t('findings.placeholder')}
          chipTone={(v) => (c.findings.find((f) => f.text === v.text)?.flag ? 'flag' : 'default')}
          renderChipExtra={(_v, i) => {
            const flagged = !!c.findings[i]?.flag;
            return (
              <button
                type="button"
                aria-label={t('findings.flag')}
                aria-pressed={flagged}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleFlag(i);
                }}
                className={cx('grid size-6 place-items-center rounded-full transition-colors duration-150', flagged ? 'text-danger' : 'opacity-70 hover:opacity-100')}
              >
                <Flag className="size-3.5" fill={flagged ? 'currentColor' : 'none'} />
              </button>
            );
          }}
        />
        {c.findings.length === 0 && <p className="mt-2 text-[12.5px] text-ink-3">{t('findings.empty')}</p>}
      </Card>
    </div>
  );
}
