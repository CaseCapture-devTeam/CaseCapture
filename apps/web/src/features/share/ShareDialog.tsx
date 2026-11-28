import { dateText } from '@/lib/dates';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Clock, LoaderCircle, TriangleAlert } from 'lucide-react';
import { SHARE_MAX_BYTES, shareSlugFrom, type ShareDto } from '@casecapture/shared';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { db } from '@/storage/db';
import { Button, Switch, cx } from '@/ui/primitives';
import { Dialog, confirmDialog, toast } from '@/ui/overlays';
import { useSession } from '@/features/auth/session';
import { useSettings } from '@/app/stores';
import { ChatPreviewBlock } from '@/features/chatPreview/ChatPreviewBlock';
import { ensureAgreement } from '@/features/agreement/agreement';
import { isFacePhoto } from '@/features/agreement/logic';
import { choiceToKeep, initialPreviewPick, previewWords, usablePreviewPhotos } from '@/features/chatPreview/model';
import { commitPreviewPhoto, sendPreview } from '@/features/chatPreview/sync';
import { useGlobalFeatures } from '@/features/appconfig/store';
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
import { ShareCreateError, createShare, listShares, putShareOptions, putSharePdf, registerShareExtra, revokeShare } from './api';
import { isApiError } from '@/features/auth/api';
import { ExtraSheet, FullBox, LimitMeter, limitsFrom, type LimitRowData, type ShareLimits } from './ShareLimitUi';
import { DEFAULT_OPTIONS, ShareOptionsPanel, passwordOk, useHandle, type LinkOptions } from './ShareOptionsPanel';
import { chargeShareDownload, chargeShareExtra, newExtraId } from './credits';
import { wrapKeyWithPassword } from './pwLock';
import { buildLockedSharePdf } from './pdf';
import { allLocalShares, forgetShare, rememberShare, type ShareLocal } from './store';
import { caseAndBox, syncCaseLinks, type CaseLink } from './known';
import { AppLinkSection } from '@/features/team/link/AppLinkSection';
import { ShareLinkCard, useShareStatus } from './ShareLinkCard';
import { useWhileOpen } from '@/lib/useWhileOpen';
import { ShareLockedCard } from './ShareLockedCard';
import { ensureShareCharged, useShareCost } from './charge';
import { ShareCostLine } from './ShareCostLine';
import { isProPlan, refreshAskAvailable, shareBuildExtras } from './buildExtras';
import { shareIsStale, shareLacksCard, updateSharedCopy } from './update';
import { caseSignature } from './signature';
import { commitShareAuto } from '@/features/pages/commit';
import { useUpdateMessage } from './ShareUpdateBar';

/** The encrypted page is this much larger than the page itself: "CCS1" (4) + iv (12) + tag (16). */
const ENCRYPTION_OVERHEAD = 32;

type Step = 'photos' | 'building' | 'encrypting' | 'charging' | 'uploading' | 'options' | 'pdf';
type Phase = { kind: 'form' } | { kind: 'busy'; step: Step; progress?: string } | { kind: 'done'; share: ShareLocal; dto: ShareDto; saved: boolean };
type Problem = { kind: 'too_large'; size?: number } | { kind: 'limit_active' } | { kind: 'limit_daily' } | { kind: 'crypto' } | { kind: 'photos'; message: string } | { kind: 'failed' }
  /** The case's first link could not be paid for (nothing was charged, nothing was uploaded): no connection, a server problem, or nothing left to pay with. */
  | { kind: 'charge_offline' } | { kind: 'charge_error' } | { kind: 'blocked'; reason: BlockReason };
type Preview = { status: 'building' } | { status: 'ready'; bytes: number; hasFacePhotos: boolean } | { status: 'error' };
type LimitRow = LimitRowData;

class Cancelled extends Error {}

