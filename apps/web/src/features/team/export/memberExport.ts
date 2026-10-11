import { publicOrigin } from '@/app/publicAddress';
import type { LicenceClaims } from '@casecapture/shared';
import { useSettings } from '@/app/stores';
import { beginBusy } from '@/app/busy';
import type { CaseCharge, CaseRecord, OutputFormat, PhotoRecord } from '@/domain/types';
import { useSession } from '@/features/auth/session';
import { newCaseOutput, planCodeOf, resolveOutput, watermarkFor } from '@/features/content/access';
import { useContent } from '@/features/content/store';
import { DEFAULT_OUTPUT } from '@/features/cases/repo';
import { combineFeatures } from '@/features/appconfig/features';
import { useAppConfig } from '@/features/appconfig/store';
import { generateFiles, type GeneratedFile } from '@/features/export/generate';
import { madeWith, madeWithEnabled } from '@/features/export/madeWith';
import type { StoryFile } from '@/features/export/stories/makeStories';
import { trackFeature } from '@/features/sync/caseEvents';
import { asksServerWhenBlocked, chargeAfterExport, planForCase, type ExportPlan } from '@/features/sync/charge';
import { pendingChargeCount } from '@/features/sync/exportPlan';
import { countRuleOf, currentLicence } from '@/features/sync/gate';
import { authoriseExport } from '@/features/sync/onlineCharge';
import type { BlockReason } from '@/features/sync/quotaDialogState';
import { isApiError } from '@/features/auth/api';
import { teamApi, isGone, isOffline, type TeamApi } from '../api';
import { caseFromBody, parseSharedBody, specialtyOf, type SharedBody } from '../body';
import { getCaseRow, getPhotoRow, patchCaseRow, putPhotoRow } from '../cache';
import { membersFromRoster } from '../creditRoster';
import { exportRefFor, openBytes } from '../crypto';
import { importTeamKey, ledCaseOf, teamKeyText } from '../keys';

/**
 * A colleague exports a shared case (when the lead allows it): the PowerPoint, PDF or web page of THEIR copy, with THEIR clinic's brand, paid with one
 * credit of THEIR own.
 *
 * It is the normal export flow with four differences, all on purpose:
 *  - the case is a temporary one (`team:<id>`) made from the shared copy and never saved: nothing is written to `db.cases`;
 *  - the specialty is the lead's snapshot inside the body (a colleague's own template may differ), and the output settings are the colleague's own;
 *  - the charge is a normal `export` charge whose reference is `exportRefFor(teamCaseId)` passed explicitly (never the case's `syncId`), the "photos were
 *    replaced" guard is off (the pictures are the lead's, not the colleague's), and it is remembered in the cached case row so a re-export inside the
 *    free window costs nothing;
 *  - the files carry the "Treatment team" credit (from the roster this device keeps for the case);
 *  - no "case exported" usage event: that would create a fingerprint for a case that is not theirs (the `team_export` event counts it instead).
 */

export type ExportRefusal =
  | { ok: false; why: 'locked' }
  /** The lead switched exporting off for this case (or this is the lead's own case: the normal export is used there). */
  | { ok: false; why: 'not_allowed' }
  /** The case is gone for this person (removed, stopped, expired). */
  | { ok: false; why: 'gone' }
  | { ok: false; why: 'offline' }
  /** Nothing covers the credit: the "out of cases" dialog has been opened. */
  | { ok: false; why: 'no_allowance'; reason: BlockReason }
  /** The case or its pictures could not be read, or no file could be made. `charged`: the credit was already taken (trying again is free). */
  | { ok: false; why: 'error'; charged: boolean };

export type ExportResult = { ok: true; files: GeneratedFile[]; stories: StoryFile[]; charged: boolean; errors: { format: OutputFormat | 'stories'; message: string }[] } | ExportRefusal;

