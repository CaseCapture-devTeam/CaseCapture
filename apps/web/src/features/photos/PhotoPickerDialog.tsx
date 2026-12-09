import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ImageOff, ImagePlus } from 'lucide-react';
import type { PhotoRecord } from '@/domain/types';
import type { PhotoCategory } from '@/features/specialties/catalog';
import { Button, EmptyState, cx } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { thumbBlob } from './thumbUrl';

interface Props {
  open: boolean;
  onClose: () => void;
  /** Every photo of the case (the ones in "Don't use" are not offered, as the export does not use them either). */
  photos: readonly PhotoRecord[];
  cats: readonly PhotoCategory[];
  /** `multi`: tick up to `max` photos, then Done. `single`: one tap chooses a photo and closes (with a "No photo" button to clear). */
  mode: 'single' | 'multi';
  /** The most photos that can be ticked (multi). */
  max?: number;
  /** The ids chosen now. */
  selected: readonly string[];
  /** The ids chosen, in gallery order (one id at most in single mode, none to clear). */
  onApply: (ids: string[]) => void;
  title: string;
  /** One line of help under the title. */
  hint?: string;
  /** A quiet note at the bottom of the list (what happens when nothing is chosen). */
  note?: string;
  /** Photos are still being read (the editor is opening): shows a loading state instead of an empty one. */
  loading?: boolean;
}

/**
 * A picture of every photo of the case, grouped by category, to choose some of them: for the cover strip (several) and for the
 * photo beside the patient's name (one). The thumbnails get their own picture addresses, released when the dialog closes.
 */
export function PhotoPickerDialog({ open, onClose, photos, cats, mode, max = 1, selected, onApply, title, hint, note, loading }: Props) {
  const { t } = useTranslation();
  const multi = mode === 'multi';

  const usable = useMemo(() => {
    const known = new Set(cats.filter((c) => c.id !== 'unused').map((c) => c.id));
    return [...photos].filter((p) => known.has(p.category)).sort((a, b) => a.order - b.order);
  }, [photos, cats]);
  const groups = useMemo(
    () =>
      cats
        .map((cat) => ({ cat, list: usable.filter((p) => p.category === cat.id) }))
        .filter((g) => g.list.length > 0),
    [cats, usable],
  );
  const rank = useMemo(() => new Map(usable.map((p, i) => [p.id, i])), [usable]);
  const inGalleryOrder = (ids: readonly string[]) => ids.filter((id) => rank.has(id)).sort((a, b) => rank.get(a)! - rank.get(b)!);

  const [sel, setSel] = useState<string[]>([]);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setSel(inGalleryOrder(selected).slice(0, multi ? max : 1));
  }

  // The thumbnails' own picture addresses: made when the dialog opens, released when it closes.
  const [urls, setUrls] = useState<Map<string, string>>(new Map());
  const [broken, setBroken] = useState<Set<string>>(new Set());
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!open) return;
    const made = new Map<string, string>();
    for (const p of usable) {
      try {
        made.set(p.id, URL.createObjectURL(thumbBlob(p)));
      } catch {
        // no picture address for this one: it shows the "could not be shown" tile
      }
    }
    setUrls(made);
    setBroken(new Set());
    setReady(true);
    return () => {
      for (const u of made.values()) URL.revokeObjectURL(u);
      setUrls(new Map());
      setReady(false);
    };
  }, [open, usable]);

  const full = multi && sel.length >= max;
  const toggle = (id: string) => {
    if (!multi) {
      onApply([id]);
      onClose();
      return;
    }
    setSel((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : cur.length >= max ? cur : inGalleryOrder([...cur, id])));
  };
  const apply = () => {
    onApply(inGalleryOrder(sel));
    onClose();
  };

  const waiting = open && !ready && usable.length > 0;
  let body;
  if (loading || waiting) {
    body = (
      <div className="flex items-center justify-center gap-3 py-12 text-[14px] text-ink-3" role="status">
        <div className="size-5 animate-spin rounded-full border-2 border-line border-t-accent" aria-hidden />
        {t('photoPicker.loading')}
      </div>
    );
  } else if (usable.length === 0) {
    body = <EmptyState icon={<ImagePlus className="size-6" />} title={t('photoPicker.emptyTitle')} body={t('photoPicker.emptyBody')} />;
  } else {
    body = (
      <div className="flex flex-col gap-4">
        {groups.map(({ cat, list }) => (
          <section key={cat.id} aria-label={cat.label}>
            <h3 className="mb-2 text-[13px] font-semibold text-ink-2">{cat.label}</h3>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-2">
              {list.map((p) => {
                const on = sel.includes(p.id);
                const blocked = full && !on;
                const url = urls.get(p.id);
                const failed = !url || broken.has(p.id);
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      aria-pressed={on}
                      disabled={blocked}
                      aria-label={t('photoPicker.photo', { name: p.name, cat: cat.label })}
                      title={p.name}
                      onClick={() => toggle(p.id)}
                      className={cx(
                        'relative block aspect-square min-h-11 w-full overflow-hidden rounded-xl border-2 bg-surface-2 transition-[border-color,box-shadow,opacity] duration-150',
                        on ? 'border-accent ring-[3px] ring-accent/25' : 'border-line hover:border-line-strong',
                        blocked && 'opacity-45',
                      )}
                    >
                      {failed ? (
                        <span className="grid size-full place-items-center px-1 text-center text-[11px] leading-tight text-ink-3">
                          <ImageOff className="mb-0.5 size-5" aria-hidden />
                          {t('photoPicker.broken')}
                        </span>
                      ) : (
                        <img
                          data-patient-photo
                          src={url}
                          alt=""
                          draggable={false}
                          className={cx('size-full', p.composite ? 'object-contain' : 'object-cover')}
                          loading="lazy"
                          onError={() => setBroken((cur) => new Set(cur).add(p.id))}
                        />
                      )}
                      {on && (
                        <span className="absolute end-1 top-1 grid size-5 place-items-center rounded-full bg-accent text-[11px] font-bold text-on-accent tnum" aria-hidden>
                          {multi ? sel.indexOf(p.id) + 1 : <Tick />}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={title}
      description={hint}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          {multi && (
            <Button variant="primary" onClick={apply}>
              {t('common.done')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        {multi ? (
          <p className="text-[13.5px] font-semibold text-ink tnum" aria-live="polite">
            {t('photoPicker.count', { n: sel.length, max })}
            {full && <span className="ms-2 font-normal text-ink-3">{t('photoPicker.full', { max })}</span>}
          </p>
        ) : (
          <div>
            <Button
              variant="secondary"
              size="sm"
              icon={<ImageOff className="size-4" aria-hidden />}
              aria-pressed={sel.length === 0}
              onClick={() => {
                onApply([]);
                onClose();
              }}
            >
              {t('photoPicker.none')}
            </Button>
          </div>
        )}
        {body}
        {note && <p className="rounded-xl bg-surface-2 px-3.5 py-2.5 text-[12.5px] leading-snug text-ink-3">{note}</p>}
      </div>
    </Dialog>
  );
}

function Tick() {
  return (
    <svg viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M2.5 6.5 5 9l4.5-5.5" />
    </svg>
  );
}
