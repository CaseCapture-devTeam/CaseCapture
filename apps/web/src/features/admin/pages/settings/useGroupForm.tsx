import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw, Save } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { fieldErrorsOf, saveErrorText } from '../../errors';

/** Deep comparison for plain JSON values (settings drafts). */
export function isSame(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export interface GroupForm<T> {
  draft: T;
  setDraft: (updater: T | ((d: T) => T)) => void;
  dirty: boolean;
  busy: boolean;
  /** Per-field problems from the server, as {path: code} (e.g. 'instapay.ipa'). */
  errors: Record<string, string>;
  formError: string | null;
  submit: () => Promise<void>;
  discard: () => void;
}

/**
 * The state behind one settings group: a draft copy of what the server has, a "dirty" flag, and a save that reports the
 * server's per-field problems. When the saved values (`source`) change from outside, the draft follows unless the person
 * has unsaved edits.
 */
export function useGroupForm<T>(source: T, save: (draft: T) => Promise<T | void>, successMessage: string): GroupForm<T> {
  const { t } = useTranslation();
  const [draft, setDraftState] = useState<T>(source);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const lastSource = useRef(source);

  useEffect(() => {
    // Follow the server's copy only while there is nothing unsaved (or right after a successful save).
    if (!isSame(lastSource.current, source)) {
      setDraftState((d) => (isSame(d, lastSource.current) ? source : d));
      lastSource.current = source;
    }
  }, [source]);

  const dirty = !isSame(draft, source);
  const setDraft = useCallback((u: T | ((d: T) => T)) => setDraftState((d) => (typeof u === 'function' ? (u as (d: T) => T)(d) : u)), []);

  const submit = async () => {
    if (busy || !dirty) return;
    setBusy(true);
    setErrors({});
    setFormError(null);
    try {
      const saved = await save(draft);
      // The server may tidy what was typed (e.g. a phone number): show its version, not ours.
      if (saved !== undefined) setDraftState(saved);
      toast(successMessage, { tone: 'ok' });
    } catch (e) {
      setErrors(fieldErrorsOf(e));
      setFormError(saveErrorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  const discard = () => {
    setDraftState(source);
    setErrors({});
    setFormError(null);
  };

  return { draft, setDraft, dirty, busy, errors, formError, submit, discard };
}

/** Sticky bar at the bottom of a settings form: appears when there are unsaved changes. */
export function SaveBar({ form, disabled }: { form: Pick<GroupForm<unknown>, 'dirty' | 'busy' | 'submit' | 'discard' | 'formError'>; disabled?: boolean }) {
  const { t } = useTranslation();
  if (disabled) return null;
  return (
    <div
      className={`sticky bottom-3 z-[var(--z-sticky)] transition-[opacity,transform] duration-200 ${form.dirty || form.formError ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-2 opacity-0'}`}
      aria-hidden={!form.dirty && !form.formError}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line-strong bg-surface px-4 py-3 shadow-lg" role="region" aria-label={t('console.settings.saveBar')}>
        <p className={`text-[13.5px] font-semibold ${form.formError ? 'text-danger' : 'text-ink-2'}`} role="status" aria-live="polite">
          {form.formError ?? t('console.settings.unsaved')}
        </p>
        <div className="flex gap-2">
          <Button variant="ghost" disabled={form.busy || !form.dirty} icon={<RotateCcw className="size-4" aria-hidden />} onClick={form.discard}>
            {t('console.settings.discard')}
          </Button>
          <Button variant="primary" loading={form.busy} disabled={!form.dirty} icon={<Save className="size-4" aria-hidden />} onClick={() => void form.submit()}>
            {t('common.save')}
          </Button>
        </div>
      </div>
    </div>
  );
}