export interface MemberExportDeps {
  api?: TeamApi;
  now?: () => number;
  /** The pictures of the case as records (default: downloaded, opened and kept on this device). */
  loadPhotos?: (teamCaseId: string, body: SharedBody, key: CryptoKey) => Promise<PhotoRecord[]>;
  /** The file builder (default: the app's own `generateFiles`). */
  generate?: typeof generateFiles;
  /** The charge step (default: `authoriseExport`). */
  authorise?: typeof authoriseExport;
  /** The licence card (default: the signed-in one). */
  claims?: () => Promise<LicenceClaims | null>;
}

export interface MemberExportOptions {
  /** The language of the files (default: the owner's export default). */
  lang?: 'en' | 'ar';
  deps?: MemberExportDeps;
  onStep?: (step: 'photos' | 'credit' | OutputFormat | 'stories' | 'prepare') => void;
}

const bytesBlob = (bytes: Uint8Array): Blob => new Blob([bytes as BlobPart], { type: 'image/jpeg' });

/** The case's pictures as records for the file builders: downloaded once, opened on this device, kept in the cache. */
async function realLoadPhotos(api: TeamApi, now: () => number, teamCaseId: string, body: SharedBody, key: CryptoKey): Promise<PhotoRecord[]> {
  const { shrinkImage } = await import('@/features/photos/shrink');
  const out: PhotoRecord[] = [];
  let order = 0;
  for (const p of body.photos) {
    let blob = (await getPhotoRow(teamCaseId, p.id))?.blob;
    if (!blob) {
      blob = bytesBlob(await openBytes(await api.getBlob(teamCaseId, p.blobId), key));
      await putPhotoRow(teamCaseId, p.id, blob, now());
    }
    const small = await shrinkImage(blob, 480, 0.8, 'image/jpeg');
    const stamp = now();
    out.push({ id: p.id, caseId: `team:${teamCaseId}`, name: 'photo.jpg', category: p.category, order: order++, cover: !!p.cover, w: p.w, h: p.h, blob, thumb: small?.blob ?? blob, mime: 'image/jpeg', createdAt: stamp, updatedAt: stamp });
  }
  return out;
}

/**
 * Export the shared case in the given formats. Never throws: every way it can fail is a refusal the screen can word. Nothing is charged until the files can
 * be built (the case and its pictures are read first), and a credit that was taken is remembered at once, so a failed build is retried for free.
 */
