import { useTranslation } from 'react-i18next';
import { ArrowLeft, Sparkles } from 'lucide-react';

/** The quiet link under the New case list: "See a sample case first". For a dentist new to CaseCapture and for one who wants to see how a new specialty looks. */
export function SampleLink({ onClick, back }: { onClick: () => void; back?: boolean }) {
  const { t } = useTranslation();
  const Icon = back ? ArrowLeft : Sparkles;
  return (
    <div className="mt-3 flex justify-center border-t border-line pt-3">
      <button
        type="button"
        onClick={onClick}
        data-testid={back ? 'sample-back' : 'sample-link'}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-[14px] font-semibold text-accent-text transition-colors duration-150 hover:bg-accent-soft"
      >
        <Icon className={back ? 'size-4 rtl:rotate-180' : 'size-4'} aria-hidden />
        {back ? t('common.back') : t('sample.newCase.link')}
      </button>
    </div>
  );
}
