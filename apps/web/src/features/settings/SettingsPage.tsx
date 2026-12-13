import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  Bell,
  Brain,
  ChevronLeft,
  ArrowUpRight,
  ChevronRight,
  CircleUserRound,
  Database,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  ImageUp,
  LayoutTemplate,
  Pin,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { getSpecialty, useSettings, useTheme } from '@/app/stores';
import { useMotionSetting, type MotionSetting } from '@/features/motion/motion';
import type { Specialty } from '@/features/specialties/catalog';
import type { OutputFormat } from '@/domain/types';
import { useLearning } from '@/features/learning/engine';
import type { LearnedItem } from '@/storage/db';
import { db } from '@/storage/db';
import { backupFileName, exportBackup, importBackup } from '@/storage/backup';
import { trackFeature } from '@/features/sync/caseEvents';
import { downloadBlob } from '@/features/export/generate';
import { ExportCheckLink } from '@/features/export/check/ExportCheckLink';
import { cleanWhatsAppNumber } from '@casecapture/shared';
import { setLang } from '@/i18n';
import { PHONE_QUERY, useMediaQuery } from '@/lib/hooks';
import { Button, Card, Checkbox, EmptyState, Field, IconButton, Input, PageHeader, Segmented, SectionTitle, Switch, cx, inputCls } from '@/ui/primitives';
import { confirmDialog, toast } from '@/ui/overlays';
import { AccountTab } from '@/features/auth/AccountTab';
import { useSession } from '@/features/auth/session';
import { madeWithEnabled } from '@/features/export/madeWith';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { slotOf } from '@/features/templates/identity';
import { TEMPLATES_ROUTE } from '@/features/templates/links';
import { SupportCard } from '@/features/support/SupportCard';
import { IssuePrivacyCard } from '@/features/issues/PrivacyCard';
import { SorterPrivacyCard } from '@/features/photos/sorter/PrivacyCard';
import { ReportProblemCard } from '@/features/issues/ReportProblem';
import { NotifySoundRow } from '@/features/push/NotifySoundRow';
import { PushSettingsRow } from '@/features/push/PushSettingsRow';
import { DriveCard } from '@/features/drive/DriveCard';
import { FullPhotosError } from '@/features/drive/fullPhotos';
import { PicturesUnreadableError } from '@/features/photos/health/guard';
import { fullPhotosMessage } from '@/features/drive/photosMessage';
import { PatientRemindersTab } from '@/features/patientPage/retention/PatientRemindersTab';

type TabId = 'account' | 'profile' | 'defaults' | 'learning' | 'reminders' | 'data';
const TAB_IDS: TabId[] = ['account', 'profile', 'defaults', 'learning', 'reminders', 'data'];
const TAB_ICON: Record<TabId, LucideIcon> = { account: CircleUserRound, profile: UserRound, defaults: SlidersHorizontal, learning: Brain, reminders: Bell, data: Database };

/** "My specialty templates" is not a section of Settings any more: it is the second tab of the Cases page. These rows lead there. */
function OpensInCases({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <>
      <ArrowUpRight className={cx('shrink-0 rtl:-scale-x-100', className)} aria-hidden />
      <span className="sr-only">{t('casesTabs.opensInCases')}</span>
    </>
  );
}