/** The saved choice and the one on screen are the same decision (the same photo; the time of the agreement does not matter once it was given). */
const sameChoice = (a: { id: string } | undefined | null, b: { id: string } | null): boolean => (a?.id ?? null) === (b?.id ?? null);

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
  const { t, i18n } = useTranslation();
  const online = useSession((s) => s.online);
  const status = useShareStatus();
  const lang: 'en' | 'ar' = c.output?.lang === 'ar' ? 'ar' : 'en';

  const [phase, setPhase] = useState<Phase>({ kind: 'form' });
  const [scope, setScope] = useState<ShareScope>('highlights');
  const [showPatient, setShowPatient] = useState(false);
  const [includeFreeText, setIncludeFreeText] = useState(false);
  const includeFreeTextRef = useRef(includeFreeText);
  includeFreeTextRef.current = includeFreeText;
  const [keepOld, setKeepOld] = useState(false);
  // The chat preview (the card a chat app shows): the teeth-only photo picked for it and the patient's agreement. Starts from what the case remembers.
  const [previewPick, setPreviewPick] = useState<string | null>(null);
  const [previewAgreedAt, setPreviewAgreedAt] = useState<number | null>(null);
  const [previewSaving, setPreviewSaving] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [previews, setPreviews] = useState<Partial<Record<ShareScope, Preview>>>({});
  const [links, setLinks] = useState<CaseLink[]>([]);
  const [linksLoading, setLinksLoading] = useState(true);
  const [limitRows, setLimitRows] = useState<LimitRow[] | null>(null);
  const [limits, setLimits] = useState<ShareLimits | null>(null);
  const [options, setOptions] = useState<LinkOptions>(DEFAULT_OPTIONS);
  const [extraSheet, setExtraSheet] = useState<{ renew: LimitRow | null } | null>(null);
  const [extraBusy, setExtraBusy] = useState(false);
  const [extraError, setExtraError] = useState<string | null>(null);
  const [renewing, setRenewing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [updating, setUpdating] = useState<string | null>(null);
  const updateMessage = useUpdateMessage();

  // What the dentist pays for decides what the dialog offers: the server's list says (before it answers, the licence card's plan stands in).
  const pro = limits ? limits.pro : isProPlan();
  const { handle: ownHandle, set: setOwnHandle } = useHandle(pro, open);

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
  const extras = useCallback((): Pick<ShareBuildOptions, 'brand' | 'watermark' | 'journey'> => shareBuildExtras(lang, journey), [lang, journey]);

  /** Build a scope once, only to know its size and whether a face is on it (the real page is built again when the link is made). */
  const startPreview = useCallback(
    (which: ShareScope) => {
      if (started.current.has(which)) return;
      started.current.add(which);
      const mine = gen.current;
      setPreviews((p) => ({ ...p, [which]: { status: 'building' } }));
      buildShareHtml(c, sp, photos, { hidePatient: hideRef.current, scope: which, includeFreeText: which === 'highlights' ? includeFreeTextRef.current : undefined, ...extras() }).then(
        (b) => mine === gen.current && alive.current && setPreviews((p) => ({ ...p, [which]: { status: 'ready', bytes: b.bytes + ENCRYPTION_OVERHEAD, hasFacePhotos: b.hasFacePhotos } })),
        () => mine === gen.current && alive.current && setPreviews((p) => ({ ...p, [which]: { status: 'error' } })),
      );
    },
    [c, sp, photos, extras],
  );

  /**
   * The case's alive links as this device can show them (see ./known.ts): the ones the server names for this case, from ANY device, are brought here (their key is opened from the locked
   * box); the ones this device holds that are no longer alive are dropped quietly.
   */
  const refresh = useCallback(async () => {
    const mine = gen.current;
    const found = await syncCaseLinks(c, { online: useSession.getState().online });
    if (mine !== gen.current || !alive.current) return;
    setLinks(found);
    setLinksLoading(false);
    // The link just made shows the server's newest numbers too (how often it was opened), not only the ones from the moment it was made.
    setPhase((p) => {
      if (p.kind !== 'done') return p;
      const fresh = found.find((l) => l.id === p.share.shareId)?.dto;
      return fresh ? { ...p, dto: fresh } : p;
    });
  }, [c]);

  // The open count is a live number: asked again every 30 s while the dialog stays open and on screen, and when the window gets the focus back.
  useWhileOpen(open && online && phase.kind !== 'busy', () => void refresh());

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
    setIncludeFreeText(false);
    setKeepOld(false);
    // the most fitting photo is picked by itself (the dentist can change it, or choose none: that is remembered)
    setPreviewPick(initialPreviewPick(c, sp, photos));
    setPreviewAgreedAt(c.previewPhoto?.at ?? null);
    setPreviewSaving(false);
    setProblem(null);
    setPreviews({});
    setLinks([]);
    setLimitRows(null);
    setLimits(null);
    setOptions(DEFAULT_OPTIONS);
    setExtraSheet(null);
    setExtraError(null);
    setLinksLoading(true);
    void refresh();
    if (useSession.getState().online) void loadLimits();
    startPreview('highlights');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, c.id]);

  const busy = phase.kind === 'busy';
  const settingsDoctor = useSettings((s) => s.doctor) ?? '';
  /** The choice as it will be kept on the case: a photo only with the patient's agreement. */
  const previewChoice = choiceToKeep(previewPick, previewAgreedAt, usablePreviewPhotos(sp, photos).length);
  /** The line that goes before the link in Copy, WhatsApp and Share (it never names the patient). */
  const previewMessage = useMemo(() => previewWords(c, sp, { kind: 'share', showName: false, settingsDoctor }).message, [c, sp, settingsDoctor]);
  // What the first link of a never-charged case uses (nothing for a charged case). A used-up free trial is a local stop; a used-up plan still asks the server.
  const cost = useShareCost(c);
  // A link of this case that is waiting on another device must be shown BEFORE a new one can be made, so nothing is offered while the case is being looked up.
  // The places are used up when the links that stay (the case's own link is replaced by a new one unless the old one is kept) fill what the plan and the paid extras hold.
  const full = !!limits && limits.active - (keepOld ? 0 : links.length) >= limits.max;
  const canCreate = online && !busy && !linksLoading && !full && passwordOk(options) && !(cost.kind === 'blocked' && cost.reason === 'trial_exhausted');

  const handleOpenChange = (o: boolean) => {
    // Closing while the page is being made stops it; once the upload has started it cannot be taken back (see `create`).
    if (!o && run.current) run.current.cancelled = true;
    onOpenChange(o);
  };

  const pickScope = (s: ShareScope) => {
    setScope(s);
    setProblem((p) => (p?.kind === 'too_large' ? null : p));
    startPreview(s);
  };

  /**
   * What the dentist can hold (the plan, the paid extras, how many links are alive) and the rows of those links for the "full" box. Names come from the cases this device knows (the link's case id on the server
   * names a case by its anonymous sync id, so a link made on another device still shows the case's name here when the case is on this device). Quiet when the server cannot be asked.
   */
  const loadLimits = async () => {
    let list: Awaited<ReturnType<typeof listShares>>;
    try {
      list = await listShares();
    } catch {
      return;
    }
    if (!alive.current) return;
    setLimits(limitsFrom(list));
    const locals = await allLocalShares(); // never throws
    const byId = new Map(locals.map((l) => [l.shareId, l]));
    const names = new Map<string, string>();
    const bySync = new Map<string, string>();
    try {
      const cases = await db.cases.toArray();
      for (const k of cases) {
        const label = k.patient.name || k.casetype || '';
        names.set(k.id, label);
        if (k.syncId) bySync.set(k.syncId.toLowerCase(), label);
      }
    } catch {
      /* the names are only a help */
    }
    if (!alive.current) return;
    setLimitRows(
      list.shares.map((dto) => {
        const local = byId.get(dto.id) ?? null;
        return { dto, local, label: (local ? names.get(local.caseId) : undefined) ?? (dto.caseRef ? bySync.get(dto.caseRef.toLowerCase()) : undefined) ?? '' };
      }),
    );
  };

  const create = async () => {
    if (!canCreate) return;
    const mine = { cancelled: false };
    run.current = mine;
    setProblem(null);
    const guard = () => {
      if (mine.cancelled || !alive.current) throw new Cancelled();
    };
    const back = (p: Problem | null) => {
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
      await refreshAskAvailable(); // a Pro page offers "Ask Dr ..." only when this device can open the questions
      const previewPicked = previewChoice && fresh.find((p) => p.id === previewChoice.id);
      const previewFace = !!previewPicked && isFacePhoto(sp, previewPicked);
      setPhase({ kind: 'busy', step: 'building' });
      const builtAt = Date.now();
      const built = await buildShareHtml(c, sp, fresh, { hidePatient: !showPatient, scope, includeFreeText: scope === 'highlights' ? includeFreeText : undefined, ...extras() });
      guard();
      if ((built.hasFacePhotos || previewFace) && !(await ensureAgreement(t, { caseId: c.id }))) return back(null);
      const total = built.bytes + ENCRYPTION_OVERHEAD;
      if (total > SHARE_MAX_BYTES) return back({ kind: 'too_large', size: total });

      setPhase({ kind: 'busy', step: 'encrypting' });
      const { key, keyB64 } = await generateKey();
      const bytes = await encryptHtml(built.html, key);
      guard();
      // What other devices need to find THIS link: the case's anonymous id and the key locked for the account (never the key itself).
      const { caseRef, keyBox } = await caseAndBox(c, keyB64);
      guard();

      // A case that was never charged pays for its first link NOW, before anything leaves this device: it counts as the case's export (see ./charge.ts). The answer is saved on
      // the case before going on, so an upload that fails and is tried again, or an export afterwards, never charges a second time.
      setPhase({ kind: 'busy', step: 'charging' });
      const paid = await ensureShareCharged(c, fresh);
      if (!paid.ok) return back(paid.why === 'no_allowance' ? { kind: 'blocked', reason: paid.reason } : paid.why === 'offline' ? { kind: 'charge_offline' } : { kind: 'charge_error' });
      guard();

      // A new link replaces the old one of this case (unless the dentist wants both). The SERVER stops every other link it knows for this case, whichever device made it (`replace`).
      // A link it cannot name for the case (made before links knew their case) is stopped here, one by one. A link that could not be stopped keeps its key here,
      // so it can still be shown and removed later.
      const stopped: string[] = [];
      if (!keepOld) {
        for (const old of links) {
          if (old.dto?.caseRef) continue;
          try {
            await revokeShare(old.id);
            await forgetShare(c.id, old.id);
          } catch {
            /* the new link is made anyway */
          }
        }
        for (const old of links) if (old.dto?.caseRef) stopped.push(old.id);
      }
      guard();
      setPhase({ kind: 'busy', step: 'uploading' });
      const dto = await createShare(bytes, { caseRef, keyBox, scope, hidePatient: !showPatient, replace: !keepOld });
      for (const id of stopped) await forgetShare(c.id, id).catch(() => undefined);
      // The card a chat app shows for the new link (best effort: the link exists either way, and the card is sent again with every update of the link).
      if (!sameChoice(c.previewPhoto, previewChoice)) await commitPreviewPhoto(c.id, previewChoice).catch(() => undefined);
      await sendPreview({ kind: 'share', id: dto.id, c, sp, showName: showPatient, photos: fresh, choice: previewChoice });
      const share: ShareLocal = { shareId: dto.id, caseId: c.id, key: keyB64, hidePatient: !showPatient, scope, createdAt: dto.createdAt, diesAt: dto.diesAt, sharedAt: builtAt, sharedSig: caseSignature(c, fresh), ...(built.card ? { card: true as const } : {}) };
      let saved = true;
      try {
        await rememberShare(share);
      } catch {
        saved = false;
      }
      void trackFeature('share_link', c.specialty);

      // The choices of the link that are not part of the page itself, made once the link exists: a Pro link's readable name, its "no expiry" and its password; the viewer's PDF. The link is made either way:
      // a choice that could not be saved is said in a toast and can be tried again from the card.
      let finalDto = dto;
      let finalShare = share;
      if (!mine.cancelled && alive.current && pro && (options.noExpiry || (options.password && options.pw) || ownHandle)) {
        setPhase({ kind: 'busy', step: 'options' });
        try {
          const wrapped = options.password && options.pw ? await wrapKeyWithPassword(keyB64, options.pw) : null;
          const base = ownHandle ? shareSlugFrom(c.casetype || sp.name) || 'case' : null;
          for (let n = 1; n <= 6; n++) {
            const slug = base ? (n === 1 ? base : `${base}-${n}`) : undefined;
            try {
              finalDto = await putShareOptions(dto.id, { ...(options.noExpiry ? { noExpiry: true } : {}), ...(wrapped ? { pwBox: wrapped } : {}), ...(slug ? { slug } : {}) });
              break;
            } catch (e) {
              if (!(isApiError(e) && e.code === 'share_slug_taken' && n < 6)) throw e;
            }
          }
          if (wrapped) {
            finalShare = { ...finalShare, pw: true };
            await rememberShare(finalShare).catch(() => undefined);
          }
        } catch {
          if (alive.current) toast(t('share.income.options.failedSome'), { tone: 'error' });
        }
      }
      if (!mine.cancelled && alive.current && options.download) {
        setPhase({ kind: 'busy', step: 'pdf' });
        try {
          // Pro: included. Anyone else pays one credit for this link first (once per link, on every device).
          const credit = pro ? ({ ok: true } as const) : await chargeShareDownload(dto.id);
          if (!credit.ok) toast(credit.why === 'no_allowance' ? t('share.income.options.downloadNoCredit') : t('share.income.options.downloadFailed'), { tone: 'error' });
          else {
            const pdf = await buildLockedSharePdf(c, sp, fresh, { hidePatient: !showPatient, scope, keyB64, lang, extras: extras() });
            if (pdf === 'too_large') toast(t('share.income.options.downloadTooLarge'), { tone: 'error' });
            else finalDto = await putSharePdf(dto.id, pdf);
          }
        } catch {
          if (alive.current) toast(t('share.income.options.downloadFailed'), { tone: 'error' });
        }
      }
      void loadLimits();
      if (mine.cancelled || !alive.current) {
        // The dentist closed the dialog while the bytes were already on their way: the link exists and its key is kept.
        toast(t('share.cancelledLate'));
        return;
      }
      setPhase({ kind: 'done', share: finalShare, dto: finalDto, saved });
      setLinks([{ id: dto.id, local: finalShare, dto: finalDto }, ...(keepOld ? links : [])]);
    } catch (e) {
      if (e instanceof Cancelled) return;
      if (e instanceof PicturesUnreadableError) return back({ kind: 'photos', message: t('photoHealth.shareBlocked') });
      if (e instanceof ShareCreateError) {
        if (e.reason === 'limit_active') {
          back({ kind: 'limit_active' });
          void loadLimits();
        } else back(e.reason === 'limit_daily' ? { kind: 'limit_daily' } : { kind: 'too_large' });
        return;
      }
      back((e as Error)?.message === 'web_crypto_missing' ? { kind: 'crypto' } : { kind: 'failed' });
    } finally {
      endBusy();
      if (run.current === mine) run.current = null;
    }
  };

  /** "Update the preview of my link": keep the pick on the case and send the card again for each live link of this case (each with its own name switch). */
  const savePreview = async () => {
    const picked = previewChoice && photos.find((p) => p.id === previewChoice.id);
    if (picked && isFacePhoto(sp, picked) && !(await ensureAgreement(t, { caseId: c.id }))) return;
    setPreviewSaving(true);
    try {
      if (!sameChoice(c.previewPhoto, previewChoice)) await commitPreviewPhoto(c.id, previewChoice);
      const targets = links.filter((l) => l.dto);
      if (targets.length === 0) return toast(t('chatPreview.savedNone'));
      const results = await Promise.all(targets.map((l) => sendPreview({ kind: 'share', id: l.id, c, sp, showName: l.local ? !l.local.hidePatient : false, choice: previewChoice })));
      if (!alive.current) return;
      toast(results.every((r) => r === 'sent') ? t('chatPreview.saved') : t('chatPreview.saveFailed'), { tone: results.every((r) => r === 'sent') ? 'ok' : 'error' });
    } catch {
      if (alive.current) toast(t('chatPreview.saveFailed'), { tone: 'error' });
    } finally {
      if (alive.current) setPreviewSaving(false);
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

  /** "Update the shared copy": the same link and key, a new page. Asks first when a face photo is now on the page. */
  const updateCopy = async (l: CaseLink): Promise<void> => {
    if (!l.local) return;
    setUpdating(l.id);
    try {
      const out = await updateSharedCopy({
        c,
        sp,
        local: l.local,
        journey,
        beforeUpload: async (built) => !built.hasFacePhotos || (await ensureAgreement(t, { caseId: c.id })),
      });
      if (!alive.current) return;
      if (out.kind === 'done') toast(t('share.update.done'), { tone: 'ok' });
      else if (out.kind !== 'aborted') toast(updateMessage(out), { tone: 'error' });
      if (out.kind !== 'aborted') await refresh();
    } catch {
      if (alive.current) toast(t('share.update.failed'), { tone: 'error' });
    } finally {
      if (alive.current) setUpdating(null);
    }
  };

  const removeOfThisCase = async (l: CaseLink) => {
    if (!(await removeLink(l.id, c.id)) || !alive.current) return;
    setPhase({ kind: 'form' });
    await refresh();
  };
  const removeFromLimit = async (row: LimitRow) => {
    if (!(await removeLink(row.dto.id, row.local?.caseId ?? null)) || !alive.current) return;
    await refresh();
    setProblem((p) => (p?.kind === 'limit_active' ? null : p));
    await loadLimits();
  };

  /** "One more link" (or its renewal): charge one credit, then register the extra. The same reference is used until it is registered, so a retry never charges twice. */
  const extraRef = useRef<string | null>(null);
  const buyExtra = async (renew: LimitRow | null) => {
    setExtraBusy(true);
    setExtraError(null);
    try {
      const id = (extraRef.current ??= newExtraId());
      const paid = await chargeShareExtra(id);
      if (!paid.ok) {
        extraRef.current = paid.why === 'no_allowance' ? null : extraRef.current;
        setExtraError(paid.why === 'no_allowance' ? t('share.income.noCredit') : paid.why === 'offline' ? t('share.income.extraOffline') : t('share.income.extraFailed'));
        return;
      }
      await registerShareExtra(id, renew?.dto.id);
      extraRef.current = null;
      if (!alive.current) return;
      setExtraSheet(null);
      toast(t(renew ? 'share.income.extraRenewed' : 'share.income.extraBought'), { tone: 'ok' });
      setProblem(null);
      await Promise.all([loadLimits(), refresh()]);
    } catch {
      if (alive.current) setExtraError(t('share.income.extraFailed'));
    } finally {
      if (alive.current) {
        setExtraBusy(false);
        setRenewing(null);
      }
    }
  };

  /* ------------------------------ pieces ------------------------------ */

  const progressText = phase.kind === 'busy' ? `${t(`share.progress.${phase.step}`)}${phase.progress ? ` ${phase.progress}` : ''}` : '';

  const problemBox = problem && (
    <div role="alert" className="flex flex-col gap-3 rounded-xl border border-danger/30 bg-danger-soft p-3" data-testid="share-problem" data-problem={problem.kind}>
      <p className="flex items-start gap-2 text-[13.5px] leading-snug text-ink">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
        <span>
          {problem.kind === 'too_large' && (problem.size ? t('share.error.tooLarge', { size: plainSize(problem.size), max: plainSize(SHARE_MAX_BYTES) }) : t('share.error.tooLargeServer'))}
          {problem.kind === 'limit_active' && t('share.error.limitActive', { count: limits?.max ?? limits?.active ?? 0 })}
          {problem.kind === 'limit_daily' && t('share.error.limitDaily')}
          {problem.kind === 'crypto' && t('share.error.crypto')}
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
        <ShareLinkCard share={phase.share} dto={phase.dto} lang={lang} message={previewMessage} specialty={c.specialty} pro={pro} onDtoChange={(d) => setPhase((p) => (p.kind === 'done' ? { ...p, dto: d } : p))} removing={removing === phase.share.shareId} onRemove={() => void removeOfThisCase({ id: phase.share.shareId, local: phase.share, dto: phase.dto })} />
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
              {links.map((l) =>
                l.local ? (
                  <ShareLinkCard key={l.id} share={l.local} dto={l.dto} lang={lang} message={previewMessage} specialty={c.specialty} title={t('share.existingTitle')} pro={pro} insights onDtoChange={(d) => setLinks((all) => all.map((x) => (x.id === l.id ? { ...x, dto: d } : x)))} onRenewExtra={() => setExtraSheet({ renew: { dto: l.dto!, local: l.local, label: '' } })} renewing={renewing === l.id} removing={removing === l.id} onRemove={() => void removeOfThisCase(l)} update={online ? { stale: shareIsStale(c, l.local), card: pro && shareLacksCard(l.local), busy: updating === l.id, onUpdate: () => void updateCopy(l), auto: { on: c.shareAuto !== false, onChange: (on) => void commitShareAuto(c.id, on) } } : undefined} />
                ) : l.dto ? (
                  <ShareLockedCard key={l.id} dto={l.dto} removing={removing === l.id} onRemove={() => void removeOfThisCase(l)} onUnlocked={() => void refresh()} />
                ) : null,
              )}
              <p className="text-[12.5px] leading-snug text-ink-3">{t('share.replaceNote')}</p>
              <CheckRow checked={keepOld} onChange={setKeepOld} testId="share-keep">
                {t('share.keepOld')}
              </CheckRow>
            </section>
          )
        )}

        {limits && !full && <LimitMeter limits={limits} />}
        {limits && full && (
          <FullBox
            limits={limits}
            rows={limitRows}
            lang={i18n.language}
            status={(row) => status(row.local, row.dto)}
            rowName={(row) => (row.label || (row.local ? t('share.status.made', { date: dateText(row.dto.createdAt, undefined, { day: 'numeric', month: 'short' }) }) : t('share.otherDevice')))}
            removing={removing}
            renewing={renewing}
            onRemove={(row) => void removeFromLimit(row)}
            onExtra={() => {
              setExtraError(null);
              setExtraSheet({ renew: null });
            }}
            onRenew={(row) => {
              setExtraError(null);
              setExtraSheet({ renew: row });
            }}
          />
        )}

        <fieldset className="min-w-0" disabled={busy}>
          <legend className="mb-2 text-[13px] font-semibold text-ink-2">{t('share.scopeLabel')}</legend>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t('share.scopeLabel')}>
            {scopeCard('highlights')}
            {scopeCard('full')}
          </div>
        </fieldset>

        {scope === 'highlights' && (
          <div className="flex flex-col gap-1">
            <CheckRow
              checked={includeFreeText}
              onChange={(v) => {
                setIncludeFreeText(v);
                includeFreeTextRef.current = v;
                started.current.delete('highlights');
                startPreview('highlights');
              }}
              testId="share-free-text"
            >
              {t('share.includeFreeText')}
            </CheckRow>
            <p className="ms-[26px] text-[12.5px] leading-snug text-ink-3">{t('share.includeFreeTextHint')}</p>
          </div>
        )}

        <div className="flex flex-col gap-1">
          <Switch checked={showPatient} onChange={setShowPatient} label={t('share.showPatient')} disabled={busy} />
          <p className="ms-[52px] text-[12.5px] leading-snug text-ink-3">{t('share.showPatientHint')}</p>
        </div>

        <ChatPreviewBlock
          kind="share"
          c={c}
          sp={sp}
          photos={photos}
          showName={showPatient}
          pick={previewPick}
          onPick={(id) => {
            setPreviewPick(id);
            // picking a photo stamps the choice by itself (the patient promise was made once, at sign-up)
            if (id !== previewPick) setPreviewAgreedAt(id ? Date.now() : null);
          }}
          disabled={busy}
          onSave={links.some((l) => l.dto) && online ? () => void savePreview() : undefined}
          saving={previewSaving}
          idPrefix="share-chat-preview"
        />

        <ShareOptionsPanel value={options} onChange={setOptions} pro={pro} disabled={busy} hasHandle={ownHandle === undefined ? undefined : ownHandle !== null} onHandle={setOwnHandle} />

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
      {/* The editable link for another company's system, at the bottom (only where team cases are switched on). */}
      <AppLinkSection c={c} />
      <ExtraSheet open={!!extraSheet} onOpenChange={(o) => !o && !extraBusy && setExtraSheet(null)} renew={!!extraSheet?.renew} busy={extraBusy} error={extraError} onConfirm={() => void buyExtra(extraSheet?.renew ?? null)} />
    </Dialog>
  );
}
