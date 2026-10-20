import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AtSign, Lock } from 'lucide-react';
import { PORTFOLIO_HANDLE_MAX, SHARE_PW_MIN_CHARS, portfolioHandleProblem, suggestPortfolioHandle } from '@casecapture/shared';
import { Button, Switch } from '@/ui/primitives';
import { useSettings } from '@/app/stores';
import { getMine, refusalOf, savePage } from '@/features/portfolio/api';
import { UpgradeLink, useCreditPrice } from './ShareLimitUi';

/**
 * "Link options" of the Share dialog: No expiry and Password (Pro; a Basic dentist sees them with a Pro badge and one line about Pro) and Allow download (Pro: included; anyone else: 1 credit for the link). The readable
 * address of a Pro link needs the dentist's public portfolio address: when there is none, a small picker offers to choose one (the same address rules as the portfolio's own).
 */

export interface LinkOptions {
  noExpiry: boolean;
  password: boolean;
  pw: string;
  download: boolean;
}
export const DEFAULT_OPTIONS: LinkOptions = { noExpiry: false, password: false, pw: '', download: false };

/** Is the typed password long enough (only when the switch is on)? */
export const passwordOk = (o: LinkOptions): boolean => !o.password || o.pw.length >= SHARE_PW_MIN_CHARS;

function ProBadge() {
  const { t } = useTranslation();
  return <span className="ms-2 rounded-full bg-warn-soft px-2 py-0.5 align-middle text-[11px] font-bold text-warn">{t('share.income.proBadge')}</span>;
}