export default function SettingsPage() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const { tab: tabParam } = useParams();
  const phone = useMediaQuery(PHONE_QUERY);
  // "Patient reminders" belongs to the patient page: it is there only while the owner has that feature on.
  const patientPageOn = useGlobalFeatures().patientPage;
  const tabIds = TAB_IDS.filter((id) => id !== 'reminders' || patientPageOn);
  const named = (tabIds as string[]).includes(tabParam ?? '') ? (tabParam as TabId) : null;
  // Tablets and desktops always show one section (Profile unless the address names another). A phone shows the list of
  // sections at /settings and one section at /settings/:tab, so deep links and the browser's Back button both work.
  const tab: TabId = named ?? 'profile';
  const section: TabId | null = phone && !named ? null : tab;
  const go = (id: TabId) => nav(`/settings/${id}`, { replace: true });

  // Moving between the list and a section on a phone: focus lands on the Back control, and coming back it returns to the row that was open.
  const backRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLElement>(null);
  const rowRefs = useRef(new Map<TabId, HTMLAnchorElement>());
  const seen = useRef<{ phone: boolean; section: TabId | null } | null>(null);
  useEffect(() => {
    const before = seen.current;
    seen.current = { phone, section };
    // Not on the first render (a deep link must not steal focus), and not when the screen size changed.
    if (!before || !phone || !before.phone || before.section === section) return;
    if (section) backRef.current?.focus();
    else (rowRefs.current.get(before.section!) ?? listRef.current)?.focus();
  }, [phone, section]);

  const content = (
    <div className="min-w-0 flex-1">
      {section === 'account' && <AccountTab />}
      {section === 'profile' && <ProfileTab />}
      {section === 'defaults' && <DefaultsTab />}
      {section === 'learning' && <LearningTab />}
      {section === 'reminders' && <PatientRemindersTab />}
      {section === 'data' && <DataTab />}
      <SupportCard />
      <ReportProblemCard />
    </div>
  );

  if (phone) {
    return (
      <div className="mx-auto w-full max-w-[1100px] px-4 py-6">
        {section && (
          <button
            ref={backRef}
            type="button"
            onClick={() => nav('/settings')}
            className="-ms-2 mb-2 inline-flex h-11 items-center gap-1 rounded-xl pe-3 ps-1.5 text-[14.5px] font-semibold text-accent-text transition-colors duration-150 hover:bg-surface-2"
          >
            <ChevronLeft className="size-5 shrink-0 rtl:-scale-x-100" aria-hidden />
            {t('settings.back')}
          </button>
        )}
        <PageHeader title={t('settings.title')} />
        {section ? (
          <div className="mt-5 flex">{content}</div>
        ) : (
          <>
            <nav ref={listRef} tabIndex={-1} aria-label={t('settings.title')} className="mt-5 outline-none">
              <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius)] border border-line bg-surface">
                {tabIds.map((id) => {
                  const Icon = TAB_ICON[id];
                  return (
                    <li key={id}>
                      <Link
                        ref={(el) => {
                          if (el) rowRefs.current.set(id, el);
                          else rowRefs.current.delete(id);
                        }}
                        to={`/settings/${id}`}
                        className="flex min-h-[64px] items-center gap-3 px-4 py-2.5 transition-colors duration-150 hover:bg-surface-2 active:bg-surface-2"
                      >
                        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
                          <Icon className="size-5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[15px] font-semibold text-ink">{t(`settings.${id}`)}</span>
                          <span className="block text-[12.5px] leading-snug text-ink-3">{t(`settings.sectionHint.${id}`)}</span>
                        </span>
                        <ChevronRight className="size-5 shrink-0 text-ink-3 rtl:-scale-x-100" aria-hidden />
                      </Link>
                    </li>
                  );
                })}
                <li>
                  <Link to={TEMPLATES_ROUTE} className="flex min-h-[64px] items-center gap-3 px-4 py-2.5 transition-colors duration-150 hover:bg-surface-2 active:bg-surface-2">
                    <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
                      <LayoutTemplate className="size-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-semibold text-ink">{t('settings.templates')}</span>
                      <span className="block text-[12.5px] leading-snug text-ink-3">{t('settings.sectionHint.templates')}</span>
                    </span>
                    <OpensInCases className="size-5 text-ink-3" />
                  </Link>
                </li>
              </ul>
            </nav>
            <div className="mt-5">
              <SupportCard />
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1100px] px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
      <PageHeader title={t('settings.title')} />

      {/* Tablet: horizontal pills */}
      <nav className="no-scrollbar relative -mx-4 mt-5 flex gap-1.5 overflow-x-auto px-4 lg:hidden" aria-label={t('settings.title')}>
        {tabIds.map((id) => {
          const Icon = TAB_ICON[id];
          return (
            <button
              key={id}
              type="button"
              onClick={() => go(id)}
              aria-current={tab === id ? 'page' : undefined}
              className={cx(
                'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-4 text-[13.5px] font-semibold transition-colors duration-150',
                tab === id ? 'bg-accent text-on-accent' : 'bg-surface-2 text-ink-2',
              )}
            >
              <Icon className="size-4" />
              {t(`settings.${id}`)}
            </button>
          );
        })}
        <Link
          to={TEMPLATES_ROUTE}
          className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-surface-2 px-4 text-[13.5px] font-semibold text-ink-2 transition-colors duration-150 hover:text-ink"
        >
          <LayoutTemplate className="size-4" aria-hidden />
          {t('settings.templates')}
          <OpensInCases className="size-3.5" />
        </Link>
      </nav>

      <div className="mt-5 lg:flex lg:items-start lg:gap-8">
        {/* Desktop: sidebar */}
        <nav className="hidden w-56 shrink-0 flex-col gap-1 lg:flex" aria-label={t('settings.title')}>
          {tabIds.map((id) => {
            const Icon = TAB_ICON[id];
            return (
              <button
                key={id}
                type="button"
                onClick={() => go(id)}
                aria-current={tab === id ? 'page' : undefined}
                className={cx(
                  'flex h-11 items-center gap-3 rounded-xl px-3 text-[14.5px] font-medium transition-colors duration-150',
                  tab === id ? 'bg-accent-soft text-accent-text' : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
                )}
              >
                <Icon className="size-[18px] shrink-0" />
                {t(`settings.${id}`)}
              </button>
            );
          })}
          <Link
            to={TEMPLATES_ROUTE}
            className="flex h-11 items-center gap-3 rounded-xl px-3 text-[14.5px] font-medium text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink"
          >
            <LayoutTemplate className="size-[18px] shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">{t('settings.templates')}</span>
            <OpensInCases className="size-4 text-ink-3" />
          </Link>
        </nav>

        {content}
      </div>
    </div>
  );
}

