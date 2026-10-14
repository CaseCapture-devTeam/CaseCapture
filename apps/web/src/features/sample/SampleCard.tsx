import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Plus, PlayCircle, Sparkles, X } from 'lucide-react';
import { Button, Card, IconButton, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { allSpecialties, useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { hasSample } from './recipes';
import { startingSpecialty } from './homeRules';
import { readStoredSignupSpecialty } from '@/features/auth/signupSpecialty';

/**
 * Home, for a dentist with no case of their own yet: "See a finished case in 2 minutes". Before and after drawings of the sample, one line, "Open the sample case" and
 * "Start my own case". The sample is in the dentist's own specialty (their profile's); with none, a row of specialty chips picks it. Closing the card is for good (the
 * account remembers it, see the `sampleCardDismissed` memory).
 *
 * The drawings come from a lazily loaded module and sit in a box of a fixed shape, so nothing moves when they arrive.
 */
export function SampleCard({ onOwn, onDismiss }: { onOwn: () => void; onDismiss: () => void }) {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const ar = i18n.language === 'ar';
  const lang = ar ? 'ar' : 'en';
  const profileSpecialty = useSession((s) => s.user?.mainSpecialty ?? null);
  const defaultSpecialty = useSettings((s) => s.defaultSpecialty);
  const recent = useSettings((s) => s.recentSpecialties);
  const offered = useMemo(() => allSpecialties().filter((s) => hasSample(s.id)), []);
  const own = startingSpecialty({ profile: profileSpecialty, defaultSpecialty, recent, offered: offered.map((s) => s.id), chosen: readStoredSignupSpecialty() });
  // a dentist whose profile names a specialty gets that sample at once; otherwise a small picker, with the first choice already made so the pictures show something
  const [picked, setPicked] = useState<string>(own.id);
  const showPicker = !own.fromProfile;
  const [pair, setPair] = useState<{ before: string; after: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setPair(null);
    void import('./preview').then((m) => m.previewPair(picked, lang)).then((p) => live && setPair(p), () => undefined);
    return () => {
      live = false;
    };
  }, [picked, lang]);

  const open = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { openSample } = await import('./install');
      nav(`/cases/${await openSample(picked, lang)}/photos`);
    } catch (e) {
      console.error(e);
      toast(t('sample.card.failed'), { tone: 'error' });
      setBusy(false);
    }
  };

  return (
    <Card className="mt-8 overflow-hidden p-4 sm:p-6" data-testid="sample-card">
      <div className="grid gap-5 md:grid-cols-[1.2fr_1fr] md:items-center md:gap-8">
        <div className="grid grid-cols-2 gap-2.5" aria-hidden>
          {(['before', 'after'] as const).map((k) => (
            <div key={k} className="relative aspect-[4/3] overflow-hidden rounded-xl bg-surface-2">
              {pair && <img src={pair[k]} alt="" className="size-full object-cover" draggable={false} />}
              <span className="absolute start-2 top-2 rounded-full bg-surface/90 px-2.5 py-1 text-[12.5px] font-bold text-ink shadow-sm">{t(`sample.card.${k}`)}</span>
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-3 py-1 text-[13px] font-bold text-accent-text">
              <Sparkles className="size-4" aria-hidden />
              {t('sample.card.chip')}
            </span>
            <span className="text-[13px] font-medium text-ink-3">{t('sample.card.facts')}</span>
            <IconButton label={t('sample.card.hide')} size="sm" className="ms-auto -me-1" onClick={onDismiss}>
              <X className="size-4" aria-hidden />
            </IconButton>
          </div>
          <h2 className="text-[22px] font-bold leading-tight tracking-[-0.02em] text-ink sm:text-[26px]">{t('sample.card.title')}</h2>
          <p className="text-[15px] leading-relaxed text-ink-2">{t('sample.card.body')}</p>
          {showPicker && (
            <div role="radiogroup" aria-label={t('sample.card.pickTitle')} className="flex flex-wrap gap-2">
              {offered.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={picked === s.id}
                  onClick={() => setPicked(s.id)}
                  className={cx(
                    'inline-flex min-h-11 items-center rounded-full border px-3.5 text-[13.5px] font-semibold transition-colors duration-150',
                    picked === s.id ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:bg-surface-2',
                  )}
                >
                  {ar ? s.nameAr : s.name}
                </button>
              ))}
            </div>
          )}
          <Button variant="primary" size="lg" className="w-full" loading={busy} icon={!busy ? <PlayCircle className="size-5" aria-hidden /> : undefined} onClick={() => void open()}>
            {busy ? t('sample.card.opening') : t('sample.card.open')}
          </Button>
          <Button variant="ghost" size="lg" className="w-full text-accent-text" icon={<Plus className="size-5" aria-hidden />} onClick={onOwn}>
            {t('sample.card.own')}
          </Button>
        </div>
      </div>
    </Card>
  );
}