/** Choose the public address a readable link starts with (a Pro dentist without a portfolio address). Makes the portfolio page unpublished: nothing becomes public by choosing it. */
export function HandlePicker({ onChosen }: { onChosen: (handle: string) => void }) {
  const { t } = useTranslation();
  const settings = useSettings((s) => s);
  const [value, setValue] = useState(() => suggestPortfolioHandle(settings.doctor || ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = value ? portfolioHandleProblem(value) : 'too_short';
  const save = async () => {
    if (problem || busy) return;
    setBusy(true);
    setError(null);
    try {
      await savePage({ handle: value, name: (settings.doctor || value).trim().slice(0, 80) || value, clinic: settings.clinic ?? '', city: '', specialty: null, whatsappOn: false, whatsapp: null, published: false });
      onChosen(value);
    } catch (e) {
      const code = refusalOf(e);
      setError(code === 'handle_taken' ? t('share.income.address.handleTaken') : code === null ? t('share.income.address.offline') : t('share.income.address.handleFailed'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line p-3" data-testid="share-handle-picker">
      <p className="flex items-start gap-2 text-[13px] leading-snug text-ink-2">
        <AtSign className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
        {t('share.income.address.needsHandle')}
      </p>
      <label className="sr-only" htmlFor="share-handle">
        {t('share.income.address.handleLabel')}
      </label>
      <div dir="ltr" className="flex h-11 items-center rounded-[10px] border border-line bg-surface-2 ps-3 text-[13px] text-ink-3 focus-within:border-accent focus-within:ring-[3px] focus-within:ring-accent/20">
        <span className="shrink-0">/dr/</span>
        <input
          id="share-handle"
          value={value}
          onChange={(e) => setValue(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
          maxLength={PORTFOLIO_HANDLE_MAX}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className="h-full min-w-0 flex-1 bg-transparent px-1 text-[14px] text-ink outline-none"
        />
      </div>
      {error && (
        <p role="alert" className="text-[12.5px] text-danger">
          {error}
        </p>
      )}
      <div>
        <Button size="sm" variant="primary" loading={busy} disabled={!!problem} onClick={() => void save()}>
          {t('share.income.address.handleSave')}
        </Button>
      </div>
    </div>
  );
}

/** The dentist's public address, or null (none yet), or undefined while it is being looked up (a Pro dentist only). */
export function useHandle(pro: boolean, open: boolean): { handle: string | null | undefined; set: (h: string) => void } {
  const [handle, setHandle] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!pro || !open) return;
    let live = true;
    getMine().then(
      (m) => live && setHandle(m.page?.handle ?? null),
      () => live && setHandle(undefined),
    );
    return () => {
      live = false;
    };
  }, [pro, open]);
  return { handle, set: setHandle };
}

export function ShareOptionsPanel({ value, onChange, pro, disabled, hasHandle, onHandle }: { value: LinkOptions; onChange: (v: LinkOptions) => void; pro: boolean; disabled?: boolean; hasHandle: boolean | undefined; onHandle: (h: string) => void }) {
  const { t } = useTranslation();
  const price = useCreditPrice();
  const set = (patch: Partial<LinkOptions>) => onChange({ ...value, ...patch });
  return (
    <section className="flex flex-col gap-3 border-t border-line pt-3" aria-label={t('share.income.options.title')} data-testid="share-options" data-pro={pro ? '' : undefined}>
      <h3 className="text-[13px] font-semibold text-ink-2">{t('share.income.options.title')}</h3>
      <div className="flex flex-col gap-1">
        <div className="flex items-center">
          <Switch checked={value.noExpiry && pro} onChange={(v) => set({ noExpiry: v })} label={<span>{t('share.income.options.noExpiry')}{!pro && <ProBadge />}</span>} disabled={disabled || !pro} id="share-opt-noexpiry" />
        </div>
        <p className="ms-[52px] text-[12.5px] leading-snug text-ink-3">{t('share.income.options.noExpiryHint')}</p>
      </div>
      <div className="flex flex-col gap-1">
        <Switch checked={value.password && pro} onChange={(v) => set({ password: v })} label={<span>{t('share.income.options.password')}{!pro && <ProBadge />}</span>} disabled={disabled || !pro} id="share-opt-password" />
        <p className="ms-[52px] text-[12.5px] leading-snug text-ink-3">{t('share.income.options.passwordHint')}</p>
        {pro && value.password && (
          <div className="ms-[52px] mt-1 flex flex-col gap-1">
            <label className="relative block" htmlFor="share-pw-input">
              <span className="sr-only">{t('share.income.options.passwordLabel')}</span>
              <Lock className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
              <input
                id="share-pw-input"
                type="password"
                autoComplete="new-password"
                value={value.pw}
                onChange={(e) => set({ pw: e.target.value })}
                disabled={disabled}
                data-testid="share-pw-input"
                className="h-11 w-full rounded-[10px] border border-line bg-surface-2 ps-9 pe-3 text-[14px] text-ink outline-none focus:border-accent focus:ring-[3px] focus:ring-accent/20"
              />
            </label>
            <p className="text-[12px] leading-snug text-ink-3">{t('share.income.options.passwordRule', { n: SHARE_PW_MIN_CHARS })}</p>
          </div>
        )}
      </div>
      {!pro && (
        <p className="text-[12.5px] leading-snug text-ink-2" data-testid="share-options-upgrade">
          {t('share.income.options.upgradeLine')}{' '}
          <UpgradeLink className="font-semibold text-accent-text underline-offset-2 hover:underline">{t('share.income.upgrade')}</UpgradeLink>
        </p>
      )}
      {pro && hasHandle === false && <HandlePicker onChosen={onHandle} />}
      <div className="flex flex-col gap-1">
        <Switch checked={value.download} onChange={(v) => set({ download: v })} label={<span>{t('share.income.options.download')}{!pro && <ProBadge />}</span>} disabled={disabled} id="share-opt-download" />
        <p className="ms-[52px] text-[12.5px] leading-snug text-ink-3">{t('share.income.options.downloadHint')}</p>
        <p className="ms-[52px] text-[12.5px] font-semibold leading-snug text-ink-2">{t('share.income.options.downloadCost', { price })}</p>
      </div>
    </section>
  );
}