/** Downscale an uploaded logo to a ≤512px PNG data URL (kept small enough to embed in every export). */
async function resizeLogoToDataUrl(file: File, max = 512): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas unsupported');
    ctx.drawImage(bitmap, 0, 0, w, h);
    return canvas.toDataURL('image/png');
  } finally {
    bitmap.close?.();
  }
}

/**
 * "Show 'Made with CaseCapture' in my files": the small sign-up line at the end of every exported file. The free trial always has it (the
 * switch shows ON and cannot be changed); a paid plan can turn it off.
 */
function MadeWithSwitch() {
  const { t } = useTranslation();
  const licence = useSession((s) => s.licence);
  const show = useSettings((s) => s.showMadeWith);
  const locked = madeWithEnabled(licence, false);
  return (
    <div className="flex flex-col gap-1.5">
      <Switch id="profile-made-with" checked={locked || show} disabled={locked} onChange={(v) => {
          useSettings.getState().patch({ showMadeWith: v });
          if (!v && show) void trackFeature('made_with_off');
        }} label={t('settings.madeWith')} />
      <p className="text-[12.5px] leading-snug text-ink-3">{locked ? t('settings.madeWithTrialHint') : t('settings.madeWithHint')}</p>
    </div>
  );
}

/**
 * "E-mail me about shared cases": the server's e-mails about team cases (it is your turn, a colleague added you). On by default; follows the account as the synced
 * preference `teamEmails`. Shown only while the owner's team switch is on.
 */
function TeamEmailsSwitch() {
  const { t } = useTranslation();
  const on = useSettings((s) => s.teamEmails);
  return (
    <div className="flex flex-col gap-1.5" data-testid="settings-team-emails">
      <Switch id="profile-team-emails" checked={on} onChange={(v) => useSettings.getState().patch({ teamEmails: v })} label={t('team.net.settings.emails')} />
      <p className="text-[12.5px] leading-snug text-ink-3">{t('team.net.settings.emailsHint')}</p>
    </div>
  );
}

