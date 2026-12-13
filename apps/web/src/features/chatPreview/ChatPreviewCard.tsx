import { LoaderCircle } from 'lucide-react';
import type { ChatPreviewLang } from '@casecapture/shared';
import { cx } from '@/ui/primitives';

/**
 * The card as a chat app shows it (the shape of WhatsApp's link card): the picture, the title, the line of words and the address. The picture is the very JPEG that will be sent (drawn by `drawCard.ts`), the words
 * are the very words that will be sent, so what the dentist sees here is what the patient or the colleague sees in the chat. One component for the shared-case dialog and the patient-page dialog.
 */
export function ChatPreviewCard({
  imageUrl,
  title,
  description,
  domain,
  lang,
  alt,
  loading,
}: {
  imageUrl: string | null;
  title: string;
  description: string;
  domain: string;
  /** The language of the link's words: decides the direction of the text. */
  lang: ChatPreviewLang;
  alt: string;
  loading?: boolean;
}) {
  return (
    <figure className="m-0 overflow-hidden rounded-xl border border-line bg-surface-2" data-testid="chat-preview-card" data-lang={lang}>
      <div className="relative aspect-[1200/630] w-full bg-line/40">
        {imageUrl && <img src={imageUrl} alt={alt} draggable={false} className="size-full object-cover" data-testid="chat-preview-image" />}
        {loading && (
          <span className="absolute inset-0 grid place-items-center text-ink-3" role="status">
            <LoaderCircle className="size-6 animate-spin motion-reduce:animate-none" aria-hidden />
          </span>
        )}
      </div>
      <figcaption className={cx('flex flex-col gap-0.5 px-3 py-2.5', lang === 'ar' && 'text-start')} dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
        <span className="line-clamp-2 text-[14px] font-bold leading-snug text-ink" data-testid="chat-preview-title">
          {title}
        </span>
        <span className="line-clamp-2 text-[13px] leading-snug text-ink-3" data-testid="chat-preview-description">
          {description}
        </span>
        <span dir="ltr" className="text-start text-[12px] text-ink-3">
          {domain}
        </span>
      </figcaption>
    </figure>
  );
}
