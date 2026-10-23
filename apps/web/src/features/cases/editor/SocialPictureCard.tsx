import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Download, Image as ImageIcon, ImagePlus, LoaderCircle, Pencil, Share2, ShieldAlert, Wand2 } from 'lucide-react';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { useEditor, useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { useDesignAccess, resolveOutput } from '@/features/content/access';
import { photoCategoriesFor, type Specialty } from '@/features/specialties/catalog';
import { copyText, detectPlatform, isDelivered, runAction, type DeliverEnv, type DeliverResult } from '@/features/export/deliver';
import { resolveLook } from '@/features/export/looks/exportStyles';
import { useBrandPalette } from '@/features/export/looks/brandPalette';
import { madeWith, madeWithEnabled } from '@/features/export/madeWith';
import { placePhoto, socialLayout, type Box, type SocialShape } from '@/features/export/social/socialLayout';
import { casePair, chosenPair, pickablePhotos, showsFace, socialNeed } from '@/features/export/social/socialPhotos';
import type { SocialPicture } from '@/features/export/social/makeSocialPicture';
import { PhotoPickerDialog } from '@/features/photos/PhotoPickerDialog';
import { thumbUrl } from '@/features/photos/thumbUrl';
import { ensureFullPhotos } from '@/features/drive/fullPhotos';
import { trackFeature } from '@/features/sync/caseEvents';
import { Button, Card, Textarea, cx } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';

/** The card's anchor: "Share your work" on the card after the fifth case scrolls here. */
export const SOCIAL_CARD_ID = 'social-picture-card';

/** Bring the card into view and put the reading position on it (the fifth-case card's "Share your work"). */
export function focusSocialCard(): void {
  const el = document.getElementById(SOCIAL_CARD_ID);
  if (!el) return;
  const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView?.({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
  el.focus({ preventScroll: true });
}

/** A small, live picture of how the finished picture will look: the case's own colours, the real before and after photos, the clinic's name. Only for the eye. */
function MiniPicture({
  shape,
  rtl,
  bg,
  accent,
  clinic,
  before,
  after,
  footer,
}: {
  shape: SocialShape;
  rtl: boolean;
  bg: string;
  accent: string;
  clinic: string;
  before: PhotoRecord | undefined;
  after: PhotoRecord | undefined;
  footer: boolean;
}) {
  const aspects = useMemo(() => ({ before: before && before.h > 0 ? before.w / before.h : 1, after: after && after.h > 0 ? after.w / after.h : 1 }), [before, after]);
  const lay = useMemo(() => socialLayout({ shape, rtl, logo: false, footer, subtitle: true, aspects }), [shape, rtl, footer, aspects]);
  const at = (b: Box) => ({ left: `${(b.x / lay.page.w) * 100}%`, top: `${(b.y / lay.page.h) * 100}%`, width: `${(b.w / lay.page.w) * 100}%`, height: `${(b.h / lay.page.h) * 100}%` });
  const photo = (p: PhotoRecord | undefined, slot: Box) => {
    const placed = placePhoto(slot, p?.w ?? 0, p?.h ?? 0);
    return (
      <div key={slot.x + ':' + slot.y} className="absolute overflow-hidden" style={{ ...at(placed.frame), borderRadius: '6%/4%', border: `1.5px solid ${accent}`, background: 'rgba(255,255,255,.08)' }}>
        {p && <img src={thumbUrl(p)} alt="" draggable={false} className={cx('size-full', placed.mode === 'cover' ? 'object-cover' : 'object-contain')} />}
      </div>
    );
  };
  return (
    <div aria-hidden className="relative size-full overflow-hidden rounded-md" style={{ background: bg, containerType: 'inline-size' }}>
      <span className="absolute truncate font-bold leading-none" style={{ ...at(lay.clinic), color: '#fff', fontSize: '5.2cqw', display: 'flex', alignItems: 'center', textAlign: rtl ? 'right' : 'left' }}>
        {clinic}
      </span>
      {photo(before, lay.before)}
      {photo(after, lay.after)}
      {[lay.title, lay.subtitle].map((b, i) => {
        if (!b) return null;
        const frac = i ? 0.5 : 0.62;
        const bar: Box = { x: rtl ? b.x + b.w * (1 - frac) : b.x, w: b.w * frac, y: b.y + b.h * (i ? 0.4 : 0.3), h: b.h * (i ? 0.25 : 0.4) };
        return <span key={i} className="absolute rounded-full" style={{ ...at(bar), background: i ? 'rgba(255,255,255,.45)' : '#fff' }} />;
      })}
      {footer && lay.address && <span className="absolute rounded-full" style={{ ...at({ ...lay.address, y: lay.address.y + 0.1, h: lay.address.h - 0.2 }), border: '1px solid rgba(255,255,255,.4)' }} />}
    </div>
  );
}

/**
 * "Picture for social media" on the finished-files screen: one tap makes a before / after picture (a square post or a story) from the case's own pair of
 * photos (or two the dentist chooses), with the clinic's name, logo and doctor, and a ready caption. Made on this device; nothing about the case or the picture
 * goes to our server. Where the plan has no story look, or the case has no files yet, the screen does not offer it (the owner of this screen decides: see `ExportStep`).
 */
export function SocialPictureCard({
  c,
  sp,
  photos,
  onDelivered,
  onOpenPhotos,
  env,
}: {
  c: CaseRecord;
  sp: Specialty;
  photos: PhotoRecord[];
  /** The picture left the app (saved or shared): counts as the case's files being taken out. */
  onDelivered?: () => void;
  onOpenPhotos?: () => void;
  env?: DeliverEnv;
}) {
  const { t } = useTranslation();
  const settings = useSettings((s) => s);
  const licence = useSession((s) => s.licence);
  const access = useDesignAccess();
  const platform = useMemo(() => detectPlatform(env), [env]);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const features = licence?.features;
  const branded = features?.branding !== false;
  const logo = branded ? settings.logoDataUrl : null;
  const { palette } = useBrandPalette(logo);
  const output = useMemo(() => resolveOutput(c.output, access.doc, access.planCode).output, [c.output, access.doc, access.planCode]);
  const lang = output.lang === 'ar' ? 'ar' : 'en';
  const footer = madeWithEnabled(licence, settings.showMadeWith);
  const look = useMemo(() => resolveLook(output, { palette }), [output, palette]);
  const cats = useMemo(() => photoCategoriesFor(sp), [sp]);
  const pickable = useMemo(() => pickablePhotos(photos, cats), [photos, cats]);
  const pair = useMemo(() => casePair({ ...c, output }, sp, photos), [c, output, sp, photos]);

  const [shape, setShape] = useState<SocialShape>('square');
  const [picks, setPicks] = useState<{ before?: string; after?: string }>({});
  const [picking, setPicking] = useState<'before' | 'after' | null>(null);
  const [consent, setConsent] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'making' | 'failed'>('idle');
  const [result, setResult] = useState<{ pic: SocialPicture; url: string } | null>(null);
  const [caption, setCaption] = useState('');
  const [line, setLine] = useState<{ tone: 'ok' | 'warn' | 'plain'; text: string } | null>(null);
  const [busy, setBusy] = useState<'share' | 'save' | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  const chosen = chosenPair(pair, picks, photos);
  const need = socialNeed(chosen, pickable.length);
  const face = showsFace([chosen.beforeId, chosen.afterId], photos, sp);
  const byId = (id: string | null) => photos.find((p) => p.id === id);
  const beforePhoto = byId(chosen.beforeId);
  const afterPhoto = byId(chosen.afterId);

  // A picture made earlier no longer matches once the shape or a photo changes: it goes, and its address with it.
  const key = `${shape}|${chosen.beforeId}|${chosen.afterId}`;
  const lastKey = useRef(key);
  useEffect(() => {
    if (lastKey.current === key) return;
    lastKey.current = key;
    setResult((r) => {
      if (r) URL.revokeObjectURL(r.url);
      return null;
    });
    setLine(null);
    setPhase('idle');
  }, [key]);
  useEffect(
    () => () => {
      setResult((r) => {
        if (r) URL.revokeObjectURL(r.url);
        return null;
      });
    },
    [],
  );

  const make = async () => {
    if (need !== 'none' || phase === 'making' || !chosen.beforeId || !chosen.afterId) return;
    setPhase('making');
    setLine(null);
    try {
      if (photos.some((p) => (p.id === chosen.beforeId || p.id === chosen.afterId) && p.pending)) {
        await ensureFullPhotos(c.id, { photoIds: [chosen.beforeId, chosen.afterId] });
        await useEditor.getState().refreshPhotos();
      }
      const fresh = useEditor.getState().photos;
      const { makeSocialPicture } = await import('@/features/export/social/makeSocialPicture');
      const pic = await makeSocialPicture({ ...c, output }, sp, fresh.length ? fresh : photos, {
        shape,
        beforeId: chosen.beforeId,
        afterId: chosen.afterId,
        brand: branded ? { clinic: settings.clinic, logoDataUrl: settings.logoDataUrl } : undefined,
        madeWith: footer ? madeWith(lang) : null,
      });
      if (!alive.current) return;
      const url = URL.createObjectURL(pic.data);
      setResult((old) => {
        if (old) URL.revokeObjectURL(old.url);
        return { pic, url };
      });
      setCaption(pic.caption);
      setPhase('idle');
      void trackFeature('social_picture', c.specialty);
      requestAnimationFrame(() => resultRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'auto' }));
    } catch (e) {
      console.error(e);
      if (alive.current) setPhase('failed');
    }
  };
  /** The consent reminder comes first when the picture shows a face. */
  const tapMake = () => {
    if (face) setConsent(true);
    else void make();
  };

  const say = (r: DeliverResult) => {
    setLine({ tone: r.how === 'failed' ? 'warn' : r.how === 'cancelled' ? 'plain' : 'ok', text: r.hint ? t(r.hint) : t(`exportDelivery.status.${r.how}`) });
    if (isDelivered(r)) onDelivered?.();
  };
  const deliver = async (action: 'share' | 'save') => {
    if (!result || busy) return;
    setBusy(action);
    const file = { name: result.pic.name, mime: result.pic.mime, data: result.pic.data };
    const r = await runAction(action === 'share' ? 'share' : platform.canSavePicker ? 'save' : 'download', file, env);
    if (alive.current) {
      setBusy(null);
      say(r);
    }
  };
  const copy = async () => {
    const ok = await copyText(caption, env);
    if (alive.current) setLine({ tone: ok ? 'ok' : 'warn', text: t(ok ? 'socialPicture.copied' : 'socialPicture.copyFailed') });
  };

  const shapes: { id: SocialShape; label: string; size: string }[] = [
    { id: 'square', label: t('socialPicture.square'), size: t('socialPicture.squareSize') },
    { id: 'story', label: t('socialPicture.story'), size: t('socialPicture.storySize') },
  ];
  const slot = (which: 'before' | 'after', p: PhotoRecord | undefined) => {
    const name = t(`socialPicture.${which}`);
    return (
      <button
        type="button"
        onClick={() => setPicking(which)}
        aria-label={t(p ? 'socialPicture.photoSlot' : 'socialPicture.photoSlotEmpty', { which: name })}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-xl border border-line bg-surface p-1.5 pe-3 text-start transition-colors duration-150 hover:border-line-strong"
      >
        <span className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-lg bg-surface-2 text-ink-3">
          {p ? <img src={thumbUrl(p)} alt="" className="size-full object-cover" /> : <ImagePlus className="size-5" aria-hidden />}
        </span>
        <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-ink">{name}</span>
        <Pencil className="size-3.5 shrink-0 text-ink-3" aria-hidden />
      </button>
    );
  };

  return (
    <Card id={SOCIAL_CARD_ID} tabIndex={-1} aria-labelledby={`${SOCIAL_CARD_ID}-title`} data-testid="social-picture-card" className="mt-3 p-3.5 outline-none focus-visible:ring-[3px] focus-visible:ring-accent/30 sm:p-4">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
          <ImageIcon className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={`${SOCIAL_CARD_ID}-title`} className="text-[16px] font-bold leading-snug text-ink">
            {t('socialPicture.title')}
          </h3>
          <p className="mt-0.5 text-[13.5px] leading-snug text-ink-2">{t('socialPicture.intro')}</p>
        </div>
      </div>

      <fieldset className="mt-3 grid grid-cols-2 gap-2.5" data-testid="social-shapes">
        <legend className="sr-only">{t('socialPicture.shapeGroup')}</legend>
        {shapes.map((s) => {
          const on = shape === s.id;
          return (
            <label
              key={s.id}
              className={cx(
                'relative flex min-h-11 cursor-pointer flex-col items-center gap-1.5 rounded-xl border-2 p-2.5 text-center transition-colors duration-150 focus-within:ring-[3px] focus-within:ring-accent/30',
                on ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:border-line-strong',
              )}
            >
              <input type="radio" name={`${SOCIAL_CARD_ID}-shape`} value={s.id} checked={on} onChange={() => setShape(s.id)} className="peer sr-only" />
              <span className="relative block aspect-square w-full max-w-[8.5rem]">
                <span className="absolute inset-0 grid place-items-center">
                  <span className={cx('block h-full', s.id === 'square' ? 'aspect-square' : 'aspect-[9/16]')}>
                    <MiniPicture shape={s.id} rtl={lang === 'ar'} bg={`#${look.C.dark}`} accent={`#${look.C.accent2}`} clinic={settings.clinic} before={beforePhoto} after={afterPhoto} footer={footer} />
                  </span>
                </span>
              </span>
              <span className="text-[14.5px] font-bold leading-tight text-ink">{s.label}</span>
              <span className="text-[12.5px] leading-none text-ink-3 tnum">{s.size}</span>
            </label>
          );
        })}
      </fieldset>

      {need === 'photos' ? (
        <div className="mt-3 flex flex-col items-start gap-2.5 rounded-xl bg-surface-2 p-3" data-testid="social-need" role="status">
          <p className="text-[13.5px] leading-snug text-ink-2">{t('socialPicture.needPhotos')}</p>
          {onOpenPhotos && (
            <Button variant="secondary" size="sm" icon={<ImagePlus className="size-4" aria-hidden />} onClick={onOpenPhotos}>
              {t('socialPicture.openPhotos')}
            </Button>
          )}
        </div>
      ) : (
        <>
          <div className="mt-3 flex gap-2" data-testid="social-slots">
            {slot('before', beforePhoto)}
            {slot('after', afterPhoto)}
          </div>
          {need !== 'none' && (
            <p className="mt-2 text-[13px] leading-snug text-ink-2" data-testid="social-need" role="status">
              {t(need === 'same' ? 'socialPicture.needSame' : 'socialPicture.needPick')}
            </p>
          )}
          <Button
            className="mt-3 w-full"
            variant="primary"
            size="lg"
            icon={<Wand2 className="size-[18px]" aria-hidden />}
            loading={phase === 'making'}
            disabled={need !== 'none'}
            onClick={tapMake}
            data-testid="social-make"
          >
            {phase === 'making' ? t('socialPicture.making') : t('socialPicture.make')}
          </Button>
          {face && !result && <p className="mt-2 text-[12.5px] leading-snug text-ink-3">{t('socialPicture.faceNote')}</p>}
          {phase === 'failed' && (
            <p className="mt-2 text-[13px] leading-snug text-warn" role="alert" data-testid="social-failed">
              {t('socialPicture.failed')}
            </p>
          )}
        </>
      )}

      {result && (
        <div ref={resultRef} className="mt-4 flex flex-col gap-3" data-testid="social-result">
          <p className="flex items-center gap-1.5 text-[13.5px] font-semibold text-ok" role="status">
            {t('socialPicture.ready')}
          </p>
          <img
            src={result.url}
            alt={t('socialPicture.alt')}
            width={result.pic.width / 4}
            height={result.pic.height / 4}
            data-testid="social-image"
            className="mx-auto max-h-[70dvh] w-auto max-w-full rounded-xl border border-line bg-surface-2 object-contain"
            style={{ aspectRatio: `${result.pic.width} / ${result.pic.height}` }}
          />
          <div className="flex flex-wrap gap-2">
            {platform.canShareFile(result.pic.mime, result.pic.name) && (
              <Button className="min-w-0 flex-1" variant="primary" icon={<Share2 className="size-4" aria-hidden />} loading={busy === 'share'} disabled={!!busy && busy !== 'share'} onClick={() => void deliver('share')} data-testid="social-share">
                {t('socialPicture.share')}
              </Button>
            )}
            <Button
              className="min-w-0 flex-1"
              variant={platform.canShareFile(result.pic.mime, result.pic.name) ? 'secondary' : 'primary'}
              icon={<Download className="size-4" aria-hidden />}
              loading={busy === 'save'}
              disabled={!!busy && busy !== 'save'}
              onClick={() => void deliver('save')}
              data-testid="social-save"
            >
              {t('socialPicture.save')}
            </Button>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${SOCIAL_CARD_ID}-caption`} className="text-[13px] font-semibold text-ink-2">
              {t('socialPicture.captionLabel')}
            </label>
            <Textarea id={`${SOCIAL_CARD_ID}-caption`} rows={Math.min(10, Math.max(4, caption.split(String.fromCharCode(10)).length + 1))} value={caption} onChange={(e) => setCaption(e.target.value)} dir="auto" data-testid="social-caption" />
            <p className="text-[12.5px] leading-snug text-ink-3">{t('socialPicture.captionHint')}</p>
            <Button className="self-start" variant="secondary" icon={<Copy className="size-4" aria-hidden />} onClick={() => void copy()} data-testid="social-copy">
              {t('socialPicture.copyCaption')}
            </Button>
          </div>
          <p className={cx('min-h-0 text-[12.5px] leading-snug empty:hidden', line?.tone === 'warn' ? 'text-warn' : line?.tone === 'plain' ? 'text-ink-3' : 'text-ok')} role="status" aria-live="polite" data-testid="social-line">
            {line?.text ?? ''}
          </p>
        </div>
      )}
      {!result && phase === 'making' && (
        <p className="mt-2 flex items-center gap-2 text-[13px] text-ink-2" role="status">
          <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
          {t('socialPicture.making')}
        </p>
      )}

      <PhotoPickerDialog
        open={picking !== null}
        onClose={() => setPicking(null)}
        photos={photos}
        cats={cats}
        mode="single"
        selected={picking === 'before' ? (chosen.beforeId ? [chosen.beforeId] : []) : chosen.afterId ? [chosen.afterId] : []}
        onApply={(ids) => {
          const id = ids[0];
          if (id && picking) setPicks((p) => ({ ...p, [picking]: id }));
        }}
        title={t(picking === 'after' ? 'socialPicture.pickAfter' : 'socialPicture.pickBefore')}
        hint={t('socialPicture.pickHint')}
      />

      <Dialog
        open={consent}
        onOpenChange={setConsent}
        title={t('exportStyle.consentTitle')}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConsent(false)}>
              {t('exportStyle.consentCancel')}
            </Button>
            <Button
              variant="primary"
              autoFocus
              onClick={() => {
                setConsent(false);
                void make();
              }}
            >
              {t('exportStyle.consentContinue')}
            </Button>
          </>
        }
      >
        <p className="flex items-start gap-2 pt-1 text-[14.5px] leading-relaxed text-ink-2">
          <ShieldAlert className="mt-0.5 size-5 shrink-0 text-warn" aria-hidden />
          {t('exportStyle.consentBody')}
        </p>
      </Dialog>
    </Card>
  );
}