/**
 * The clinic's WhatsApp number, used by the patient page's "I have a question" button. What is typed is kept as typed while the dentist writes (a
 * number is cleaned in the middle of typing would jump under the cursor) and is tidied when the box is left: Arabic digits, spaces and dashes go, an
 * Egyptian mobile number gets its +20. A number from another country is never refused.
 */
function WhatsAppField() {
  const { t } = useTranslation();
  const saved = useSettings((s) => s.clinicWhatsApp);
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Field label={t('settings.clinicWhatsApp')} hint={t('settings.clinicWhatsAppHint')} htmlFor="profile-whatsapp">
      <Input
        id="profile-whatsapp"
        type="tel"
        inputMode="tel"
        dir="ltr"
        autoComplete="off"
        maxLength={30}
        placeholder={t('settings.clinicWhatsAppPh')}
        value={draft ?? saved}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft === null) return;
          const clean = cleanWhatsAppNumber(draft);
          if (clean !== saved) useSettings.getState().patch({ clinicWhatsApp: clean });
          setDraft(null);
        }}
      />
    </Field>
  );
}

function ProfileTab() {
  const { t, i18n } = useTranslation();
  const settings = useSettings();
  const teamsOn = useGlobalFeatures().teams;
  const { mode, setMode } = useTheme();
  const [motionSetting, setMotionSetting] = useMotionSetting();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const onLogoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const dataUrl = await resizeLogoToDataUrl(file);
      useSettings.getState().patch({ logoDataUrl: dataUrl });
    } catch (err) {
      console.error(err);
      toast(t('settings.logoFailed', 'Could not read that image.'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <Card className="p-4 sm:p-5">
        <SectionTitle title={t('settings.profile')} />
        <div className="flex flex-col gap-4">
          <Field label={t('settings.doctor')} hint={t('settings.doctorHint')} htmlFor="profile-doctor">
            <Input id="profile-doctor" value={settings.doctor} onChange={(e) => useSettings.getState().patch({ doctor: e.target.value })} />
          </Field>
          <Field label={t('settings.clinic')} hint={t('settings.clinicHint')} htmlFor="profile-clinic">
            <Input id="profile-clinic" value={settings.clinic} onChange={(e) => useSettings.getState().patch({ clinic: e.target.value })} />
          </Field>
          <WhatsAppField />
          <Field label={t('settings.logo')} hint={t('settings.logoHint')}>
            <div className="flex flex-wrap items-center gap-3">
              <div className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-xl border border-line bg-surface-2">
                {settings.logoDataUrl ? <img src={settings.logoDataUrl} alt="" className="size-full object-contain" /> : <ImageUp className="size-5 text-ink-3" />}
              </div>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" loading={busy} onClick={() => fileRef.current?.click()}>
                  {t('settings.uploadLogo')}
                </Button>
                {settings.logoDataUrl && (
                  <Button variant="ghost" size="sm" className="text-danger" onClick={() => useSettings.getState().patch({ logoDataUrl: null })}>
                    {t('settings.removeLogo')}
                  </Button>
                )}
              </div>
              <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => void onLogoChange(e)} />
            </div>
          </Field>
          <MadeWithSwitch />
          {teamsOn && <TeamEmailsSwitch />}
          {/* Phone notifications reach every dentist (on by default); the switch and its sound sit together, for everybody. */}
          <PushSettingsRow />
          <NotifySoundRow />
        </div>
      </Card>

      <Card className="p-4 sm:p-5">
        <SectionTitle title={t('settings.appearance')} />
        <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap">
          <Field label={t('settings.language')} className="sm:flex-1">
            <Segmented
              value={i18n.language === 'ar' ? 'ar' : 'en'}
              onChange={(v: 'en' | 'ar') => setLang(v)}
              options={[
                { value: 'en', label: 'English' },
                { value: 'ar', label: 'العربية' },
              ]}
            />
          </Field>
          <Field label={t('settings.theme')} className="sm:flex-1">
            <Segmented
              value={mode}
              onChange={setMode}
              options={[
                { value: 'light', label: t('settings.light') },
                { value: 'dark', label: t('settings.dark') },
                { value: 'system', label: t('settings.system') },
              ]}
            />
          </Field>
          <Field label={t('settings.motion')} hint={t('settings.motionHint')} className="sm:basis-full">
            <Segmented
              value={motionSetting}
              onChange={(v: MotionSetting) => setMotionSetting(v)}
              options={[
                { value: 'auto', label: t('settings.motionAuto') },
                { value: 'full', label: t('settings.motionFull') },
                { value: 'gentle', label: t('settings.motionGentle') },
                { value: 'off', label: t('settings.motionOff') },
              ]}
            />
          </Field>
        </div>
      </Card>
    </div>
  );
}

