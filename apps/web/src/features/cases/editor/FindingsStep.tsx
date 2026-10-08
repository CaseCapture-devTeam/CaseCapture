import { useTranslation } from 'react-i18next';
import { Flag } from 'lucide-react';
import { useEditor, getSpecialty } from '@/app/stores';
import { caseValues } from '@/features/learning/engine';
import { Card, SectionTitle, cx } from '@/ui/primitives';
import { ChipInput, type ChipValue } from '@/ui/ChipInput';

/** `embedded`: part of a bigger page (the Diagnose chapter's "Your diagnosis"): no page title and no card of its own. */
export function FindingsStep({ embedded = false }: { embedded?: boolean }) {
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
      {!embedded && <SectionTitle title={t('steps.findings')} subtitle={t('findings.subtitle')} />}
      <Card className={embedded ? 'rounded-xl border border-line p-3 shadow-none sm:p-4' : 'p-4 sm:p-5'}>
        <ChipInput
          field={field}
          presets={sp.findings}
          label={t('steps.findings')}
          values={values}
          onChange={onChange}
          context={caseValues(c)}
          placeholder={t('findings.placeholder')}
          chipTone={(v) => (c.findings.find((f) => f.text === v.text)?.flag ? 'flag' : 'default')}
          onToggle={toggleFlag}
          isOn={(_v, i) => !!c.findings[i]?.flag}
          toggleLabel={t('findings.flagHint')}
          // in the diagnosis the important findings carry the flag and the others are plain pills; on a page of its own every chip shows its flag (lit or not)
          renderChipExtra={(_v, i) =>
            embedded && !c.findings[i]?.flag ? null : (
              <Flag
                aria-hidden
                className={cx('size-3.5 shrink-0 transition-opacity duration-150', c.findings[i]?.flag ? 'opacity-100' : 'opacity-60')}
                fill={c.findings[i]?.flag ? 'currentColor' : 'none'}
              />
            )
          }
        />
        <p className="mt-2 text-[12.5px] text-ink-3">{t('findings.flagHint')}</p>
        {c.findings.length === 0 && <p className="mt-2 text-[12.5px] text-ink-3">{t('findings.empty')}</p>}
      </Card>
    </div>
  );
}
