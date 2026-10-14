/**
 * The public home page (`/`, for a visitor who is signed out). One page, phone first: top bar, headline with a short film of a case going from photos to a finished presentation (and the specialty chips under it), how it works,
 * the four things a case becomes, the specialties, privacy in plain words, teams, a last call to action and the footer.
 * A dentist who is signed in never sees it (see `PublicWhenSignedOut` in main.tsx); the app's own home stays as it was.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  BellRing,
  Camera,
  Cloud,
  FileText,
  Globe,
  HardDrive,
  KeyRound,
  Languages,
  ListChecks,
  Lock,
  MessageCircle,
  Moon,
  MonitorSmartphone,
  Presentation,
  Send,
  ShieldCheck,
  Sun,
  SunMoon,
  UserRound,
  Users,
  WifiOff,
  type LucideIcon,
} from 'lucide-react';
import { BrandLogo } from '@/ui/BrandLogo';
import { IconButton, cx } from '@/ui/primitives';
import { SpecialtyIcon } from '@/ui/SpecialtyIcon';
import { setLang } from '@/i18n';
import { useTheme } from '@/app/stores';
import { BUILT_IN_ORDER, BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { FilmSection } from './film/FilmSection';
import { Reveal } from './Reveal';
import { useMotionMode } from '@/features/motion/motion';

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------------------------------------------------------------

/** The specialties shown by name. "general" is the flexible template for anything else; it has its own line under the list. */
export const HOME_SPECIALTIES = BUILT_IN_ORDER.filter((id) => id !== 'general');

/** The page title and description (put back when the visitor leaves): there is no head helper in the app, so the page sets them itself. */
function usePageHead(title: string, description: string) {
  useEffect(() => {
    const prevTitle = document.title;
    document.title = title;
    let meta = document.head.querySelector<HTMLMetaElement>('meta[name="description"]');
    const created = !meta;
    const prevContent = meta?.getAttribute('content') ?? null;
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'description';
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', description);
    return () => {
      document.title = prevTitle;
      if (created) meta?.remove();
      else if (prevContent !== null) meta?.setAttribute('content', prevContent);
    };
  }, [title, description]);
}

/** The sign-up address of the page's buttons: where the visitor came from, and the specialty they picked under the film (if they did). */
export function registerAddress(specialty: string | null): string {
  return specialty ? `/register?src=home&sp=${encodeURIComponent(specialty)}` : '/register?src=home';
}

const WRAP = 'mx-auto w-full max-w-[1200px] px-4 sm:px-6 lg:px-10';

/** A link that looks like one of the app's buttons (the app's `Button` is a real button; these go to another page). */
const LINK_BASE =
  'inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap font-semibold transition-[background-color,border-color,color] duration-150 ease-out';
const LINK_LOOK = {
  primary: 'bg-accent text-on-accent hover:bg-accent-hover',
  secondary: 'border border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-2',
  ghost: 'text-ink-2 hover:bg-surface-2 hover:text-ink',
};
const LINK_SIZE = {
  bar: 'h-11 rounded-[10px] px-2.5 text-[14px] sm:px-4 sm:text-[15px]',
  lg: 'h-12 rounded-xl px-6 text-[15px]',
};
const linkCls = (look: keyof typeof LINK_LOOK, size: keyof typeof LINK_SIZE, extra?: string) => cx(LINK_BASE, LINK_LOOK[look], LINK_SIZE[size], extra);

function IconTile({ icon: Icon, className }: { icon: LucideIcon; className?: string }) {
  return (
    <span className={cx('grid size-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text', className)}>
      <Icon className="size-5" aria-hidden />
    </span>
  );
}