function DefaultsTab() {
  const { t } = useTranslation();
  const formats = useSettings((s) => s.defaultFormats);
  const toggle = (f: OutputFormat) => {
    const has = formats.includes(f);
    if (has && formats.length <= 1) return;
    useSettings.getState().patch({ defaultFormats: has ? formats.filter((x) => x !== f) : [...formats, f] });
  };
  return (
    <Card className="p-4 sm:p-5">
      <SectionTitle title={t('settings.defaultFormats')} />
      <div className="flex flex-col gap-3">
        {(['pptx', 'pdf', 'html'] as OutputFormat[]).map((f) => (
          <Checkbox key={f} checked={formats.includes(f)} onChange={() => toggle(f)}>
            {t(`exportPage.${f}`)}
          </Checkbox>
        ))}
      </div>
    </Card>
  );
}

/** Human-readable label for a learned field's area (the part after the specialty id). */
function describeArea(sp: Specialty, area: string, t: TFunction): string {
  if (area === 'findings') return t('steps.findings');
  if (area === 'cc') return t('patient.cc');
  if (area === 'casetype') return t('patient.casetype');
  // Learned fields are keyed by a column's slot, and by the name a plan row first had (so they survive a rename in the dentist's own template).
  let m = /^problem\.(\d+)$/.exec(area);
  if (m) return sp.problem.find((c, i) => slotOf(c, i) === Number(m![1]))?.label || area;
  m = /^steps\.(\d+)$/.exec(area);
  if (m) return sp.steps.find((c, i) => slotOf(c, i) === Number(m![1]))?.label || area;
  const planNamed = (key: string) => sp.plan.find((r) => (r.key ?? r.label).trim().toLowerCase() === key)?.label ?? key;
  m = /^plan\.(.+)$/.exec(area);
  if (m) return planNamed(m[1]);
  m = /^why\.([^.]+)\.(.+)$/.exec(area);
  if (m) {
    const planLabel = planNamed(m[1]);
    return `${t('settings.why', 'Why')}: ${planLabel} → ${m[2]}`;
  }
  return area;
}

interface LearnedGroup {
  field: string;
  specialtyName: string;
  areaLabel: string;
  items: LearnedItem[];
}