export async function exportSharedCase(teamCaseId: string, formats: readonly OutputFormat[], opts: MemberExportOptions = {}): Promise<ExportResult> {
  const deps = opts.deps ?? {};
  const api = deps.api ?? teamApi;
  const now = deps.now ?? (() => Date.now());
  const endBusy = beginBusy('export');
  try {
    const keyText = await teamKeyText(teamCaseId);
    if (!keyText) return { ok: false, why: 'locked' };
    // The lead's own case is exported the usual way, from the editor.
    if ((await ledCaseOf(teamCaseId))?.team) return { ok: false, why: 'not_allowed' };
    const key = await importTeamKey(keyText);
    const row = await getCaseRow(teamCaseId);
    const body = parseSharedBody(row?.body);
    if (!body) return { ok: false, why: 'error', charged: false };

    // Whether the lead still allows it: asked fresh when online (it may have just been switched off), else what this device last saw.
    let allow = (row?.dto as { allowExport?: boolean } | undefined)?.allowExport !== false;
    try {
      allow = (await api.open(teamCaseId, Number.MAX_SAFE_INTEGER)).case.allowExport;
    } catch (e) {
      if (isGone(e)) return { ok: false, why: 'gone' };
      if (!isOffline(e)) return { ok: false, why: 'error', charged: false };
    }
    if (!allow) return { ok: false, why: 'not_allowed' };

    // What it costs: the same plan as any export, with the photo-reuse guard off (the pictures are the lead's).
    const claims = await (deps.claims ?? currentLicence)();
    const charge = (row?.exportCharge as CaseCharge | undefined) ?? null;
    const plan: ExportPlan = planForCase(
      { charge, countedAt: charge ? charge.chargedAt : null },
      { claims, countRule: countRuleOf(claims), pendingLocal: await pendingChargeCount(), now: now(), currentHashes: null },
    );
    // The licence card says nothing covers it. A used-up free trial stops here, as it does in the editor's export (the charge step is not asked then, and would
    // let it through); a used-up PLAN still asks the server below, because a renewal that was already paid for starts in that very call.
    if (plan.kind === 'blocked' && !asksServerWhenBlocked(plan)) return { ok: false, why: 'no_allowance', reason: plan.reason };
    const ref = exportRefFor(teamCaseId);
    const oldCard = plan.kind === 'open' && !charge && !!useSession.getState().licence;
    opts.onStep?.('credit');
    const auth = await (deps.authorise ?? authoriseExport)(plan, { id: `team:${teamCaseId}`, syncId: ref }, oldCard);
    if (!auth.ok) {
      if (auth.why === 'no_allowance') return { ok: false, why: 'no_allowance', reason: auth.reason };
      if (auth.why === 'offline') return { ok: false, why: 'offline' };
      return { ok: false, why: 'error', charged: false };
    }
    let charged = false;
    if (auth.charge) {
      // The credit is spent: remember it at once, so a failed build or a closed tab never costs a second credit.
      await patchCaseRow(teamCaseId, { exportCharge: chargeAfterExport(auth.charge.cycle, auth.charge.chargedAt, []) });
      charged = true;
    }

    try {
      opts.onStep?.('photos');
      const photos = await (deps.loadPhotos ? deps.loadPhotos(teamCaseId, body, key) : realLoadPhotos(api, now, teamCaseId, body, key));
      const doc = useContent.getState().doc;
      const planCode = planCodeOf(useSession.getState().licence);
      const base: CaseRecord = caseFromBody(body, teamCaseId);
      // The colleague's own look: the owner's export defaults for their plan, in their language. The lead's settings never travel.
      const lang = opts.lang ?? DEFAULT_OUTPUT.lang;
      const output = resolveOutput({ ...DEFAULT_OUTPUT, ...newCaseOutput(doc, planCode), formats: [...formats], lang }, doc, planCode).output;
      const c: CaseRecord = { ...base, output };
      const sp = specialtyOf(body);
      const { ensureCaseTools } = await import('@/features/specialties/widgets/registry');
      await ensureCaseTools(c, sp.widgets);
      const licence = useSession.getState().licence;
      const settings = useSettings.getState();
      const features = combineFeatures(licence?.globalFeatures, useAppConfig.getState().config?.globalFeatures);
      // The "Treatment team" credit, on by default: the people of the shared case as this device last saw them (its cached roster; no network, and a missing
      // roster just means no credit). The lead's own switch is not here: the colleague's files follow the colleague's own slide list.
      const team = await membersFromRoster(row?.roster, key);
      const { files, errors, stories } = await (deps.generate ?? generateFiles)(c, sp, photos, {
        formats: [...formats],
        team,
        journey: features.journey,
        brand: licence?.features?.branding === false ? undefined : { clinic: settings.clinic, logoDataUrl: settings.logoDataUrl },
        watermark: licence?.features?.watermark ? watermarkFor(doc, c.output.lang) : null,
        madeWith: madeWithEnabled(licence, settings.showMadeWith) ? madeWith(c.output.lang, publicOrigin()) : null,
        stories: c.output.style === 'social',
        onStep: opts.onStep,
      });
      if (!files.length) return { ok: false, why: 'error', charged: charged || !!charge };
      void trackFeature('team_export');
      return { ok: true, files, stories: stories ?? [], charged, errors };
    } catch (e) {
      if (isApiError(e) && isGone(e)) return { ok: false, why: 'gone' };
      console.warn('Shared case: the export could not be made', e instanceof Error ? e.message : 'unknown');
      return { ok: false, why: 'error', charged: charged || !!charge };
    }
  } finally {
    endBusy();
  }
}
