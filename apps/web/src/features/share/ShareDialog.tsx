import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Clock, LoaderCircle, ShieldAlert, TriangleAlert, Trash2 } from 'lucide-react';
import { SHARE_MAX_ACTIVE, SHARE_MAX_BYTES, type ListSharesResponse, type ShareDto } from '@casecapture/shared';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { useSettings } from '@/app/stores';
import { db } from '@/storage/db';
import { Button, Switch, cx } from '@/ui/primitives';
import { Dialog, confirmDialog, toast } from '@/ui/overlays';
import { useSession } from '@/features/auth/session';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { useContent } from '@/features/content/store';
import { watermarkFor } from '@/features/content/access';
import { listPhotos } from '@/features/cases/repo';
import { ensureFullPhotos } from '@/features/drive/fullPhotos';
import { fullPhotosMessage } from '@/features/drive/photosMessage';
import { trackFeature } from '@/features/sync/caseEvents';
import { OutOfCasesCard } from '@/features/cases/editor/ExportCharge';
import type { BlockReason } from '@/features/sync/quotaDialogState';
import { buildShareHtml, type ShareBuildOptions, type ShareScope } from './build';
import { encryptHtml, generateKey, hasWebCrypto } from './crypto';
import { beginBusy } from '@/app/busy';
import { PicturesUnreadableError, assertAllReadable } from '@/features/photos/health/guard';
import { ShareCreateError, createShare, listShares, revokeShare } from './api';
import { allLocalShares, forgetShare, loadShares, rememberShare, type ShareLocal } from './store';
import { ShareLinkCard, useShareStatus } from './ShareLinkCard';
import { ensureShareCharged, useShareCost } from './charge';
import { ShareCostLine } from './ShareCostLine';

/** The encrypted page is this much larger than the page itself: "CCS1" (4) + iv (12) + tag (16). */
const ENCRYPTION_OVERHEAD = 32;

type Step = 'photos' | 'building' | 'encrypting' | 'charging' | 'uploading';
type Phase = { kind: 'form' } | { kind: 'busy'; step: Step; progress?: string } | { kind: 'done'; share: ShareLocal; dto: ShareDto; saved: boolean };
type Problem = { kind: 'too_large'; size?: number } | { kind: 'limit_active' } | { kind: 'limit_daily' } | { kind: 'crypto' } | { kind: 'consent' } | { kind: 'photos'; message: string } | { kind: 'failed' }
  /** The case's first link could not be paid for (nothing was charged, nothing was uploaded): no connection, a server problem, or nothing left to pay with. */
  | { kind: 'charge_offline' } | { kind: 'charge_error' } | { kind: 'blocked'; reason: BlockReason };
type Preview = { status: 'building' } | { status: 'ready'; bytes: number; hasFacePhotos: boolean } | { status: 'error' };
interface LiveLink {
  local: ShareLocal;
  dto: ShareDto | null;
}
interface LimitRow {
  dto: ShareDto;
  local: ShareLocal | null;
  label: string;
}

class Cancelled extends Error {}

/** "about 0.6 MB" / "about 80 KB". */
function sizeOf(bytes: number, t: (k: string, o?: Record<string, unknown>) => string): string {
  return bytes >= 100 * 1024 ? t('share.sizeMb', { n: (bytes / (1024 * 1024)).toFixed(1) }) : t('share.sizeKb', { n: Math.max(1, Math.round(bytes / 1024)) });
}

/** "10.4 MB" (no "about": it is a measured size, used in the too-big message). */
const plainSize = (bytes: number): string => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

/** A checkbox row with a 44px tall tap area. */
function CheckRow({ checked, onChange, children, testId }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; testId?: string }) {
  return (
    <label className="flex min-h-11 cursor-pointer select-none items-center gap-2.5 text-[14px] font-medium text-ink">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} className="size-[18px] shrink-0 rounded accent-[var(--accent)]" />
      <span className="min-w-0">{children}</span>
    </label>
  );
}

/**
 * "Share a link": the dentist chooses what to share, the DEVICE builds the page and locks it with a fresh key, and only the locked page goes to
 * the server. The link (with the key after the `#`) is shown here and kept on this device only. One live link per case: a new one replaces the old
 * one unless "Keep the old link too" is ticked.
 */