function LearningTab() {
  const { t, i18n } = useTranslation();
  const items = useLearning((s) => s.items);
  const [q, setQ] = useState('');
  const ar = i18n.language === 'ar';

  const groups = useMemo<LearnedGroup[]>(() => {
    const byField = new Map<string, LearnedItem[]>();
    for (const it of items.values()) {
      if (!(it.count > 0 || it.pinned || it.hidden)) continue;
      const list = byField.get(it.field) ?? [];
      list.push(it);
      byField.set(it.field, list);
    }
    const needle = q.trim().toLowerCase();
    const out: LearnedGroup[] = [];
    for (const [field, list] of byField) {
      const [spId, area] = field.split('|');
      const sp = getSpecialty(spId);
      const specialtyName = ar ? sp.nameAr : sp.name;
      const areaLabel = describeArea(sp, area ?? '', t);
      let rows = list.slice().sort((a, b) => b.count - a.count || b.lastUsed - a.lastUsed);
      if (needle) {
        const hay = `${specialtyName} ${areaLabel}`.toLowerCase();
        rows = rows.filter((r) => r.value.toLowerCase().includes(needle) || hay.includes(needle));
      }
      if (rows.length) out.push({ field, specialtyName, areaLabel, items: rows });
    }
    out.sort((a, b) => a.specialtyName.localeCompare(b.specialtyName) || a.areaLabel.localeCompare(b.areaLabel));
    return out;
  }, [items, q, ar, t]);

  const doResetAll = async () => {
    const ok = await confirmDialog({ title: t('settings.resetLearning'), body: t('settings.resetLearningConfirm'), danger: true, confirmLabel: t('common.reset') });
    if (!ok) return;
    await useLearning.getState().resetAll();
    void trackFeature('learning_reset');
    toast(t('settings.learningReset'));
  };

  return (
    <div className="flex flex-col gap-5">
      <Card className="p-4 sm:p-5">
        <SectionTitle
          title={t('settings.learning')}
          subtitle={t('settings.learningHint')}
          aside={
            <Button size="sm" variant="ghost" className="text-danger" icon={<RotateCcw className="size-4" />} onClick={() => void doResetAll()}>
              {t('settings.resetLearning')}
            </Button>
          }
        />
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('common.search')} className={cx(inputCls, 'h-10 ps-9')} aria-label={t('common.search')} />
        </div>
      </Card>

      {groups.length === 0 ? (
        <EmptyState icon={<Brain className="size-6" />} title={t('settings.learnedEmpty')} />
      ) : (
        groups.map((g) => (
          <Card key={g.field} className="p-4 sm:p-5">
            <div className="mb-2.5 flex items-baseline gap-2">
              <h3 className="text-[14.5px] font-bold text-ink">{g.areaLabel}</h3>
              <span className="text-[12.5px] text-ink-3">· {g.specialtyName}</span>
            </div>
            <ul className="flex flex-col divide-y divide-line">
              {g.items.map((it) => (
                <li key={it.id} className="flex items-center gap-1.5 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-medium text-ink">{it.value}</div>
                    <div className="text-[12px] text-ink-3">{t('settings.uses', { count: it.count })}</div>
                  </div>
                  <IconButton
                    size="sm"
                    variant={it.pinned ? 'soft' : 'ghost'}
                    label={it.pinned ? t('chips.unpin') : t('chips.pin')}
                    onClick={() => useLearning.getState().setFlag(it.field, it.value, 'pinned', !it.pinned)}
                  >
                    <Pin className="size-4" />
                  </IconButton>
                  <IconButton
                    size="sm"
                    label={it.hidden ? t('common.restore') : t('chips.hide')}
                    onClick={() => useLearning.getState().setFlag(it.field, it.value, 'hidden', !it.hidden)}
                  >
                    {it.hidden ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </IconButton>
                  <Button size="sm" variant="ghost" className="text-danger" onClick={() => useLearning.getState().forget(it.field, it.value)}>
                    {t('settings.forget')}
                  </Button>
                </li>
              ))}
            </ul>
          </Card>
        ))
      )}
    </div>
  );
}

