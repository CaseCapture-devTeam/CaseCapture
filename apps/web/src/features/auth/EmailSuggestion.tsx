import { Trans } from 'react-i18next';
import { Mail } from 'lucide-react';

/**
 * "Did you mean name@gmail.com?" under an e-mail field. One tap applies it; ignoring it costs nothing (the form never waits for it).
 * `suggestion` comes from `suggestEmailDomain` and is the whole corrected address.
 */
export function EmailSuggestion({ suggestion, onApply }: { suggestion: string; onApply: (email: string) => void }) {
  return (
    <div aria-live="polite">
      <button
        type="button"
        onClick={() => onApply(suggestion)}
        data-testid="email-suggestion"
        className="-ms-1 inline-flex min-h-11 w-full items-center gap-2 rounded-[10px] px-1 text-start text-[13.5px] font-medium text-accent-text transition-colors duration-150 hover:bg-accent-soft focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/40"
      >
        <Mail className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 break-words">
          <Trans i18nKey="emailChange.didYouMean" values={{ email: suggestion }} components={{ b: <b dir="ltr" className="font-bold" /> }} />
        </span>
      </button>
    </div>
  );
}
