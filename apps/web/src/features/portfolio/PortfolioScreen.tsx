import { dateText } from '@/lib/dates';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Copy, ExternalLink, GripVertical, Lock, MessageCircle, Plus, Share2, Trash2, WifiOff } from 'lucide-react';
import {
  PORTFOLIO_MAX_CASES,
  cleanWhatsAppNumber,
  suggestPortfolioHandle,
  type PortfolioCaseDto,
  type PortfolioHandleCheckResponse,
  type PortfolioMineResponse,
  type PortfolioPageBody,
  type PortfolioPageDto,
} from '@casecapture/shared';
import { useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { confirmDialog, Dialog, toast } from '@/ui/overlays';
import { Button, EmptyState, Field, Input, PageHeader, Switch, cx } from '@/ui/primitives';
import { trackFeature } from '@/features/sync/caseEvents';
import { formatDoctor } from '@/lib/text';
import { PortfolioRatingCard } from '@/features/feedback/PortfolioRatingCard';
import { AddCasesDialog } from './AddCasesDialog';
import { checkHandle, deletePage, patchCase, refusalOf, removeCase, savePage } from './api';
import { monthLabel } from './PublicPortfolioView';
import { SPECIALTY_NAMES, specialtyName } from './specialtyNames';
import { usePortfolio, usePortfolioStatus } from './store';

/**
 * The dentist's portfolio screen: make the page (name, clinic, city, specialty, address), then manage it: the link to send, how often it was opened, the WhatsApp switch, the
 * cases on it (reorder, take off), "Add cases", unpublish and delete. Reading works from the last copy when offline; every change needs the internet and says so.
 */

const HANDLE_REASON: Record<string, string> = {
  too_short: 'portfolio.addressTooShort',
  too_long: 'portfolio.addressTooLong',
  bad_characters: 'portfolio.addressBad',
  reserved: 'portfolio.addressReserved',
  taken: 'portfolio.addressTaken',
};

/** The page as the body the server takes (the pieces a change does not touch stay as they are). */
export function bodyOf(page: PortfolioPageDto, over: Partial<PortfolioPageBody> = {}): PortfolioPageBody {
  return { name: page.name, clinic: page.clinic, city: page.city, specialty: page.specialty, whatsappOn: page.whatsappOn, whatsapp: page.whatsapp, published: page.published, ...over };
}

export const linkOf = (handle: string): string => `${window.location.origin}/dr/${handle}`;

// ---------------------------------------------------------------- the address field

function AddressField({ value, onChange, current, wait }: { value: string; onChange: (v: string) => void; current?: string; wait?: string | null }) {
  const { t } = useTranslation();
  const [state, setState] = useState<PortfolioHandleCheckResponse | 'checking' | null>(null);
  useEffect(() => {
    if (!value || value === current) return setState(null);
    setState('checking');
    let live = true;
    const id = window.setTimeout(() => {
      checkHandle(value).then(
        (r) => live && setState(r),
        () => live && setState(null),
      );
    }, 350);
    return () => {
      live = false;
      window.clearTimeout(id);
    };
  }, [value, current]);
  const message = state === 'checking' ? t('portfolio.checking') : state && state.ok ? t('portfolio.addressFree') : state ? (state.reason === 'wait' ? t('portfolio.addressWait', { date: wait ?? '' }) : t(HANDLE_REASON[state.reason ?? 'taken'] ?? 'portfolio.addressTaken')) : '';
  return (
    <Field label={t('portfolio.address')} hint={t('portfolio.addressHint')} htmlFor="portfolio-handle">
      <div className="flex items-center gap-1 rounded-lg border border-line bg-surface ps-3" dir="ltr">
        <span className="shrink-0 text-[14px] text-ink-3">{window.location.host}/dr/</span>
        <Input id="portfolio-handle" value={value} onChange={(e) => onChange(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} maxLength={30} className="border-0 ps-0 shadow-none" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      </div>
      <p role="status" className={cx('m-0 mt-1 min-h-5 text-[12.5px]', state && state !== 'checking' && !state.ok ? 'text-danger' : state && state !== 'checking' ? 'text-ok' : 'text-ink-3')}>
        {message}
      </p>
    </Field>
  );
}

// ---------------------------------------------------------------- the details form

function DetailsFields({ v, set }: { v: { name: string; clinic: string; city: string; specialty: string | null }; set: (p: Partial<typeof v>) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  return (
    <div className="space-y-3">
      <Field label={t('portfolio.name')} htmlFor="pf-name">
        <Input id="pf-name" dir="auto" value={v.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field label={t('portfolio.clinic')} htmlFor="pf-clinic">
        <Input id="pf-clinic" dir="auto" value={v.clinic} maxLength={80} onChange={(e) => set({ clinic: e.target.value })} />
      </Field>
      <Field label={t('portfolio.city')} htmlFor="pf-city">
        <Input id="pf-city" dir="auto" value={v.city} maxLength={60} onChange={(e) => set({ city: e.target.value })} />
      </Field>
      <Field label={t('portfolio.specialty')} htmlFor="pf-spec">
        <select id="pf-spec" value={v.specialty ?? ''} onChange={(e) => set({ specialty: e.target.value || null })} className="h-11 w-full rounded-lg border border-line bg-surface px-3 text-[15px] text-ink">
          <option value="">{t('portfolio.specialtyNone')}</option>
          {Object.keys(SPECIALTY_NAMES).map((id) => (
            <option key={id} value={id}>
              {specialtyName(id, lang)}
            </option>
          ))}
        </select>
      </Field>
    </div>
  );
}

function useProfileDefaults() {
  const { i18n } = useTranslation();
  const settings = useSettings();
  const user = useSession((s) => s.user);
  const lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const name = formatDoctor(settings.doctor || user?.name || '', lang);
  const spec = user?.mainSpecialty && Object.hasOwn(SPECIALTY_NAMES, user.mainSpecialty) ? user.mainSpecialty : null;
  return { name, clinic: settings.clinic ?? '', city: user?.city ?? '', specialty: spec };
}

// ---------------------------------------------------------------- make the page

function Setup({ onDone }: { onDone: (m: PortfolioMineResponse) => void }) {
  const { t } = useTranslation();
  const defaults = useProfileDefaults();
  const [v, setV] = useState(defaults);
  const [handle, setHandle] = useState(() => suggestPortfolioHandle(defaults.name));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await savePage({ handle, name: v.name.trim(), clinic: v.clinic.trim(), city: v.city.trim(), specialty: v.specialty, whatsappOn: false, whatsapp: null, published: false });
      await usePortfolio.getState().refresh(true);
      const mine = usePortfolio.getState().mine;
      if (mine) onDone(mine);
    } catch (e) {
      const code = refusalOf(e);
      setError(code === 'handle_taken' ? t('portfolio.addressTaken') : code === null ? t('portfolio.offlineChange') : t('portfolio.failed'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="mt-6 max-w-lg rounded-2xl border border-line bg-surface p-4 sm:p-5"
      data-testid="portfolio-setup"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2 className="m-0 text-[17px] font-bold text-ink">{t('portfolio.setupTitle')}</h2>
      <p className="m-0 mt-1 text-[14px] text-ink-3">{t('portfolio.setupBody')}</p>
      <div className="mt-4 space-y-3">
        <DetailsFields v={v} set={(p) => setV({ ...v, ...p })} />
        <AddressField value={handle} onChange={setHandle} />
      </div>
      {error && (
        <p role="alert" className="m-0 mt-3 text-[13.5px] text-danger">
          {error}
        </p>
      )}
      <Button type="submit" variant="primary" size="lg" className="mt-4 w-full" loading={busy} disabled={v.name.trim().length < 2 || handle.length < 3}>
        {t('portfolio.createPage')}
      </Button>
    </form>
  );
}

// ---------------------------------------------------------------- the cases of the page

function CaseRow({ c, index, last, busy, pic, onMove, onRemove, rowRef }: { c: PortfolioCaseDto; index: number; last: boolean; busy: boolean; pic: string | undefined; onMove: (to: number) => void; onRemove: () => void; rowRef: (el: HTMLLIElement | null) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const drag = useRef<{ startY: number } | null>(null);
  const [dy, setDy] = useState(0);
  return (
    <li ref={rowRef} data-testid="portfolio-case-row" className={cx('flex flex-wrap items-center gap-x-2 gap-y-0 rounded-xl border border-line bg-surface p-2 sm:flex-nowrap', dy !== 0 && 'relative z-10 shadow-lg')} style={dy !== 0 ? { transform: `translateY(${dy}px)` } : undefined}>
      <span
        role="presentation"
        aria-label={t('portfolio.dragHandle')}
        title={t('portfolio.dragHandle')}
        className="grid size-11 shrink-0 cursor-grab touch-none place-items-center text-ink-3 active:cursor-grabbing"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          drag.current = { startY: e.clientY };
        }}
        onPointerMove={(e) => {
          if (drag.current) setDy(e.clientY - drag.current.startY);
        }}
        onPointerUp={(e) => {
          const moved = drag.current ? e.clientY - drag.current.startY : 0;
          drag.current = null;
          setDy(0);
          const rowH = e.currentTarget.parentElement?.getBoundingClientRect().height ?? 72;
          const to = Math.max(0, Math.min(PORTFOLIO_MAX_CASES - 1, index + Math.round(moved / (rowH + 8))));
          if (to !== index) onMove(to);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setDy(0);
        }}
      >
        <GripVertical className="size-5" aria-hidden />
      </span>
      <span className="block h-14 w-[72px] shrink-0 overflow-hidden rounded-lg bg-surface-3">{pic && <img src={pic} alt="" className="size-full object-cover" draggable={false} />}</span>
      <span className="min-w-0 flex-1 basis-32">
        <span dir="auto" className="block truncate text-[14.5px] font-semibold text-ink">
          {c.title}
        </span>
        <span className="block text-[12.5px] text-ink-3">{[specialtyName(c.specialty, lang), monthLabel(c.month, lang)].filter(Boolean).join(' · ')}</span>
      </span>
      <span className="flex w-full shrink-0 items-center justify-end sm:w-auto">
        <button type="button" aria-label={t('portfolio.moveUp')} title={t('portfolio.moveUp')} disabled={index === 0 || busy} onClick={() => onMove(index - 1)} className="grid size-11 place-items-center rounded-lg text-ink-2 hover:bg-surface-2 disabled:opacity-35">
          <ArrowUp className="size-4" aria-hidden />
        </button>
        <button type="button" aria-label={t('portfolio.moveDown')} title={t('portfolio.moveDown')} disabled={last || busy} onClick={() => onMove(index + 1)} className="grid size-11 place-items-center rounded-lg text-ink-2 hover:bg-surface-2 disabled:opacity-35">
          <ArrowDown className="size-4" aria-hidden />
        </button>
        <button type="button" aria-label={`${t('portfolio.remove')}: ${c.title}`} title={t('portfolio.remove')} disabled={busy} onClick={onRemove} className="grid size-11 place-items-center rounded-lg text-danger hover:bg-danger-soft disabled:opacity-35">
          <Trash2 className="size-4" aria-hidden />
        </button>
      </span>
    </li>
  );
}

// ---------------------------------------------------------------- the managed page

function Manage({ page, offline }: { page: PortfolioPageDto; offline: boolean }) {
  const { t, i18n } = useTranslation();
  const number = cleanWhatsAppNumber(useSettings((s) => s.clinicWhatsApp ?? ''));
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [params, setParams] = useSearchParams();
  const link = linkOf(page.handle);
  const body = bodyOf(page);
  const full = page.cases.length >= PORTFOLIO_MAX_CASES;
  const rows = useRef<(HTMLLIElement | null)[]>([]);

  // "Choose my first case" on Home lands here with the picker open.
  useEffect(() => {
    if (params.get('add') === '1') {
      setAdding(true);
      setParams({}, { replace: true });
    }
  }, [params, setParams]);

  const guard = async (fn: () => Promise<unknown>, okMessage?: string): Promise<boolean> => {
    if (offline) {
      toast(t('portfolio.offlineChange'), { tone: 'error' });
      return false;
    }
    setBusy(true);
    try {
      await fn();
      await usePortfolio.getState().refresh(true);
      if (okMessage) toast(okMessage, { tone: 'ok' });
      return true;
    } catch (e) {
      toast(refusalOf(e) === null ? t('portfolio.offlineChange') : t('portfolio.failed'), { tone: 'error' });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast(t('portfolio.copied'), { tone: 'ok' });
      void trackFeature('portfolio_link_copy');
    } catch {
      window.prompt(t('portfolio.yourLink'), link);
    }
  };
  const text = `${page.name} · ${link}`;
  const canShare = typeof navigator.share === 'function';

  const move = async (c: PortfolioCaseDto, to: number) => {
    await guard(() => patchCase(c.id, { position: to }));
  };
  const remove = async (c: PortfolioCaseDto) => {
    const ok = await confirmDialog({ title: t('portfolio.removeTitle'), body: t('portfolio.removeBody'), confirmLabel: t('portfolio.remove'), danger: true });
    if (ok && (await guard(() => removeCase(c.id), t('portfolio.removed')))) void trackFeature('portfolio_case_remove', c.specialty);
  };
  const setWhatsapp = (on: boolean) => guard(() => savePage(bodyOf(page, on ? { whatsappOn: true, whatsapp: number } : { whatsappOn: false, whatsapp: null })), t('portfolio.saved'));
  const setPublished = (published: boolean) =>
    guard(async () => {
      await savePage(bodyOf(page, { published }));
      if (published) void trackFeature('portfolio_publish');
    });
  const del = async () => {
    const ok = await confirmDialog({ title: t('portfolio.deleteTitle'), body: t('portfolio.deleteBody'), confirmLabel: t('portfolio.deletePage'), danger: true });
    if (ok) await guard(() => deletePage(), t('portfolio.deleted'));
  };

  const status = page.takenDown ? t('portfolio.statusTakenDown') : page.published ? t('portfolio.statusPublished') : t('portfolio.statusDraft');

  return (
    <div className="mt-6 grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-5" data-testid="portfolio-manage">
      {offline && (
        <p role="status" className="m-0 flex items-center gap-2 rounded-xl bg-warn-soft px-3 py-2.5 text-[13.5px] text-warn">
          <WifiOff className="size-4 shrink-0" aria-hidden />
          {t('portfolio.offlineCopy')}
        </p>
      )}

      <section className="rounded-2xl border border-line bg-surface p-4" aria-labelledby="pf-link">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="pf-link" className="m-0 text-[15px] font-bold text-ink">
            {t('portfolio.yourLink')}
          </h2>
          <span className={cx('rounded-full px-2.5 py-1 text-[12px] font-semibold', page.published && !page.takenDown ? 'bg-ok-soft text-ok' : 'bg-surface-2 text-ink-3')} data-testid="portfolio-status">
            {status}
          </span>
        </div>
        <p dir="ltr" className="m-0 mt-2 break-all rounded-lg bg-surface-2 px-3 py-2.5 text-[14px] text-ink" data-testid="portfolio-link">
          {link}
        </p>
        {page.takenDown && <p className="m-0 mt-2 text-[13px] text-danger">{t('portfolio.takenDownBody')}</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button onClick={() => void copy()} icon={<Copy className="size-4" />}>
            {t('portfolio.copy')}
          </Button>
          <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer" onClick={() => void trackFeature('portfolio_link_copy')} className="inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-surface px-4 text-[14px] font-semibold text-ink hover:bg-surface-2 pointer-coarse:h-11">
            <MessageCircle className="size-4 text-ok" aria-hidden />
            {t('portfolio.whatsappShare')}
          </a>
          {canShare && (
            <Button onClick={() => void navigator.share({ title: page.name, url: link }).catch(() => undefined)} icon={<Share2 className="size-4" />}>
              {t('portfolio.share')}
            </Button>
          )}
          {page.published && (
            <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 items-center gap-2 rounded-lg px-3 text-[14px] font-semibold text-accent-text hover:bg-accent-soft pointer-coarse:h-11">
              <ExternalLink className="size-4" aria-hidden />
              {t('portfolio.rowOpenAction')}
            </a>
          )}
        </div>
        <p className="m-0 mt-3 text-[13px] text-ink-3" data-testid="portfolio-opens">
          {t('portfolio.opened', { count: page.openCount })}
        </p>
        <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
          <Button size="sm" onClick={() => setEditing(true)} disabled={offline}>
            {t('portfolio.editDetails')}
          </Button>
          <Button size="sm" onClick={() => setChanging(true)} disabled={offline || page.handleChangeableAt !== null} title={page.handleChangeableAt ? t('portfolio.addressWait', { date: dateText(page.handleChangeableAt, i18n.language, { dateStyle: 'medium' }) }) : undefined}>
            {t('portfolio.changeAddress')}
          </Button>
        </div>
      </section>

      <section className="rounded-2xl border border-line bg-surface p-4">
        <Switch id="pf-wa" checked={page.whatsappOn} disabled={busy || offline || (!page.whatsappOn && !number)} onChange={(on) => void setWhatsapp(on)} label={t('portfolio.whatsappSwitch')} />
        <p className="m-0 mt-1.5 text-[13px] text-ink-3">{t('portfolio.whatsappHint')}</p>
        {!number && !page.whatsappOn && (
          <p className="m-0 mt-1.5 text-[13px] text-warn">
            {t('portfolio.whatsappNoNumber')}{' '}
            <Link to="/settings" className="font-semibold underline">
              {t('portfolio.whatsappNoNumberLink')}
            </Link>
          </p>
        )}
      </section>

      <PortfolioRatingCard page={page} offline={offline} />

      <section aria-labelledby="pf-cases">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="pf-cases" className="m-0 text-[15px] font-bold text-ink">
            {t('portfolio.casesTitle')} <span className="font-normal text-ink-3">{t('portfolio.casesCount', { count: page.cases.length, max: PORTFOLIO_MAX_CASES })}</span>
          </h2>
          <Button variant="primary" icon={<Plus className="size-4" />} disabled={full || offline} onClick={() => setAdding(true)} data-testid="portfolio-add">
            {t('portfolio.addCases')}
          </Button>
        </div>
        {full && <p className="m-0 mt-1 text-[13px] text-ink-3">{t('portfolio.full', { max: PORTFOLIO_MAX_CASES })}</p>}
        {page.cases.length === 0 ? (
          <p className="m-0 mt-3 rounded-xl bg-surface-2 px-4 py-8 text-center text-[14px] text-ink-3">{t('portfolio.casesEmpty')}</p>
        ) : (
          <ul className="m-0 mt-3 list-none space-y-2 p-0" data-testid="portfolio-cases">
            {page.cases.map((c, i) => (
              <CaseRow
                key={c.id}
                c={c}
                index={i}
                last={i === page.cases.length - 1}
                busy={busy}
                pic={c.pictures[0] ? `/v1/public/portfolio/${page.handle}/pic/${c.pictures[0].key}` : undefined}
                onMove={(to) => void move(c, to)}
                onRemove={() => void remove(c)}
                rowRef={(el) => (rows.current[i] = el)}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-wrap items-start gap-2 border-t border-line pt-4">
        <div className="min-w-0 flex-1 basis-60">
          <Button disabled={busy || offline || page.takenDown || (!page.published && page.cases.length === 0)} onClick={() => void setPublished(!page.published)}>
            {page.published ? t('portfolio.unpublish') : t('portfolio.publish')}
          </Button>
          {page.published && <p className="m-0 mt-1 text-[12.5px] text-ink-3">{t('portfolio.unpublishHint')}</p>}
        </div>
        <Button variant="danger" icon={<Trash2 className="size-4" />} disabled={busy || offline} onClick={() => void del()}>
          {t('portfolio.deletePage')}
        </Button>
      </section>

      <AddCasesDialog open={adding} onOpenChange={setAdding} addedRefs={page.cases.map((c) => c.caseRef)} count={page.cases.length} pageBody={body} published={page.published} />
      <EditDialog open={editing} onOpenChange={setEditing} page={page} number={number} />
      <HandleDialog open={changing} onOpenChange={setChanging} page={page} />
    </div>
  );
}

function EditDialog({ open, onOpenChange, page, number }: { open: boolean; onOpenChange: (o: boolean) => void; page: PortfolioPageDto; number: string }) {
  const { t } = useTranslation();
  const [v, setV] = useState({ name: page.name, clinic: page.clinic, city: page.city, specialty: page.specialty });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) setV({ name: page.name, clinic: page.clinic, city: page.city, specialty: page.specialty });
  }, [open, page]);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await savePage(bodyOf(page, { name: v.name.trim(), clinic: v.clinic.trim(), city: v.city.trim(), specialty: v.specialty, ...(page.whatsappOn && number ? { whatsapp: number } : {}) }));
      await usePortfolio.getState().refresh(true);
      toast(t('portfolio.saved'), { tone: 'ok' });
      onOpenChange(false);
    } catch (e) {
      setError(refusalOf(e) === null ? t('portfolio.offlineChange') : t('portfolio.failed'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('portfolio.editDetails')} size="sm" footer={<Button variant="primary" className="w-full" loading={busy} disabled={v.name.trim().length < 2} onClick={() => void save()}>{t('portfolio.save')}</Button>}>
      <DetailsFields v={v} set={(p) => setV({ ...v, ...p })} />
      {error && (
        <p role="alert" className="m-0 mt-3 text-[13.5px] text-danger">
          {error}
        </p>
      )}
    </Dialog>
  );
}

function HandleDialog({ open, onOpenChange, page }: { open: boolean; onOpenChange: (o: boolean) => void; page: PortfolioPageDto }) {
  const { t } = useTranslation();
  const [handle, setHandle] = useState(page.handle);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) setHandle(page.handle);
  }, [open, page.handle]);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await savePage(bodyOf(page, { handle }));
      await usePortfolio.getState().refresh(true);
      toast(t('portfolio.saved'), { tone: 'ok' });
      onOpenChange(false);
    } catch (e) {
      const code = refusalOf(e);
      setError(code === 'handle_taken' ? t('portfolio.addressTaken') : code === null ? t('portfolio.offlineChange') : t('portfolio.failed'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('portfolio.changeAddress')} size="sm" footer={<Button variant="primary" className="w-full" loading={busy} disabled={handle.length < 3 || handle === page.handle} onClick={() => void save()}>{t('portfolio.save')}</Button>}>
      <AddressField value={handle} onChange={setHandle} current={page.handle} />
      {error && (
        <p role="alert" className="m-0 text-[13.5px] text-danger">
          {error}
        </p>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------- the screen

export default function PortfolioScreen() {
  const { t } = useTranslation();
  const { mine, loading, offline } = usePortfolioStatus();
  const header = useMemo(() => <PageHeader title={t('portfolio.title')} subtitle={t('portfolio.subtitle')} />, [t]);

  if (!mine) {
    return (
      <div className="px-4 py-5 sm:px-6" data-testid="portfolio-screen">
        {header}
        {loading ? (
          <p role="status" className="m-0 mt-8 text-center text-[14px] text-ink-3">
            {t('portfolio.loading')}
          </p>
        ) : (
          <EmptyState title={t('portfolio.offlineNoCopy')} action={<Button onClick={() => void usePortfolio.getState().refresh(true)}>{t('portfolio.retry')}</Button>} />
        )}
      </div>
    );
  }
  return (
    <div className="px-4 py-5 sm:px-6" data-testid="portfolio-screen">
      {header}
      {!mine.enabled ? (
        <EmptyState icon={<Lock className="size-6" />} title={t('portfolio.off')} />
      ) : !mine.unlock.open ? (
        <EmptyState icon={<Lock className="size-6" />} title={t('portfolio.lockedTitle', { need: mine.unlock.need })} body={t('portfolio.lockedBody', { done: mine.unlock.done, need: mine.unlock.need })} />
      ) : !mine.page ? (
        <Setup onDone={() => undefined} />
      ) : (
        <Manage page={mine.page} offline={offline} />
      )}
    </div>
  );
}
