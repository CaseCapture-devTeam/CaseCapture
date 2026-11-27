import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ImageOff, MessageCircle } from 'lucide-react';
import type { ChatPreviewKind } from '@casecapture/shared';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { useSettings } from '@/app/stores';
import { thumbUrl } from '@/features/photos/thumbUrl';
import { Button, cx } from '@/ui/primitives';
import { ChatPreviewCard } from './ChatPreviewCard';
import { cardOf, previewLangOf, previewWords, usablePreviewPhotos } from './model';
import { renderPreviewJpeg } from './render';

/**
 * "Chat preview": what the dentist sees and decides about the card a chat app shows when this link is pasted into it. A live card (the very picture and words that will be sent), the photo picker
 * (any usable case photo; "No photo" = a branded card), and one plain sentence about what is readable by whom. Controlled: the dialog keeps the pick and sends it with the link.
 * One component for the shared-case dialog and the patient-page dialog (`kind` decides the words).
 */
export function ChatPreviewBlock({
  kind,
  c,
  sp,
  photos,
  showName,
  pick,
  onPick,
  disabled,
  onSave,
  saving,
  hint,
  idPrefix,
}: {
  kind: ChatPreviewKind;
  c: CaseRecord;
  sp: Specialty;
  photos: readonly PhotoRecord[];
  /** The dentist's switch for THIS link: the patient's first name is in the card's words only when it is on. */
  showName: boolean;
  /** The picked photo's id, or null for "No photo". */
  pick: string | null;
  onPick: (id: string | null) => void;
  disabled?: boolean;
  /** Apply the choice to the link that exists now (a button is shown). Left out where the choice waits for the dialog's main button. */
  onSave?: () => void;
  saving?: boolean;
  /** One quiet line under the block (what happens with the choice). */
  hint?: string;
  idPrefix: string;
}) {
  const { t } = useTranslation();
  const settingsDoctor = useSettings((s) => s.doctor) ?? '';
  const lang = previewLangOf(kind, c);
  const words = useMemo(() => previewWords(c, sp, { kind, showName, settingsDoctor }), [c, sp, kind, showName, settingsDoctor]);
  const offered = useMemo(() => usablePreviewPhotos(sp, photos), [sp, photos]);
  const picked = pick ? offered.find((p) => p.id === pick) ?? null : null;
  // The patient promise is made once per account (sign-up), so a picked photo is simply shown.
  const shown = picked;

  // The card, drawn on this device exactly as it will be sent. Drawn again (after a short pause) whenever the words or the photo change.
  const [image, setImage] = useState<{ url: string | null; failed: boolean; busy: boolean }>({ url: null, failed: false, busy: true });
  const lastUrl = useRef<string | null>(null);
  useEffect(() => {
    let live = true;
    setImage((s) => ({ ...s, busy: true }));
    const timer = setTimeout(() => {
      void renderPreviewJpeg({ words, kind, lang, card: cardOf(sp), photo: shown?.blob ?? null }).then(
        ({ blob }) => {
          if (!live) return;
          const url = URL.createObjectURL(blob);
          if (lastUrl.current) URL.revokeObjectURL(lastUrl.current);
          lastUrl.current = url;
          setImage({ url, failed: false, busy: false });
        },
        () => live && setImage({ url: null, failed: true, busy: false }),
      );
    }, 120);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [words, kind, lang, sp, shown]);
  useEffect(
    () => () => {
      if (lastUrl.current) URL.revokeObjectURL(lastUrl.current);
    },
    [],
  );

  const tile = (active: boolean) =>
    cx(
      'relative grid aspect-square min-h-11 w-full place-items-center overflow-hidden rounded-xl border-2 bg-surface-2 text-ink-3 focus-visible:ring-[3px] focus-visible:ring-accent/30 disabled:opacity-60',
      active ? 'border-accent' : 'border-line hover:border-line-strong',
    );

  return (
    <section className="flex flex-col gap-3" aria-labelledby={`${idPrefix}-title`} data-testid="chat-preview-block">
      <div>
        <h3 id={`${idPrefix}-title`} className="text-[15px] font-bold text-ink">
          {t('chatPreview.title')}
        </h3>
        <p className="text-[12.5px] leading-snug text-ink-3">{t('chatPreview.hint')}</p>
      </div>

      <div className="flex flex-col gap-2" aria-label={t('chatPreview.cardLabel')}>
        <ChatPreviewCard imageUrl={image.url} title={words.title} description={words.description} domain={t('chatPreview.domain')} lang={lang} alt={words.ribbon} loading={image.busy && !image.url} />
        {image.failed && (
          <p role="status" className="text-[12.5px] leading-snug text-ink-3" data-testid="chat-preview-failed">
            {t('chatPreview.drawFailed')}
          </p>
        )}
        <p className="flex items-start gap-2 text-[13px] leading-snug text-ink-2" data-testid="chat-preview-message">
          <MessageCircle className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
          <span className="min-w-0" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
            <span className="sr-only">{t('chatPreview.message')} </span>
            {words.message}
          </span>
        </p>
      </div>

      <fieldset className="min-w-0" disabled={disabled}>
        <legend className="mb-1 text-[13px] font-semibold text-ink-2">{t('chatPreview.pickLabel')}</legend>
        <p className="mb-2 text-[12.5px] leading-snug text-ink-3">{offered.length > 0 ? t('chatPreview.pickHint') : t('chatPreview.noneInCase')}</p>
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          <li className="flex min-w-0 flex-col gap-1">
            <button type="button" aria-pressed={pick === null} onClick={() => onPick(null)} className={tile(pick === null)} data-testid="chat-preview-none">
              <span className="flex flex-col items-center gap-1 px-1 text-center text-[12px] font-semibold leading-tight">
                <ImageOff className="size-5" aria-hidden />
                {t('chatPreview.noPhoto')}
              </span>
              {pick === null && <Check className="absolute end-1 top-1 size-4 rounded-full bg-accent p-0.5 text-on-accent" aria-hidden />}
            </button>
          </li>
          {offered.map((p, i) => (
            <li key={p.id} className="flex min-w-0 flex-col gap-1">
              <button type="button" aria-pressed={pick === p.id} aria-label={t('chatPreview.photoAlt', { n: i + 1 })} onClick={() => onPick(p.id)} className={tile(pick === p.id)} data-testid="chat-preview-photo" data-photo-id={p.id}>
                <img src={thumbUrl(p)} alt="" draggable={false} className="size-full object-cover" />
                {pick === p.id && <Check className="absolute end-1 top-1 size-4 rounded-full bg-accent p-0.5 text-on-accent" aria-hidden />}
              </button>
            </li>
          ))}
        </ul>
      </fieldset>

      <p className="text-[12.5px] leading-snug text-ink-3" data-testid="chat-preview-explain">
        {t(kind === 'share' ? 'chatPreview.explain' : 'chatPreview.explainPage')}
      </p>
      {hint && <p className="text-[12.5px] leading-snug text-ink-3">{hint}</p>}
      {onSave && (
        <div>
          <Button size="sm" loading={saving} disabled={disabled || saving} onClick={onSave} data-testid="chat-preview-save">
            {t('chatPreview.save')}
          </Button>
        </div>
      )}
    </section>
  );
}