function DataTab() {
  const { t } = useTranslation();
  const [usage, setUsage] = useState<{ used: number; quota: number } | null>(null);
  const [busy, setBusy] = useState<'backup' | 'restore' | null>(null);
  const [backupNote, setBackupNote] = useState<string | null>(null);
  const backupOn = useGlobalFeatures().backup;
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void navigator.storage?.estimate?.().then((e) => setUsage({ used: e.usage ?? 0, quota: e.quota ?? 0 }));
  }, []);

  const mb = (n: number) => `${(n / (1024 * 1024)).toFixed(1)} MB`;

  const handleBackup = async () => {
    setBusy('backup');
    try {
      // Photos restored from Google Drive as small previews are downloaded in full first, so the file is a complete copy.
      const blob = await exportBackup({ onProgress: (done, total) => setBackupNote(t('drive.photos.downloadingProgress', { done: Math.min(done + 1, total), total })) });
      downloadBlob(blob, backupFileName());
      toast(t('settings.backupDone'), { tone: 'ok' });
    } catch (err) {
      toast(err instanceof PicturesUnreadableError ? t('photoHealth.backupBlocked') : err instanceof FullPhotosError ? fullPhotosMessage(err, t) : String((err as Error)?.message ?? err), { tone: 'error' });
    } finally {
      setBackupNote(null);
      setBusy(null);
    }
  };

  const handleRestoreFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy('restore');
    try {
      const { cases } = await importBackup(file);
      toast(t('settings.restoreDone', { count: cases }), { tone: 'ok' });
    } catch (err) {
      toast(String((err as Error)?.message ?? err), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const handleWipe = async () => {
    const ok = await confirmDialog({ title: t('settings.wipe'), body: t('settings.wipeConfirm'), danger: true, confirmLabel: t('common.delete') });
    if (!ok) return;
    await db.delete();
    location.reload();
  };

  return (
    <div className="flex flex-col gap-5">
      <Card className="p-4 sm:p-5">
        <SectionTitle title={t('settings.storage')} />
        <div className="flex items-center gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-surface-2 text-ink-2">
            <HardDrive className="size-5" />
          </span>
          <div className="min-w-0">
            <div className="text-[15px] font-bold text-ink tnum">{usage ? mb(usage.used) : t('common.loading')}</div>
            {!!usage?.quota && <div className="text-[12.5px] text-ink-3 tnum">{t('common.all')} {mb(usage.quota)}</div>}
          </div>
        </div>
        <p className="mt-3 flex items-start gap-1.5 text-[12.5px] leading-relaxed text-ink-3">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-ok" />
          {t('settings.privacy')}
        </p>
      </Card>

      <IssuePrivacyCard />

      <SorterPrivacyCard />

      <DriveCard />

      <Card className="p-4 sm:p-5">
        <SectionTitle title={t('settings.data')} subtitle={backupOn ? undefined : t('appConfig.featureOff')} />
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="text-[14px] font-semibold text-ink">{t('settings.backup')}</div>
              <div className="text-[12.5px] text-ink-3" role="status" aria-live="polite">
                {backupNote ?? t('settings.backupHint')}
              </div>
            </div>
            <Button variant="secondary" icon={<Download className="size-4" />} loading={busy === 'backup'} disabled={!backupOn} onClick={() => void handleBackup()}>
              {t('settings.backup')}
            </Button>
          </div>
          <div className="flex flex-col gap-2 border-t border-line pt-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="text-[14px] font-semibold text-ink">{t('settings.restore')}</div>
              <div className="text-[12.5px] text-ink-3">{t('settings.restoreHint')}</div>
            </div>
            <Button variant="secondary" icon={<Upload className="size-4" />} loading={busy === 'restore'} disabled={!backupOn} onClick={() => fileRef.current?.click()}>
              {t('settings.restore')}
            </Button>
            <input ref={fileRef} type="file" accept=".ccbackup" className="hidden" onChange={(e) => void handleRestoreFile(e)} />
          </div>
          <ExportCheckLink />
          <div className="flex flex-col gap-2 border-t border-line pt-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="text-[14px] font-semibold text-danger">{t('settings.wipe')}</div>
              <div className="text-[12.5px] text-ink-3">{t('settings.wipeConfirm')}</div>
            </div>
            <Button variant="danger" icon={<Trash2 className="size-4" />} onClick={() => void handleWipe()}>
              {t('settings.wipe')}
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