function Section({ id, tone = 'plain', children }: { id: string; tone?: 'plain' | 'raised'; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`} className={cx('py-14 sm:py-20', tone === 'raised' && 'border-y border-line bg-surface')}>
      <div className={WRAP}>{children}</div>
    </section>
  );
}

const H2 = 'text-[26px] font-bold leading-[1.15] tracking-[-0.02em] text-ink rtl:leading-[1.3] rtl:tracking-normal sm:text-[34px]';

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------------------------------------------------------------------

interface Titled {
  title: string;
  body: string;
}

export default function HomePage() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const { mode, setMode } = useTheme();
  const reduce = useMotionMode().off;
  // The specialty the visitor picked under the film: it travels to the sign-up page (`?sp=`) from every "Start free" on the page.
  const [specialty, setSpecialty] = useState<string | null>(null);
  const registerHref = registerAddress(specialty);
  usePageHead(t('home.docTitle'), t('home.metaDescription'));

  // A list of texts (the keys of `home.*` that hold arrays).
  const list = <T,>(key: string) => t(key, { returnObjects: true }) as T[];

  const nextMode = mode === 'light' ? 'dark' : mode === 'dark' ? 'system' : 'light';
  const ThemeIcon = mode === 'light' ? Sun : mode === 'dark' ? Moon : SunMoon;
  const switchLang = () => setLang(ar ? 'en' : 'ar');
  const langName = ar ? 'English' : 'العربية';

  const howSteps = list<Titled>('home.how.steps');
  const howIcons = [Camera, ListChecks, Send];
  const outputs = list<Titled>('home.outputs.items');
  const outputIcons = [Presentation, FileText, Globe, UserRound];
  const privacy = list<Titled>('home.privacy.points');
  const privacyIcons = [HardDrive, Lock, Users, Cloud];
  const teamPoints = list<Titled>('home.team.points');
  const teamIcons = [ListChecks, KeyRound, BellRing];
  const rise = reduce ? undefined : 'home-rise';

  return (
    <div className="min-h-dvh bg-bg text-ink" data-testid="home-page">
      <a
        href="#home-main"
        className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-[var(--z-toast)] focus:rounded-lg focus:bg-surface focus:px-4 focus:py-3 focus:text-[14px] focus:font-semibold focus:text-ink focus:shadow-md"
      >
        {t('home.skip')}
      </a>

      {/* (a) Top bar */}
      <header className="border-b border-line bg-bg">
        <div className={cx(WRAP, 'flex items-center justify-between gap-2 py-2')}>
          <Link to="/" aria-label="CaseCapture" className="inline-flex min-h-11 items-center rounded-lg">
            <BrandLogo variant="full" className="h-7 w-auto sm:h-9" />
          </Link>
          <nav aria-label={t('home.header.label')} className="flex items-center gap-0.5 sm:gap-1.5">
            <IconButton label={langName} className="!size-11" onClick={switchLang}>
              <Languages className="size-5" />
            </IconButton>
            <IconButton label={`${t('home.themeLabel')}: ${t(`settings.${mode}`)}`} className="!size-11 max-sm:hidden" onClick={() => setMode(nextMode)}>
              <ThemeIcon className="size-5" />
            </IconButton>
            <Link to="/login" className={linkCls('ghost', 'bar')}>
              {t('home.logIn')}
            </Link>
            <Link to={registerHref} className={linkCls('primary', 'bar')}>
              {t('home.startFree')}
            </Link>
          </nav>
        </div>
      </header>

      <main id="home-main">
        {/* (b) Hero. On a phone the order is the headline, the film, then the words and buttons (the film is what sells, so it is in the first screen); on a wide screen the words are on one side and the film on the other. */}
        <section aria-labelledby="home-title" className="py-8 sm:py-16 lg:py-20">
          <div className={cx(WRAP, 'grid items-start gap-x-14 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)] lg:grid-rows-[1fr_auto_auto_1fr] lg:justify-between lg:gap-y-5')}>
            <h1
              id="home-title"
              className={cx('text-[36px] font-bold leading-[1.08] tracking-[-0.03em] text-ink rtl:leading-[1.3] rtl:tracking-normal sm:text-[48px] lg:col-start-1 lg:row-start-2 lg:self-end lg:text-[56px]', rise)}
            >
              {t('home.hero.title')}
            </h1>
            <FilmSection className={cx('lg:col-start-2 lg:row-span-4 lg:row-start-1 lg:self-center', rise)} specialty={specialty} onSpecialty={setSpecialty} registerHref={registerHref} />
            <div className={cx('lg:col-start-1 lg:row-start-3', rise)}>
              <p className="max-w-[34rem] text-[17px] leading-relaxed text-ink-2 sm:text-[18px]">{t('home.hero.body')}</p>
              <div className="mt-7 flex flex-col gap-3 sm:flex-row">
                <Link to={registerHref} className={linkCls('primary', 'lg')}>
                  {t('home.startFree')}
                  <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
                </Link>
                <Link to="/how-it-works" className={linkCls('secondary', 'lg')}>
                  {t('home.hero.seeHow')}
                </Link>
              </div>
              <ul aria-label={t('home.hero.trustLabel')} className="mt-8 flex flex-col gap-2.5 text-[14.5px] font-medium text-ink-2 sm:flex-row sm:flex-wrap sm:gap-x-6">
                {[
                  { icon: WifiOff, text: t('home.hero.offline') },
                  { icon: Languages, text: t('home.hero.languages') },
                  { icon: MonitorSmartphone, text: t('home.hero.devices') },
                ].map(({ icon: Icon, text }) => (
                  <li key={text} className="flex items-center gap-2">
                    <Icon className="size-[18px] shrink-0 text-accent-text" aria-hidden />
                    {text}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* (c) How it works */}
        <Section id="home-how" tone="raised">
          <h2 id="home-how-title" className={H2}>
            {t('home.how.title')}
          </h2>
          <p className="mt-2 text-[16px] text-ink-2">{t('home.how.intro')}</p>
          <ol className="mt-8 grid gap-4 md:grid-cols-3">
            {howSteps.map((s, i) => (
              <Reveal as="li" i={i} key={s.title} className="flex flex-col rounded-[var(--radius)] border border-line bg-bg p-5 sm:p-6">
                <div className="flex items-center justify-between gap-3">
                  <IconTile icon={howIcons[i] ?? Camera} />
                  <span className="text-[13px] font-semibold text-ink-3">{t('home.how.stepN', { n: i + 1 })}</span>
                </div>
                <h3 className="mt-4 text-[20px] font-bold leading-snug tracking-[-0.01em] text-ink rtl:tracking-normal">{s.title}</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-ink-2">{s.body}</p>
              </Reveal>
            ))}
          </ol>
          <Link to="/how-it-works" className="mt-6 inline-flex min-h-11 items-center gap-1.5 rounded-lg text-[15px] font-semibold text-accent-text hover:underline">
            {t('home.how.more')}
            <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
          </Link>
        </Section>

        {/* (d) What you get */}
        <Section id="home-outputs">
          <h2 id="home-outputs-title" className={H2}>
            {t('home.outputs.title')}
          </h2>
          <p className="mt-2 max-w-[40rem] text-[16px] text-ink-2">{t('home.outputs.intro')}</p>
          <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {outputs.map((o, i) => (
              <Reveal as="li" i={i} key={o.title} className="rounded-[var(--radius)] border border-line bg-surface p-5 sm:p-6">
                <IconTile icon={outputIcons[i] ?? FileText} />
                <h3 className="mt-4 text-[18px] font-bold leading-snug text-ink">{o.title}</h3>
                <p className="mt-1.5 text-[14.5px] leading-relaxed text-ink-2">{o.body}</p>
              </Reveal>
            ))}
          </ul>
        </Section>

        {/* (e) Specialties */}
        <Section id="home-specialties" tone="raised">
          <h2 id="home-specialties-title" className={H2}>
            {t('home.specialties.title')}
          </h2>
          <p className="mt-2 max-w-[44rem] text-[16px] text-ink-2">{t('home.specialties.intro', { count: HOME_SPECIALTIES.length })}</p>
          <ul aria-label={t('home.specialties.listLabel')} className="mt-8 flex flex-wrap gap-2.5">
            {HOME_SPECIALTIES.map((id) => {
              const sp = BUILT_IN_SPECIALTIES[id]!;
              return (
                <li key={id} className="flex min-h-11 items-center gap-2.5 rounded-full border border-line bg-bg py-1.5 pe-4 ps-2" data-specialty={id}>
                  <SpecialtyIcon id={id} size="sm" className="!rounded-full" />
                  <span className="text-[14.5px] font-semibold text-ink">{ar ? sp.nameAr : sp.name}</span>
                </li>
              );
            })}
          </ul>
          <p className="mt-5 text-[15px] text-ink-3">{t('home.specialties.other')}</p>
        </Section>

        {/* (f) Privacy */}
        <section aria-labelledby="home-privacy-title" className="bg-rail py-14 text-white sm:py-20">
          <div className={WRAP}>
            <span className="grid size-12 place-items-center rounded-2xl bg-white/10 text-white">
              <ShieldCheck className="size-6" aria-hidden />
            </span>
            <h2 id="home-privacy-title" className="mt-5 text-[26px] font-bold leading-[1.15] tracking-[-0.02em] text-white rtl:leading-[1.3] rtl:tracking-normal sm:text-[34px]">
              {t('home.privacy.title')}
            </h2>
            <p className="mt-2 max-w-[40rem] text-[16px] text-rail-text">{t('home.privacy.intro')}</p>
            <ul className="mt-8 grid gap-4 sm:grid-cols-2">
              {privacy.map((p, i) => {
                const Icon = privacyIcons[i] ?? Lock;
                return (
                  <li key={p.title} className="flex gap-4 rounded-[var(--radius)] border border-white/15 p-5">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/10 text-white">
                      <Icon className="size-5" aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-[17px] font-bold leading-snug text-white">{p.title}</h3>
                      <p className="mt-1.5 text-[14.5px] leading-relaxed text-rail-text">{p.body}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
            <Link to="/legal/privacy" className="mt-7 inline-flex min-h-11 items-center gap-1.5 rounded-lg text-[15px] font-semibold text-white underline underline-offset-4 hover:text-rail-text">
              {t('home.privacy.policy')}
              <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
            </Link>
          </div>
        </section>

        {/* (g) Teams */}
        <Section id="home-team">
          <div className="grid items-center gap-8 lg:grid-cols-2 lg:gap-14">
            <div>
              <h2 id="home-team-title" className={H2}>
                {t('home.team.title')}
              </h2>
              <p className="mt-2 max-w-[34rem] text-[16px] text-ink-2">{t('home.team.body')}</p>
              <p className="mt-5 inline-flex items-center gap-2 rounded-full bg-accent-soft px-3.5 py-2 text-[14px] font-semibold text-accent-text">
                <Lock className="size-4" aria-hidden />
                {t('home.team.secure')}
              </p>
            </div>
            <ul className="flex flex-col gap-3">
              {teamPoints.map((p, i) => (
                <li key={p.title} className="flex items-start gap-4 rounded-[var(--radius)] border border-line bg-surface p-4 sm:p-5">
                  <IconTile icon={teamIcons[i] ?? Users} className="!size-10" />
                  <div className="min-w-0">
                    <h3 className="text-[16.5px] font-bold leading-snug text-ink">{p.title}</h3>
                    <p className="mt-1 text-[14.5px] leading-relaxed text-ink-2">{p.body}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </Section>

        {/* (h) Final call to action */}
        <section aria-labelledby="home-cta-title" className="pb-14 sm:pb-20">
          <div className={WRAP}>
            <div className="rounded-[var(--radius)] bg-accent-soft px-6 py-10 text-center sm:px-10 sm:py-14">
              <MessageCircle className="mx-auto size-8 text-accent-text" aria-hidden />
              <h2 id="home-cta-title" className={cx(H2, 'mt-4')}>
                {t('home.cta.title')}
              </h2>
              <p className="mx-auto mt-3 max-w-[34rem] text-[16px] leading-relaxed text-ink-2">{t('home.cta.body')}</p>
              <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
                <Link to={registerHref} className={linkCls('primary', 'lg')}>
                  {t('home.startFree')}
                  <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
                </Link>
                <Link to="/login" className={linkCls('secondary', 'lg')}>
                  {t('home.logIn')}
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* (i) Footer */}
      <footer className="border-t border-line bg-surface">
        <div className={cx(WRAP, 'flex flex-col gap-5 py-8 md:flex-row md:items-center md:justify-between')}>
          <div className="flex items-center gap-3">
            <BrandLogo variant="full" className="h-7 w-auto" />
            <span className="text-[14px] text-ink-3">{t('home.footer.rights')}</span>
          </div>
          <nav aria-label={t('home.footer.label')} className="flex flex-wrap items-center gap-x-1 gap-y-0.5">
            {[
              { to: '/legal/privacy', text: t('home.footer.privacy') },
              { to: '/legal/terms', text: t('home.footer.terms') },
              { to: '/login', text: t('home.logIn') },
              { to: registerHref, text: t('home.createAccount') },
            ].map((l) => (
              <Link key={l.to} to={l.to} className="inline-flex min-h-11 items-center rounded-lg px-2.5 text-[14.5px] font-medium text-ink-2 hover:text-ink hover:underline">
                {l.text}
              </Link>
            ))}
            <button
              type="button"
              onClick={switchLang}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2.5 text-[14.5px] font-medium text-ink-2 transition-colors duration-150 hover:text-ink hover:underline"
            >
              <Languages className="size-4" aria-hidden />
              {langName}
            </button>
            <button
              type="button"
              onClick={() => setMode(nextMode)}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2.5 text-[14.5px] font-medium text-ink-2 transition-colors duration-150 hover:text-ink hover:underline"
            >
              <ThemeIcon className="size-4" aria-hidden />
              {`${t('home.themeLabel')}: ${t(`settings.${mode}`)}`}
            </button>
          </nav>
        </div>
      </footer>
    </div>
  );
}