export function ShareDialog({ open, onOpenChange, c, sp, photos }: { open: boolean; onOpenChange: (open: boolean) => void; c: CaseRecord; sp: Specialty; photos: PhotoRecord[] }) {
  const { t } = useTranslation();
  const online = useSession((s) => s.online);
  const status = useShareStatus();
  const lang: 'en' | 'ar' = c.output?.lang === 'ar' ? 'ar' : 'en';

  const [phase, setPhase] = useState<Phase>({ kind: 'form' });
  const [scope, setScope] = useState<ShareScope>('highlights');
  const [showPatient, setShowPatient] = useState(false);
  const [consent, setConsent] = useState(false);
  const [needConsent, setNeedConsent] = useState(false);
  const [keepOld, setKeepOld] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [previews, setPreviews] = useState<Partial<Record<ShareScope, Preview>>>({});
  const [links, setLinks] = useState<LiveLink[]>([]);
  const [linksLoading, setLinksLoading] = useState(true);
  const [limitRows, setLimitRows] = useState<LimitRow[] | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  const alive = useRef(true);
  const gen = useRef(0);
  const run = useRef<{ cancelled: boolean } | null>(null);
  const started = useRef(new Set<ShareScope>());
  const hideRef = useRef(true);
  hideRef.current = !showPatient;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (run.current) run.current.cancelled = true;
    };
  }, []);

  /** The brand and free-trial line the way the export gives them. */
  const journey = useGlobalFeatures().journey;
  const extras = useCallback((): Pick<ShareBuildOptions, 'brand' | 'watermark' | 'journey'> => {
    const settings = useSettings.getState();
    const features = useSession.getState().licence?.features;
    return {
      brand: features?.branding === false ? undefined : { clinic: settings.clinic, logoDataUrl: settings.logoDataUrl },
      watermark: features?.watermark ? watermarkFor(useContent.getState().doc, lang) : null,
      journey,
    };
  }, [lang, journey]);

  /** Build a scope once, only to know its size and whether a face is on it (the real page is built again when the link is made). */
  const startPreview = useCallback(
    (which: ShareScope) => {
      if (started.current.has(which)) return;
      started.current.add(which);
      const mine = gen.current;
      setPreviews((p) => ({ ...p, [which]: { status: 'building' } }));
      buildShareHtml(c, sp, photos, { hidePatient: hideRef.current, scope: which, ...extras() }).then(
        (b) => mine === gen.current && alive.current && setPreviews((p) => ({ ...p, [which]: { status: 'ready', bytes: b.bytes + ENCRYPTION_OVERHEAD, hasFacePhotos: b.hasFacePhotos } })),
        () => mine === gen.current && alive.current && setPreviews((p) => ({ ...p, [which]: { status: 'error' } })),
      );
    },
    [c, sp, photos, extras],
  );

  /** The case's links on this device, matched with what the server knows (dead ones are dropped quietly). */
  const refresh = useCallback(async () => {
    const mine = gen.current;
    const local = await loadShares(c.id);
    let list: ListSharesResponse | null = null;
    if (useSession.getState().online) {
      try {
        list = await listShares();
      } catch {
        list = null;
      }
    }
    if (mine !== gen.current || !alive.current) return list;
    const byId = new Map((list?.shares ?? []).map((s) => [s.id, s]));
    const live = list ? local.filter((l) => byId.has(l.shareId)) : local.filter((l) => l.diesAt > Date.now());
    if (list) for (const l of local) if (!byId.has(l.shareId)) void forgetShare(c.id, l.shareId).catch(() => undefined);
    setLinks(live.map((l) => ({ local: l, dto: byId.get(l.shareId) ?? null })));
    setLinksLoading(false);
    return list;
  }, [c.id]);

  // One anonymous "dialog opened" count per opening (the ref also keeps development's double effect from counting twice).
  const countedOpen = useRef(false);
  useEffect(() => {
    if (!open) {
      countedOpen.current = false;
      return;
    }
    if (countedOpen.current) return;
    countedOpen.current = true;
    void trackFeature('share_link_open', c.specialty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Every time the dialog opens: start fresh, look for the case's links, and measure the highlights.
  useEffect(() => {
    if (!open) return;
    gen.current += 1;
    started.current = new Set();
    run.current = null;
    setPhase({ kind: 'form' });
    setScope('highlights');
    setShowPatient(false);
    setConsent(false);
    setNeedConsent(false);
    setKeepOld(false);
    setProblem(null);
    setPreviews({});
    setLinks([]);
    setLimitRows(null);
    setLinksLoading(true);
    void refresh();
    startPreview('highlights');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, c.id]);

  const busy = phase.kind === 'busy';
  const selected = previews[scope];
  const facesKnown = selected?.status === 'ready' && selected.hasFacePhotos;
  const showConsent = facesKnown || needConsent;
  // What the first link of a never-charged case uses (nothing for a charged case). A used-up free trial is a local stop; a used-up plan still asks the server.
  const cost = useShareCost(c);
  const canCreate = online && !busy && (!showConsent || consent) && !(cost.kind === 'blocked' && cost.reason === 'trial_exhausted');

  const handleOpenChange = (o: boolean) => {
    // Closing while the page is being made stops it; once the upload has started it cannot be taken back (see `create`).
    if (!o && run.current) run.current.cancelled = true;
    onOpenChange(o);
  };

  const pickScope = (s: ShareScope) => {
    setScope(s);
    setNeedConsent(false);
    setProblem((p) => (p?.kind === 'too_large' || p?.kind === 'consent' ? null : p));
    startPreview(s);
  };

  const loadLimitRows = async () => {
    const list = await refresh();
    if (!list || !alive.current) return;
    const locals = await allLocalShares(); // never throws
    const byId = new Map(locals.map((l) => [l.shareId, l]));
    const names = new Map<string, string>();
    try {
      const cases = await db.cases.bulkGet([...new Set(locals.map((l) => l.caseId))]);
      for (const k of cases) if (k) names.set(k.id, k.patient.name || k.casetype || '');
    } catch {
      /* the names are only a help */
    }
    if (!alive.current) return;
    setLimitRows(
      list.shares.map((dto) => {
        const local = byId.get(dto.id) ?? null;
        return { dto, local, label: local ? names.get(local.caseId) ?? '' : '' };
      }),
    );
  };

  const create = async () => {
    if (!canCreate) return;
    const mine = { cancelled: false };
    run.current = mine;
    setProblem(null);
    setLimitRows(null);
    const guard = () => {
      if (mine.cancelled || !alive.current) throw new Cancelled();
    };
    const back = (p: Problem) => {
      if (!alive.current || mine.cancelled) return;
      setProblem(p);
      setPhase({ kind: 'form' });
    };
    // Building, encrypting and uploading the page, and keeping its key: a reload in the middle would lose the key of a link that exists.
    const endBusy = beginBusy('share');
    try {
      if (!hasWebCrypto()) return back({ kind: 'crypto' });
      setPhase({ kind: 'busy', step: 'photos' });
      try {
        await ensureFullPhotos(c.id, { onProgress: (done, total) => alive.current && setPhase({ kind: 'busy', step: 'photos', progress: `${Math.min(done + 1, total)} / ${total}` }) });
      } catch (e) {
        guard();
        return back({ kind: 'photos', message: fullPhotosMessage(e, t) });
      }
      guard();
      const fresh = await listPhotos(c.id);
      guard();
      // A stuck picture reader makes the build hang or fail with nothing to show: say so before anything is built, charged or uploaded.
      await assertAllReadable(fresh);
      guard();
      setPhase({ kind: 'busy', step: 'building' });
      const built = await buildShareHtml(c, sp, fresh, { hidePatient: !showPatient, scope, ...extras() });
      guard();
      if (built.hasFacePhotos && !consent) {
        setNeedConsent(true);
        return back({ kind: 'consent' });
      }
      const total = built.bytes + ENCRYPTION_OVERHEAD;
      if (total > SHARE_MAX_BYTES) return back({ kind: 'too_large', size: total });

      setPhase({ kind: 'busy', step: 'encrypting' });
      const { key, keyB64 } = await generateKey();
      const bytes = await encryptHtml(built.html, key);
      guard();

      // A case that was never charged pays for its first link NOW, before anything leaves this device: it counts as the case's export (see ./charge.ts). The answer is saved on
      // the case before going on, so an upload that fails and is tried again, or an export afterwards, never charges a second time.
      setPhase({ kind: 'busy', step: 'charging' });
      const paid = await ensureShareCharged(c, fresh);
      if (!paid.ok) return back(paid.why === 'no_allowance' ? { kind: 'blocked', reason: paid.reason } : paid.why === 'offline' ? { kind: 'charge_offline' } : { kind: 'charge_error' });
      guard();

      // A new link replaces the old one of this case (unless the dentist wants both). A link that could not be stopped keeps its key here,
      // so it can still be shown and removed later.
      if (!keepOld) {
        for (const old of links) {
          try {
            await revokeShare(old.local.shareId);
            await forgetShare(c.id, old.local.shareId);
          } catch {
            /* the new link is made anyway */
          }
        }
      }
      guard();
      setPhase({ kind: 'busy', step: 'uploading' });
      const dto = await createShare(bytes);
      const share: ShareLocal = { shareId: dto.id, caseId: c.id, key: keyB64, hidePatient: !showPatient, scope, createdAt: dto.createdAt, diesAt: dto.diesAt };
      let saved = true;
      try {
        await rememberShare(share);
      } catch {
        saved = false;
      }
      void trackFeature('share_link', c.specialty);
      if (mine.cancelled || !alive.current) {
        // The dentist closed the dialog while the bytes were already on their way: the link exists and its key is kept.
        toast(t('share.cancelledLate'));
        return;
      }
      setPhase({ kind: 'done', share, dto, saved });
      setLinks([{ local: share, dto }, ...(keepOld ? links : [])]);
    } catch (e) {
      if (e instanceof Cancelled) return;
      if (e instanceof PicturesUnreadableError) return back({ kind: 'photos', message: t('photoHealth.shareBlocked') });
      if (e instanceof ShareCreateError) {
        if (e.reason === 'limit_active') {
          back({ kind: 'limit_active' });
          void loadLimitRows();
        } else back(e.reason === 'limit_daily' ? { kind: 'limit_daily' } : { kind: 'too_large' });
        return;
      }
      back((e as Error)?.message === 'web_crypto_missing' ? { kind: 'crypto' } : { kind: 'failed' });
    } finally {
      endBusy();
      if (run.current === mine) run.current = null;
    }
  };

  /** Ask, then stop a link for good. True when it is gone. */
  const removeLink = async (shareId: string, caseId: string | null): Promise<boolean> => {
    const ok = await confirmDialog({ title: t('share.remove.title'), body: t('share.remove.body'), confirmLabel: t('share.remove.confirm'), danger: true });
    if (!ok) return false;
    setRemoving(shareId);
    try {
      await revokeShare(shareId);
      if (caseId) await forgetShare(caseId, shareId).catch(() => undefined);
      toast(t('share.remove.done'), { tone: 'ok' });
      return true;
    } catch {
      toast(t('share.remove.failed'), { tone: 'error' });
      return false;
    } finally {
      if (alive.current) setRemoving(null);
    }
  };

  const removeOfThisCase = async (l: LiveLink) => {
    if (!(await removeLink(l.local.shareId, c.id)) || !alive.current) return;
    setPhase({ kind: 'form' });
    await refresh();
  };
  const removeFromLimit = async (row: LimitRow) => {
    if (!(await removeLink(row.dto.id, row.local?.caseId ?? null)) || !alive.current) return;
    const list = await refresh();
    if (list && list.active < list.max) {
      setProblem(null);
      setLimitRows(null);
    } else await loadLimitRows();
  };

  /* ------------------------------ pieces ------------------------------ */

  const progressText = phase.kind === 'busy' ? `${t(`share.progress.${phase.step}`)}${phase.progress ? ` ${phase.progress}` : ''}` : '';

  const problemBox = problem && (
    <div role="alert" className="flex flex-col gap-3 rounded-xl border border-danger/30 bg-danger-soft p-3" data-testid="share-problem" data-problem={problem.kind}>
      <p className="flex items-start gap-2 text-[13.5px] leading-snug text-ink">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
        <span>
          {problem.kind === 'too_large' && (problem.size ? t('share.error.tooLarge', { size: plainSize(problem.size), max: plainSize(SHARE_MAX_BYTES) }) : t('share.error.tooLargeServer'))}
          {problem.kind === 'limit_active' && t('share.error.limitActive', { count: SHARE_MAX_ACTIVE })}
          {problem.kind === 'limit_daily' && t('share.error.limitDaily')}
          {problem.kind === 'crypto' && t('share.error.crypto')}
          {problem.kind === 'consent' && t('share.error.consent')}
          {problem.kind === 'photos' && problem.message}
          {problem.kind === 'failed' && t('share.error.failed')}
          {problem.kind === 'charge_offline' && t('share.cost.offlineBlock')}
          {problem.kind === 'charge_error' && t('share.cost.errorBlock')}
        </span>
      </p>
      {problem.kind === 'too_large' && scope === 'full' && (
        <div>
          <Button size="sm" onClick={() => pickScope('highlights')}>
            {t('share.error.tryHighlights')}
          </Button>
        </div>
      )}
      {(problem.kind === 'failed' || problem.kind === 'photos' || problem.kind === 'charge_offline' || problem.kind === 'charge_error') && (
        <div>
          <Button size="sm" disabled={!canCreate} onClick={() => void create()}>
            {t('share.error.retry')}
          </Button>
        </div>
      )}
      {problem.kind === 'limit_active' && (
        <ul className="flex flex-col divide-y divide-line rounded-lg bg-surface" data-testid="share-limit-list">
          {(limitRows ?? []).map((row) => (
            <li key={row.dto.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2" data-share-id={row.dto.id}>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13.5px] font-semibold text-ink" dir="auto">
                  {row.local ? row.label || t('share.status.made', { date: new Date(row.dto.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) }) : t('share.otherDevice')}
                </div>
                <div className="text-[12px] text-ink-3">{status(row.local, row.dto)}</div>
              </div>
              <Button size="sm" variant="ghost" className="text-danger hover:text-danger" icon={<Trash2 className="size-4" aria-hidden />} loading={removing === row.dto.id} onClick={() => void removeFromLimit(row)}>
                {t('share.link.remove')}
              </Button>
            </li>
          ))}
          {limitRows === null && (
            <li className="flex items-center gap-2 px-3 py-2 text-[13px] text-ink-3" role="status">
              <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
              {t('share.checking')}
            </li>
          )}
        </ul>
      )}
    </div>
  );

  const scopeCard = (s: ShareScope) => {
    const on = scope === s;
    const pv = previews[s];
    return (
      <label
        key={s}
        className={cx(
          'flex min-h-11 cursor-pointer flex-col gap-1 rounded-xl border p-3 transition-colors duration-150 has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-accent/30',
          on ? 'border-accent bg-accent-soft/40' : 'border-line hover:border-line-strong',
        )}
      >
        <input type="radio" name="share-scope" value={s} checked={on} onChange={() => pickScope(s)} className="sr-only" data-testid={`share-scope-${s}`} />
        <span className="flex items-center gap-2 text-[14.5px] font-bold text-ink">
          <span aria-hidden className={cx('grid size-4 shrink-0 place-items-center rounded-full border-2', on ? 'border-accent' : 'border-line-strong')}>
            {on && <span className="size-2 rounded-full bg-accent" />}
          </span>
          {t(`share.${s}`)}
        </span>
        <span className="text-[12.5px] leading-snug text-ink-3">{t(`share.${s}Hint`)}</span>
        <span className="min-h-[1.2em] text-[12.5px] font-semibold text-ink-2 tnum" data-testid={`share-size-${s}`}>
          {pv?.status === 'ready' ? (
            sizeOf(pv.bytes, t)
          ) : pv?.status === 'building' ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-ink-3">
              <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
              {t('share.measuring')}
            </span>
          ) : null}
        </span>
      </label>
    );
  };

  const body =
    phase.kind === 'done' ? (
      <div className="flex flex-col gap-3 pt-1" data-testid="share-done">
        <div role="status" className="rounded-xl bg-ok-soft p-3">
          <div className="text-[14.5px] font-bold text-ok">{t('share.ready')}</div>
          <p className="mt-0.5 text-[13.5px] leading-snug text-ink-2">{t('share.readyHint')}</p>
        </div>
        {!phase.saved && (
          <p role="alert" className="flex items-start gap-2 rounded-xl border border-warn/30 bg-warn-soft p-3 text-[13.5px] leading-snug text-ink">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
            {t('share.link.notSaved')}
          </p>
        )}
        <ShareLinkCard share={phase.share} dto={phase.dto} lang={lang} specialty={c.specialty} removing={removing === phase.share.shareId} onRemove={() => void removeOfThisCase({ local: phase.share, dto: phase.dto })} />
        <p className="flex items-start gap-2 text-[12.5px] leading-snug text-ink-3">
          <Clock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {t('share.lifetime')}
        </p>
      </div>
    ) : (
      <div className="flex flex-col gap-4 pt-1">
        <p className="flex items-start gap-2 text-[13.5px] leading-snug text-ink-2">
          <Clock className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
          {t('share.lifetime')}
        </p>

        {linksLoading && online ? (
          <p className="flex items-center gap-2 text-[13px] text-ink-3" role="status">
            <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
            {t('share.checking')}
          </p>
        ) : (
          links.length > 0 && (
            <section className="flex flex-col gap-2.5" aria-label={t('share.existingTitle')} data-testid="share-existing">
              {links.map((l) => (
                <ShareLinkCard key={l.local.shareId} share={l.local} dto={l.dto} lang={lang} specialty={c.specialty} title={t('share.existingTitle')} removing={removing === l.local.shareId} onRemove={() => void removeOfThisCase(l)} />
              ))}
              <p className="text-[12.5px] leading-snug text-ink-3">{t('share.replaceNote')}</p>
              <CheckRow checked={keepOld} onChange={setKeepOld} testId="share-keep">
                {t('share.keepOld')}
              </CheckRow>
            </section>
          )
        )}

        <fieldset className="min-w-0" disabled={busy}>
          <legend className="mb-2 text-[13px] font-semibold text-ink-2">{t('share.scopeLabel')}</legend>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t('share.scopeLabel')}>
            {scopeCard('highlights')}
            {scopeCard('full')}
          </div>
        </fieldset>

        <div className="flex flex-col gap-1">
          <Switch checked={showPatient} onChange={setShowPatient} label={t('share.showPatient')} disabled={busy} />
          <p className="ms-[52px] text-[12.5px] leading-snug text-ink-3">{t('share.showPatientHint')}</p>
        </div>

        {showConsent && (
          <div className="rounded-xl border border-warn/30 bg-warn-soft p-3" data-testid="share-consent">
            <p className="flex items-start gap-2 text-[13.5px] leading-snug text-ink-2">
              <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
              {t('exportStyle.consentBody')}
            </p>
            <CheckRow checked={consent} onChange={setConsent} testId="share-consent-check">
              {t('exportStyle.consentContinue')}
            </CheckRow>
          </div>
        )}

        {/* What the first link of this case uses, right above the button (nothing is said for a case that is already charged). The "nothing left" card is not shown twice. */}
        {problem?.kind !== 'blocked' && !busy && <ShareCostLine plan={cost} />}

        {problem?.kind === 'blocked' ? <OutOfCasesCard message={t(problem.reason === 'trial_exhausted' ? 'share.cost.blockedTrial' : 'share.cost.blockedLimit')} /> : problemBox}

        {busy && (
          <p className="flex items-center gap-2 text-[14px] font-medium text-ink-2" role="status" aria-live="polite" data-testid="share-progress">
            <LoaderCircle className="size-4 animate-spin text-accent motion-reduce:animate-none" aria-hidden />
            {progressText}
          </p>
        )}
        {!online && (
          <p className="text-[13px] leading-snug text-warn" role="status" data-testid="share-offline">
            {t('share.offline')}
          </p>
        )}
      </div>
    );

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      title={t('share.title')}
      description={t('share.intro')}
      size="md"
      footer={
        phase.kind === 'done' ? (
          <Button variant="primary" onClick={() => handleOpenChange(false)}>
            {t('common.done')}
          </Button>
        ) : (
          <>
            {busy && (
              <Button variant="ghost" onClick={() => handleOpenChange(false)}>
                {t('common.cancel')}
              </Button>
            )}
            <Button variant="primary" loading={busy} disabled={!canCreate && !busy} onClick={() => void create()} data-testid="share-create">
              {t('share.create')}
            </Button>
          </>
        )
      }
    >
      {body}
    </Dialog>
  );
}
