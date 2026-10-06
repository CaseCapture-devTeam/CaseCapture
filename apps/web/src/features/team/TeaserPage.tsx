import { useEffect, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Link2Off, LoaderCircle, Lock, ShieldCheck } from 'lucide-react';
import { getSpecialty } from '@/app/stores';
import { useAppConfig } from '@/features/appconfig/store';
import { BrandLogo } from '@/ui/BrandLogo';
import { SpecialtyIcon } from '@/ui/SpecialtyIcon';
import { cx } from '@/ui/primitives';
import { SampleBadge } from './parts';
import type { InvitePreview } from './store';
import { useTeamStore } from './useTeam';

const linkBtn = (variant: 'primary' | 'secondary') =>
  cx(
    'inline-flex h-12 select-none items-center justify-center whitespace-nowrap rounded-xl px-5 text-[15px] font-semibold',
    'transition-[background-color,border-color,color] duration-150 ease-out',
    variant === 'primary' ? 'bg-accent text-on-accent shadow-sm hover:bg-accent-hover' : 'border border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-2',
  );

function StateScreen({ icon, title, body }: { icon: ReactNode; title: string; body?: string }) {
  return (
    <main className="grid min-h-0 flex-1 place-items-center overflow-y-auto px-6 py-10">
      <div className="flex max-w-sm flex-col items-center text-center">
        <span className="mb-4 grid size-14 place-items-center rounded-2xl bg-accent-soft text-accent-text">{icon}</span>
        <h1 className="text-[19px] font-bold leading-snug text-ink">{title}</h1>
        {body && <p className="mt-2 text-[14.5px] leading-relaxed text-ink-3">{body}</p>}
      </div>
    </main>
  );
}

/** Six placeholder tiles, blurred and locked: they stand for the photos and are never the photos. */
function BlurredTiles({ count }: { count: number }) {
  return (
    <div className="grid grid-cols-3 gap-2" data-teaser-tiles aria-hidden>
      {Array.from({ length: Math.min(6, Math.max(count, 3)) }, (_, i) => (
        <div key={i} className="relative aspect-[4/3] overflow-hidden rounded-xl bg-surface-3">
          <div className="absolute inset-0 blur-md">
            <span className="absolute start-[18%] top-[22%] size-1/2 rounded-full bg-surface-2" />
            <span className="absolute bottom-[14%] end-[12%] h-1/3 w-2/5 rounded-lg bg-line-strong" />
          </div>
          <span className="absolute inset-0 grid place-items-center">
            <span className="grid size-8 place-items-center rounded-full bg-surface text-ink-2 shadow-sm">
              <Lock className="size-4" />
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}

type View = { kind: 'loading' } | { kind: 'gone' } | { kind: 'ready'; preview: InvitePreview };

/**
 * The page a colleague without an account lands on (`/j/<invite>`): who invited them, the specialty and how many photos there are, with the
 * photos themselves blurred and locked. Public, outside the signed-in app, and no patient detail on it at all. It exists only while the team
 * switch is on: otherwise (and for any link it does not know) it says the link is not available. Sample data for now (`/j/sample`).
 */
export default function TeaserPage() {
  const { inviteId = '' } = useParams();
  const { t, i18n } = useTranslation();
  const store = useTeamStore();
  // A visitor has no licence card, so only the owner's PUBLIC settings can speak here; a missing answer counts as off.
  const teams = useAppConfig((s) => s.config?.globalFeatures?.teams === true);
  const known = useAppConfig((s) => s.loaded || !!s.config);
  const [view, setView] = useState<View>({ kind: 'loading' });

  // The tab says what this is, never who the patient is; search engines are asked to keep the page out.
  useEffect(() => {
    const prev = document.title;
    document.title = t('team.teaser.docTitle');
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => {
      document.title = prev;
      meta.remove();
    };
  }, [t]);

  useEffect(() => {
    let live = true;
    if (!known) {
      setView({ kind: 'loading' });
      return;
    }
    if (!teams) {
      setView({ kind: 'gone' });
      return;
    }
    setView({ kind: 'loading' });
    store.previewInvite(inviteId).then(
      (preview) => live && setView(preview ? { kind: 'ready', preview } : { kind: 'gone' }),
      () => live && setView({ kind: 'gone' }),
    );
    return () => {
      live = false;
    };
  }, [store, inviteId, known, teams]);

  const sp = view.kind === 'ready' ? getSpecialty(view.preview.specialtyId) : null;
  return (
    <div className="flex h-dvh flex-col bg-bg" data-team-teaser={view.kind}>
      <header className="safe-top shrink-0 border-b border-line bg-surface">
        <div className="mx-auto flex min-h-14 w-full max-w-3xl items-center gap-3 px-4 py-1.5">
          <BrandLogo variant="full" className="h-7 w-auto" />
        </div>
      </header>
      {view.kind === 'loading' && (
        <div className="grid min-h-0 flex-1 place-items-center px-6" role="status" aria-live="polite">
          <p className="flex items-center gap-2.5 text-[14.5px] text-ink-2">
            <LoaderCircle className="size-5 animate-spin text-accent motion-reduce:animate-none" aria-hidden />
            {t('team.teaser.loading')}
          </p>
        </div>
      )}
      {view.kind === 'gone' && <StateScreen icon={<Link2Off className="size-7" aria-hidden />} title={t('team.teaser.goneTitle')} body={t('team.teaser.goneBody')} />}
      {view.kind === 'ready' && sp && (
        <main className="min-h-0 flex-1 overflow-y-auto px-4 py-8 sm:py-12">
          <div className="mx-auto flex w-full max-w-lg flex-col gap-6">
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <SpecialtyIcon id={sp.id} />
                <span className="text-[13.5px] font-semibold text-ink-2">{i18n.language === 'ar' && sp.nameAr ? sp.nameAr : sp.name}</span>
                <SampleBadge className="ms-auto" />
              </div>
              <h1 className="text-[24px] font-bold leading-tight tracking-[-0.02em] text-ink sm:text-[28px]">{t('team.teaser.title', { name: view.preview.leadName })}</h1>
              <p className="text-[14.5px] leading-relaxed text-ink-3">{t('team.teaser.photos', { count: view.preview.photoCount })}</p>
            </div>
            <BlurredTiles count={view.preview.photoCount} />
            <p className="flex items-start gap-2 text-[13.5px] leading-snug text-ink-3">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden />
              {t('team.teaser.privacy')}
            </p>
            <div className="flex flex-col gap-2.5 sm:flex-row">
              {/* TODO(server): send `src=team` once the server's signup-source list (packages/shared/src/auth.ts: z.enum(['share', 'file'])) accepts it; until then a team invite signs up as an ordinary registration. */}
              <Link to="/register" className={cx(linkBtn('primary'), 'sm:flex-1')}>
                {t('team.teaser.create')}
              </Link>
              <Link to="/login" className={cx(linkBtn('secondary'), 'sm:flex-1')}>
                {t('team.teaser.login')}
              </Link>
            </div>
          </div>
        </main>
      )}
    </div>
  );
}
