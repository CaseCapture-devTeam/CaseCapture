import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowUpRight, Camera, CalendarClock, Check, CircleCheck, FileText, ImagePlus, Info, LoaderCircle, RefreshCw, ShieldCheck, Sparkles, TriangleAlert, Upload, WifiOff, X, Zap } from 'lucide-react';
import { DEFAULT_CREDITS_SETTINGS, creditsBreakdown, normalizePhone, topupCredit, type BillingCycle, type PaymentMethod, type PaymentPreview, type PlanDto, type QuotaPeriod } from '@casecapture/shared';
import { Dialog } from '@/ui/overlays';
import { Button, Field, Input, cx } from '@/ui/primitives';
import { ApiError, isApiError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { billingApi } from './api';
import { approvedByItself, receiptReadSwitchedOn, type DentistAutoDecision } from './autoDecision';
import { piastersToText, readFoundSomething, scanReceiptImage, sha256Hex, textToPiasters, type ReceiptRead, type ReceiptScanNote } from './receiptRead';
import { useCheckout } from './checkoutStore';
import { CopyButton, PayQr } from './parts';
import { cycleOptions, defaultCycle, formatDate, formatMoney, formatMoneyCents, formatMoneyExact, hasYearly, packLabel, parsePounds, pick, poolOf, previewNote, previewNoteText, priceOf, validateReceipt, validateReceiptFields, type CheckoutTarget, type CycleOption, type PlanPaymentTarget, type SubmissionFields } from './logic';
import { useBilling } from './store';
import { useStanding } from './useStanding';
import { useCreditPrice } from './useCreditPrice';

type Step = 1 | 2 | 3;
/** How the request ended: `auto` is the server's automatic decision, `viaReading` says the dentist used the screenshot way (so the "received, being checked" screen applies). */
type Outcome = { kind: 'sent'; referenceCode: string; amount: number; topup: boolean; auto: DentistAutoDecision | null; viaReading: boolean } | { kind: 'queued' } | null;
type ReadState = { status: 'idle' } | { status: 'reading' } | { status: 'done'; read: ReceiptRead } | { status: 'failed'; read?: ReceiptRead; note?: ReceiptScanNote };
type PreviewState = { state: 'idle' } | { state: 'loading' } | { state: 'ready'; preview: PaymentPreview } | { state: 'offline' } | { state: 'error'; code: string };

/** The checkout sheet. Mounted once in the app root; opened with `useCheckout().open(...)`. */
export function CheckoutHost() {
  const target = useCheckout((s) => s.target);
  return target ? <CheckoutFlow key={JSON.stringify(target)} target={target} /> : null;
}

const httpUrl = (u: string) => /^https?:\/\//i.test(u.trim());

function CheckoutFlow({ target }: { target: CheckoutTarget }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const closeStore = useCheckout((s) => s.close);
  const plans = useBilling((s) => s.plans);
  const plansState = useBilling((s) => s.plansState);
  const sessionOnline = useSession((s) => s.online);
  const standing = useStanding();
  const nav = useNavigate();
  const accountPhone = useSession((s) => s.user?.phone ?? '');

  const [open, setOpen] = useState(true);
  const dismiss = () => {
    setOpen(false);
    window.setTimeout(closeStore, 220);
  };

  const [step, setStep] = useState<Step>(1);
  const [method, setMethod] = useState<PaymentMethod>('instapay');
  const [pv, setPv] = useState<PreviewState>({ state: 'loading' });
  const [reload, setReload] = useState(0);

  // Top-up: the amount the dentist picked (piasters) and the text in the "other amount" box.
  const wallet = useBilling((s) => s.wallet);
  const price = useCreditPrice();
  const [topup, setTopup] = useState(target.kind === 'topup' ? target.topupAmount : 0);
  const [custom, setCustom] = useState('');
  const tiers = wallet?.tiers ?? DEFAULT_CREDITS_SETTINGS.tiers;
  const minTopup = wallet?.minTopup ?? DEFAULT_CREDITS_SETTINGS.minTopup;
  const amounts = wallet?.topupAmounts ?? DEFAULT_CREDITS_SETTINGS.topupAmounts;
  const topupOk = target.kind === 'topup' && topup >= minTopup;
  useEffect(() => {
    if (target.kind === 'topup' && !useBilling.getState().wallet) void useBilling.getState().loadWallet();
  }, [target.kind]);

  // "Renew" / "Choose your plan": the prices are loaded in here when the page behind has not loaded them (Home), and the plan is the one
  // the dentist is on. Nothing here ever changes the page.
  const choose = target.kind === 'plan' && target.choose === true;
  // Did THIS pop-up already ask for the prices? (An earlier failure left behind by another page must not flash as an error before our own load starts.)
  const [asked, setAsked] = useState(false);
  const loadPrices = () => {
    setAsked(false);
    void useBilling.getState().loadPlans().finally(() => setAsked(true));
  };
  useEffect(() => {
    if (choose && !useBilling.getState().plans) loadPrices();
  }, [choose]);
  // The connection came back while there were no prices to show: ask again by itself (the dentist should not have to close and reopen).
  const wasOnline = useRef(sessionOnline);
  useEffect(() => {
    if (sessionOnline && !wasOnline.current && choose && !useBilling.getState().plans) loadPrices();
    wasOnline.current = sessionOnline;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionOnline]);
  const ownCode = standing?.kind === 'plan' ? standing.planCode : null;
  const onSale = plans?.plans ?? [];
  // The dentist's own plan can be off sale (archived in the console, or granted while hidden). They still need a way to renew: the only plan on
  // offer takes its place (titled "Choose your plan", never "Renew <a plan they are not on>"); with several, the Plans page is where they compare.
  const ownOffSale = choose && target.kind === 'plan' && target.planCode === null && !!plans && !!ownCode && !onSale.some((p) => p.code === ownCode);
  const planCode = target.kind !== 'plan' ? null : (target.planCode ?? (ownOffSale ? (onSale.length === 1 ? onSale[0]!.code : null) : (ownCode ?? onSale[0]?.code ?? null)));
  const plan = target.kind === 'plan' && planCode ? plans?.plans.find((p) => p.code === planCode) : undefined;
  const pack = target.kind === 'pack' ? plans?.packs.find((p) => p.code === target.packCode) : undefined;

  // How long: the plan cards fix the cycle; the renew pop-up lets the dentist pick it (starting on their current cycle).
  const [picked, setPicked] = useState<BillingCycle | null>(null);
  const wanted: BillingCycle = target.kind !== 'plan' ? 'monthly' : !target.choose ? target.billing : (picked ?? target.billing ?? defaultCycle(standing));
  // A plan without a yearly price can only be bought monthly (a renew pop-up never offers the dead option).
  const billing: BillingCycle = choose && plan && wanted === 'yearly' && !hasYearly(plan) ? 'monthly' : wanted;

  // What the server is asked: exactly {kind, planCode, billing} for a plan (its schema is strict), and nothing until the plan is known.
  const effective: PlanPaymentTarget | { kind: 'pack'; packCode: string } | { kind: 'topup'; topupAmount: number } | null =
    target.kind === 'topup'
      ? { kind: 'topup', topupAmount: topup }
      : target.kind === 'pack'
        ? { kind: 'pack', packCode: target.packCode }
        : choose
          ? plan
            ? { kind: 'plan', planCode: plan.code, billing }
            : null
          : { kind: 'plan', planCode: target.planCode as string, billing };

  const [file, setFile] = useState<File | null>(null);
  const [senderPhone, setSenderPhone] = useState(accountPhone);
  const [transactionRef, setTransactionRef] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);

  // "Recharge without typing": the screenshot is read on this device and the fields fill themselves. The owner's switch can turn it off
  // (then, as when the picture cannot be read or the dentist prefers to type, the old receipt step is shown).
  const readOn = receiptReadSwitchedOn(useAppConfig((s) => s.config));
  const [typed, setTyped] = useState(false);
  const [reading, setReading] = useState<ReadState>({ status: 'idle' });
  const [amountText, setAmountText] = useState('');
  const [receiverText, setReceiverText] = useState('');
  const readToken = useRef(0);
  const screenshotMode = readOn && !typed && reading.status !== 'failed';
  const payee = useBilling((s) => s.plans?.payment);
  const owner = (payee?.instapay.holder || payee?.vodafone_cash.holder || '').trim();

  // A yearly checkout needs a yearly price: without one the plan is treated as unavailable (the server refuses it too).
  const yearlyMissing = !!plan && target.kind === 'plan' && billing === 'yearly' && !hasYearly(plan);
  const pricesPending = choose && !plans;
  // Prices are here but no plan can be bought from this pop-up: say so and lead to the Plans page (the one place left to choose).
  const noPlanToBuy = choose && !!plans && !plan;
  const itemMissing = (target.kind !== 'topup' && !plan && !pack) || yearlyMissing;

  // What we will charge: the server's own answer, or (offline) the listed price.
  const effectiveKey = JSON.stringify(effective);
  // A plan preview is kept per cycle, so flipping 1 year / 1 month and back does not ask the server again.
  const previewCache = useRef(new Map<string, PaymentPreview>());
  useEffect(() => {
    if (!effective || (target.kind === 'topup' && !topupOk)) {
      setPv({ state: 'idle' });
      return;
    }
    const cached = effective.kind === 'plan' ? previewCache.current.get(effectiveKey) : undefined;
    if (cached) {
      setPv({ state: 'ready', preview: cached });
      return;
    }
    let alive = true;
    setPv({ state: 'loading' });
    // A top-up amount is typed, so wait until the typing pauses before asking the server.
    const timer = window.setTimeout(
      () => {
        billingApi
          .preview(effective)
          .then((preview) => {
            if (effective.kind === 'plan') previewCache.current.set(effectiveKey, preview);
            if (alive) setPv({ state: 'ready', preview });
          })
          .catch((e) => alive && setPv(isApiError(e) && e.code === 'offline' ? { state: 'offline' } : { state: 'error', code: isApiError(e) ? (Object.values(e.fields)[0] ?? e.code) : 'unknown' }));
      },
      target.kind === 'topup' ? 350 : 0,
    );
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveKey, reload, topupOk]);

  const retryPreview = () => {
    previewCache.current.delete(effectiveKey);
    setReload((n) => n + 1);
  };

  const listed = plan && target.kind === 'plan' ? priceOf(plan, billing) : target.kind === 'topup' ? topup : (pack?.price ?? 0);
  const preview = pv.state === 'ready' ? pv.preview : null;
  const amount = target.kind === 'topup' ? topup : (preview?.amount ?? listed);
  const note = preview ? previewNote(preview) : null;

  const itemName = plan ? pick(plan.name, lang) : pack ? packLabel(pack, lang) : '';
  const title =
    target.kind === 'plan'
      ? choose
        ? target.heading === 'choose' || ownOffSale
          ? t('checkout.titleChoose')
          : itemName
            ? t('checkout.titleRenew', { name: itemName })
            : t('checkout.titleRenewGeneric')
        : t('checkout.titlePlan', { name: itemName })
      : target.kind === 'pack' ? t('checkout.titlePack', { name: itemName }) : t('checkout.titleTopup');

  // Preview of the picked receipt image.
  const previewUrl = useMemo(() => (file && file.type.startsWith('image/') ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => (previewUrl ? URL.revokeObjectURL(previewUrl) : undefined), [previewUrl]);

  const pickFile = (f: File | null) => {
    setFile(f);
    setGeneral(null);
    setErrors((e) => {
      const { receipt: _drop, ...rest } = e;
      const problem = f ? validateReceipt(f) : null;
      return problem ? { ...rest, receipt: problem } : rest;
    });
  };

  /** The screenshot way: take the picture, read it on this device, fill the fields. Any trouble falls back to the typed way. */
  const attach = (f: File | null) => {
    pickFile(f);
    const token = ++readToken.current;
    setTransactionRef('');
    setAmountText('');
    setReceiverText('');
    if (!f || !readOn || typed || validateReceipt(f) || !f.type.startsWith('image/')) {
      setReading({ status: 'idle' });
      return;
    }
    setReading({ status: 'reading' });
    scanReceiptImage(f)
      .then(({ read, note }) => {
        if (token !== readToken.current) return;
        if (!readFoundSomething(read)) {
          setReading({ status: 'failed', read, note });
          return;
        }
        setTransactionRef(read.ref ?? '');
        setAmountText(read.amount !== undefined ? piastersToText(read.amount) : '');
        setReceiverText(read.receiver ?? '');
        setReading({ status: 'done', read });
      })
      .catch(() => {
        if (token === readToken.current) setReading({ status: 'failed' });
      });
  };
  const removeFile = () => attach(null);

  // One id per checkout attempt, created when the dentist first reaches submit and kept for every retry.
  const clientRequestId = useRef<string | null>(null);

  const pickCycle = (c: BillingCycle) => {
    // Another cycle is another purchase: it gets its own request id (the server drops duplicates by id).
    if (c !== billing) clientRequestId.current = null;
    setPicked(c);
  };

  const phoneRef = useRef<HTMLInputElement>(null);
  const refRef = useRef<HTMLInputElement>(null);

  async function submit() {
    setGeneral(null);
    const readDone = reading.status === 'done' ? reading.read : null;
    const errs = validateReceiptFields({ senderPhone, transactionRef, file, refOptional: !!readDone?.ref });
    if (readDone && amountText.trim() !== '' && textToPiasters(amountText) === null) errs.amount = 'amount_invalid';
    setErrors(errs);
    if (Object.keys(errs).length > 0) {
      if (errs.receipt) return;
      (errs.senderPhone ? phoneRef.current : refRef.current)?.focus();
      return;
    }
    if (!effective) return;
    clientRequestId.current ??= crypto.randomUUID();
    // What goes up with the picture: the fields as the dentist confirmed them (a field they emptied is left out), plus the picture's fingerprint.
    let read: ReceiptRead | undefined;
    if (readOn) {
      const imageHash = readDone?.imageHash ?? (await sha256Hex(file!).catch(() => undefined));
      if (readDone) {
        const amountP = textToPiasters(amountText);
        const refValue = transactionRef.trim() || readDone.ref;
        const receiver = receiverText.trim();
        read = {
          ...(readDone.app ? { app: readDone.app } : {}),
          ...(amountP !== null ? { amount: amountP } : {}),
          ...(refValue && refValue.length >= 4 ? { ref: refValue.slice(0, 64) } : {}),
          ...(receiver ? { receiver: receiver.slice(0, 80) } : {}),
          ...(readDone.paidAt ? { paidAt: readDone.paidAt } : {}),
          ...(readDone.confidence !== undefined ? { confidence: readDone.confidence } : {}),
          ...(imageHash ? { imageHash } : {}),
        };
      } else {
        const failedRead = reading.status === 'failed' ? reading.read : undefined;
        read = { ...(failedRead?.confidence !== undefined ? { confidence: failedRead.confidence } : {}), ...(imageHash ? { imageHash } : {}) };
      }
    }
    const fields: SubmissionFields = {
      ...effective,
      method,
      senderPhone: normalizePhone(senderPhone) ?? senderPhone.trim(),
      transactionRef: transactionRef.trim(),
      clientRequestId: clientRequestId.current,
      ...(read && Object.keys(read).length > 0 ? { read } : {}),
    };
    const online = navigator.onLine !== false && useSession.getState().online;

    const queue = async () => {
      await useBilling.getState().queuePending(fields, file!);
      setOutcome({ kind: 'queued' });
    };

    setSubmitting(true);
    try {
      if (!online) {
        await queue();
        return;
      }
      const request = await billingApi.submit(fields, file!, file!.name || 'receipt');
      setOutcome({ kind: 'sent', referenceCode: request.referenceCode, amount: request.amount, topup: request.kind === 'topup', auto: request.auto ?? null, viaReading: readOn && reading.status === 'done' });
      void useBilling.getState().refresh();
    } catch (e) {
      if (isApiError(e) && e.code === 'offline') {
        try {
          await queue();
        } catch {
          setGeneral('save_failed');
        }
        return;
      }
      if (e instanceof ApiError && e.status === 422 && Object.keys(e.fields).length > 0) {
        const known = ['senderPhone', 'transactionRef', 'receipt', 'read'];
        const mine = Object.fromEntries(Object.entries(e.fields).filter(([k]) => known.includes(k)));
        setErrors(mine);
        if (Object.keys(mine).length < Object.keys(e.fields).length) setGeneral('item_unavailable');
      } else if (e instanceof ApiError && e.fields.topupAmount) {
        setGeneral('topup_amount');
      } else if (e instanceof ApiError && e.code === 'credits_disabled') {
        setGeneral('credits_disabled');
      } else if (e instanceof ApiError && (e.code === 'receipt_too_large' || e.code === 'payload_too_large')) {
        setErrors({ receipt: 'receipt_too_large' });
      } else if (e instanceof ApiError && e.code === 'rate_limited') {
        setGeneral('rate_limited');
      } else if (e instanceof ApiError && e.code === 'account_suspended') {
        setGeneral('account_suspended');
      } else {
        setGeneral('unknown');
      }
    } finally {
      setSubmitting(false);
    }
  }

  const footer = outcome ? (
    <Button variant="primary" size="lg" className="w-full sm:w-auto" onClick={dismiss} autoFocus>
      {t('common.done')}
    </Button>
  ) : step === 1 ? (
    <>
      <Button variant="ghost" onClick={dismiss}>
        {t('common.cancel')}
      </Button>
      <Button variant="primary" disabled={itemMissing || !effective || (target.kind === 'topup' && !topupOk) || pv.state === 'loading' || pv.state === 'error'} onClick={() => setStep(2)}>
        {t('checkout.continueToPay')}
      </Button>
    </>
  ) : step === 2 ? (
    <>
      <Button variant="ghost" onClick={() => setStep(1)}>
        {t('common.back')}
      </Button>
      <Button variant="primary" onClick={() => setStep(3)}>
        {t(readOn ? 'checkout.iPaidShot' : 'checkout.iPaid')}
      </Button>
    </>
  ) : (
    <>
      <Button variant="ghost" disabled={submitting} onClick={() => setStep(2)}>
        {t('common.back')}
      </Button>
      <Button variant="primary" loading={submitting} disabled={screenshotMode && (!file || reading.status === 'reading' || reading.status === 'idle')} onClick={() => void submit()}>
        {t(screenshotMode ? 'checkout.send' : 'checkout.submit')}
      </Button>
    </>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && dismiss()} title={title} description={outcome ? undefined : t(choose && step === 1 ? 'checkout.subtitleChoose' : step === 3 && readOn ? 'checkout.subtitle3Read' : `checkout.subtitle${step}`)} size="md" footer={footer}>
      <div className="flex flex-col gap-5 pt-2">
        {!outcome && <StepIndicator step={step} />}

        {outcome ? (
          <OutcomeView outcome={outcome} owner={owner} />
        ) : pricesPending ? (
          <PricesState failed={asked && plansState.status === 'error'} offline={plansState.error === 'offline' || !sessionOnline || navigator.onLine === false} onRetry={loadPrices} />
        ) : noPlanToBuy ? (
          <Alert tone="warn">
            <p>{t(ownOffSale ? 'checkout.planOffSale' : 'checkout.itemUnavailable')}</p>
            <Button
              size="sm"
              variant="secondary"
              className="mt-2"
              onClick={() => {
                dismiss();
                nav('/subscription#plans');
              }}
            >
              {t('hero.seePlans')}
            </Button>
          </Alert>
        ) : itemMissing ? (
          <Alert tone="danger">{t('checkout.itemUnavailable')}</Alert>
        ) : step === 1 && target.kind === 'topup' ? (
          <TopupStep
            amount={topup}
            custom={custom}
            onPick={(v) => {
              setCustom('');
              setTopup(v);
            }}
            onCustom={(text) => {
              setCustom(text);
              setTopup(parsePounds(text) ?? 0);
            }}
            tiers={tiers}
            amounts={amounts}
            minTopup={minTopup}
            price={price}
            lang={lang}
            pv={pv}
            onRetry={() => setReload((n) => n + 1)}
          />
        ) : step === 1 ? (
          <div className="flex flex-col gap-5">
            {choose && plan && <CycleStep plan={plan} billing={billing} onPick={pickCycle} lang={lang} standing={standing} />}
            <SummaryStep
              name={itemName}
              target={target}
              billing={billing}
              currentPeriod={standing?.kind === 'plan' ? standing.period : undefined}
              plan={plan}
              packCases={pack?.cases}
              amount={amount}
              lang={lang}
              pv={pv}
              preview={preview}
              note={note}
              onRetry={retryPreview}
            />
          </div>
        ) : step === 2 ? (
          <PayStep method={method} onMethod={setMethod} amount={amount} lang={lang} />
        ) : screenshotMode ? (
          <ScreenshotStep
            file={file}
            previewUrl={previewUrl}
            onFile={attach}
            onRemove={removeFile}
            reading={reading}
            amount={amount}
            lang={lang}
            amountText={amountText}
            onAmount={setAmountText}
            receiverText={receiverText}
            onReceiver={setReceiverText}
            senderPhone={senderPhone}
            onPhone={setSenderPhone}
            transactionRef={transactionRef}
            onRef={setTransactionRef}
            errors={errors}
            general={general}
            phoneRef={phoneRef}
            refRef={refRef}
            offline={!useSession.getState().online || navigator.onLine === false}
            onType={() => {
              readToken.current++;
              setReading({ status: 'idle' });
              setTyped(true);
            }}
          />
        ) : (
          <ReceiptStep
            file={file}
            previewUrl={previewUrl}
            onFile={pickFile}
            readFailed={readOn && reading.status === 'failed'}
            readNote={reading.status === 'failed' ? reading.note : undefined}
            senderPhone={senderPhone}
            onPhone={setSenderPhone}
            transactionRef={transactionRef}
            onRef={setTransactionRef}
            errors={errors}
            general={general}
            phoneRef={phoneRef}
            refRef={refRef}
            offline={!useSession.getState().online || navigator.onLine === false}
          />
        )}
      </div>
    </Dialog>
  );
}

/* ------------------------------ shared bits ------------------------------ */

function Alert({ tone = 'warn', children }: { tone?: 'warn' | 'danger' | 'info'; children: React.ReactNode }) {
  const cls = { warn: 'border-warn/30 bg-warn-soft text-warn', danger: 'border-danger/30 bg-danger-soft text-danger', info: 'border-line bg-surface-2 text-ink-2' }[tone];
  return (
    <div role={tone === 'info' ? 'status' : 'alert'} className={cx('flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-[13.5px] font-medium leading-snug', cls)}>
      {tone === 'info' ? <Info className="mt-0.5 size-4 shrink-0" aria-hidden /> : <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function StepIndicator({ step }: { step: Step }) {
  const { t } = useTranslation();
  const names = [t('checkout.steps.summary'), t('checkout.steps.pay'), t('checkout.steps.receipt')];
  return (
    <div>
      <ol className="flex items-center gap-2" aria-label={t('checkout.stepOf', { n: step })}>
        {names.map((name, i) => {
          const n = (i + 1) as Step;
          const done = n < step;
          const current = n === step;
          return (
            <li key={name} className="flex flex-1 items-center gap-2 last:flex-none" aria-current={current ? 'step' : undefined}>
              <span
                className={cx(
                  'grid size-7 shrink-0 place-items-center rounded-full text-[12.5px] font-bold tnum transition-colors duration-150',
                  done ? 'bg-accent text-on-accent' : current ? 'bg-accent-soft text-accent-text ring-2 ring-accent' : 'bg-surface-2 text-ink-3',
                )}
              >
                {done ? <Check className="size-4" aria-hidden /> : n}
              </span>
              <span className={cx('text-[13px] font-semibold', current ? 'text-ink' : 'hidden text-ink-3 sm:inline')}>{name}</span>
              {n < 3 && <span aria-hidden className={cx('h-0.5 flex-1 rounded-full', done ? 'bg-accent' : 'bg-surface-3')} />}
            </li>
          );
        })}
      </ol>
      <p className="sr-only" aria-live="polite">
        {t('checkout.stepOf', { n: step })}: {names[step - 1]}
      </p>
    </div>
  );
}

/* ------------------------------ step 1 ------------------------------ */

export function SummaryStep({
  name,
  target,
  billing: billingProp,
  currentPeriod,
  plan,
  packCases,
  amount,
  lang,
  pv,
  preview,
  note,
  onRetry,
}: {
  name: string;
  target: CheckoutTarget;
  /** The cycle being bought (the renew pop-up lets the dentist change it); defaults to the target's own. */
  billing?: BillingCycle;
  /** What the dentist's current plan covers now: a queued renewal then says "when your current year ends". */
  currentPeriod?: QuotaPeriod;
  plan: PlanDto | undefined;
  packCases: number | undefined;
  amount: number;
  lang: string;
  pv: PreviewState;
  preview: PaymentPreview | null;
  note: ReturnType<typeof previewNote>;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const loading = pv.state === 'loading';
  const billing: BillingCycle = billingProp ?? (target.kind === 'plan' ? (target.billing ?? 'monthly') : 'monthly');
  // A yearly payment gives its cases as ONE pool: the server's promise, else worked out from the plan.
  const pool = billing === 'yearly' && plan ? (preview?.poolCases ?? poolOf(plan)) : null;
  const casesLine = !plan || plan.casesPerMonth === null ? t('checkout.unlimitedCases') : billing === 'yearly' ? t('checkout.casesForYear', { count: pool ?? 0 }) : t('checkout.casesPerMonth', { count: plan.casesPerMonth });
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-2xl border border-line bg-surface-2 p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
            <Sparkles className="size-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="text-[17px] font-bold leading-tight text-ink">{name}</div>
            <div className="mt-0.5 text-[13.5px] text-ink-3">
              {target.kind === 'plan' ? `${t(billing === 'yearly' ? 'checkout.billingYearly' : 'checkout.billingMonthly')} · ${casesLine}` : t('checkout.packCases', { count: packCases ?? 0 })}
            </div>
          </div>
        </div>
        <div className="mt-4 flex items-end justify-between gap-3 border-t border-line pt-4">
          <span className="text-[13.5px] font-semibold text-ink-3">{t('checkout.total')}</span>
          <span className="text-[32px] font-bold leading-none tracking-[-0.02em] text-ink tnum" aria-busy={loading}>
            {formatMoney(amount, lang)}
          </span>
        </div>
      </div>

      {loading && (
        <p className="text-[13px] text-ink-3" role="status">
          {t('checkout.checkingPrice')}
        </p>
      )}
      {pv.state === 'error' && (
        <Alert tone="danger">
          <p>{pv.code === 'plan_not_found' || pv.code === 'pack_not_found' ? t('checkout.itemUnavailable') : t('checkout.previewFailed')}</p>
          <Button size="sm" variant="secondary" className="mt-2" onClick={onRetry}>
            {t('common.retry')}
          </Button>
        </Alert>
      )}
      {pv.state === 'offline' && (
        <Alert tone="warn">
          <span className="flex items-start gap-2">
            <WifiOff className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t('checkout.offlineNote')}
          </span>
        </Alert>
      )}

      {note && (
        <Alert tone="info">
          <span className="flex items-start gap-2" data-testid="preview-note" data-note={note.kind}>
            {note.kind === 'extraDays' ? (
              <Sparkles className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden />
            ) : note.kind === 'startsNow' ? (
              <Zap className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden />
            ) : (
              <CalendarClock className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden />
            )}
            {previewNoteText(note, t, lang, target.kind === 'plan' && plan ? { billing, casesPerMonth: plan.casesPerMonth, poolCases: pool, currentPeriod } : null)}
          </span>
        </Alert>
      )}

      {preview && preview.kind === 'plan' && preview.endsAt && (
        <p className="text-[13.5px] text-ink-2">{t('checkout.runsUntil', { date: formatDate(preview.endsAt, lang) })}</p>
      )}
      {target.kind === 'pack' && <p className="text-[13.5px] text-ink-2">{t('checkout.packNever')}</p>}
    </div>
  );
}

/* ------------------------------ step 1 (renew: how long?) ------------------------------ */

/** Loading prices (a skeleton), or why they are missing: offline with no saved copy, or a failed load with Retry. */
function PricesState({ failed, offline, onRetry }: { failed: boolean; offline: boolean; onRetry: () => void }) {
  const { t } = useTranslation();
  if (!failed) {
    return (
      <div className="flex flex-col gap-3" role="status" aria-busy>
        <p className="text-[13.5px] font-medium text-ink-3">{t('checkout.loadingPrices')}</p>
        <div className="grid gap-2.5 sm:grid-cols-2" aria-hidden>
          {[0, 1].map((i) => (
            <div key={i} className="h-[132px] animate-pulse rounded-xl border border-line bg-surface-2 motion-reduce:animate-none" />
          ))}
        </div>
      </div>
    );
  }
  if (offline) {
    return (
      <Alert tone="warn">
        <span className="flex items-start gap-2">
          <WifiOff className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t('checkout.needInternetRenew')}
        </span>
        <Button size="sm" variant="secondary" className="mt-2" icon={<RefreshCw className="size-4" aria-hidden />} onClick={onRetry}>
          {t('common.retry')}
        </Button>
      </Alert>
    );
  }
  return (
    <Alert tone="danger">
      <p>{t('checkout.pricesFailed')}</p>
      <Button size="sm" variant="secondary" className="mt-2" icon={<RefreshCw className="size-4" aria-hidden />} onClick={onRetry}>
        {t('common.retry')}
      </Button>
    </Alert>
  );
}

/**
 * "How long?": two cards, 1 year first, then 1 month (same look as the top-up amount cards). The year card only exists when the plan has a
 * yearly price. Every claim on a card is true for THIS plan: "+N free" only with a bonus, "Save" only when twelve months cost more,
 * "Best value" only when a case is really cheaper on the yearly price.
 */
function CycleStep({ plan, billing, onPick, lang, standing }: { plan: PlanDto; billing: BillingCycle; onPick: (c: BillingCycle) => void; lang: string; standing: ReturnType<typeof useStanding> }) {
  const { t } = useTranslation();
  const { month, year } = cycleOptions(plan);
  const options = [year, month].filter((o): o is CycleOption => o !== null);
  // A yearly pool that is all used up ends when the new month starts (the payment starts at once): say so on the month card.
  const poolUsedUp = !!standing && standing.kind === 'plan' && standing.period === 'year' && standing.limit !== null && standing.used >= standing.limit;
  return (
    <div>
      <div id="cycle-label" className="mb-2 text-[13px] font-semibold text-ink-2">
        {t('checkout.cycle.label')}
      </div>
      <div role="group" aria-labelledby="cycle-label" className={cx('grid gap-2.5', options.length > 1 && 'sm:grid-cols-2')}>
        {options.map((o) => {
          const selected = billing === o.cycle;
          const yearly = o.cycle === 'yearly';
          return (
            <button
              key={o.cycle}
              type="button"
              data-cycle={o.cycle}
              aria-pressed={selected}
              onClick={() => onPick(o.cycle)}
              className={cx(
                'flex min-h-[88px] flex-col items-start gap-1.5 rounded-xl border p-3 text-start transition-[border-color,background-color] duration-150',
                selected ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:border-line-strong',
              )}
            >
              <span className="flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <span className="text-[13px] font-semibold text-ink-3">{t(yearly ? 'checkout.cycle.year' : 'checkout.cycle.month')}</span>
                {yearly && o.bestValue && <span className="rounded-full bg-accent px-2 py-0.5 text-[11.5px] font-bold text-on-accent">{t('checkout.cycle.bestValue')}</span>}
              </span>
              <span className="text-[20px] font-bold leading-tight text-ink tnum">{formatMoney(o.price, lang)}</span>
              {o.unlimited ? (
                <span className="text-[13.5px] font-semibold text-ink-2">{t(yearly ? 'checkout.cycle.unlimitedYear' : 'checkout.cycle.unlimitedMonth')}</span>
              ) : (
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[13.5px] font-semibold text-ink-2 tnum">{t('checkout.cycle.cases', { count: o.cases ?? 0 })}</span>
                  {yearly && o.bonus > 0 && <span className="rounded-full bg-reward px-2 py-0.5 text-[12px] font-bold text-on-reward tnum">{t('checkout.cycle.bonus', { count: o.bonus })}</span>}
                </span>
              )}
              {yearly && !o.unlimited && <span className="text-[12.5px] leading-snug text-ink-3">{t('checkout.cycle.anyTime')}</span>}
              {yearly && o.saving > 0 && <span className="text-[13px] font-semibold text-ok tnum">{t('checkout.cycle.save', { amount: formatMoney(o.saving, lang) })}</span>}
              {o.perCase !== null && <span className="text-[12.5px] text-ink-3 tnum">{t('checkout.cycle.perCase', { price: formatMoneyCents(o.perCase, lang) })}</span>}
              {yearly && !o.unlimited && <span className="text-[12.5px] leading-snug text-ink-3">{t('checkout.cycle.endWithYear')}</span>}
              {!yearly && poolUsedUp && (
                <span className="flex items-start gap-1.5 text-[12.5px] font-medium leading-snug text-ink-2" data-testid="year-ends-note">
                  <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
                  {t('checkout.cycle.yearEnds')}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------ step 1 (top-up) ------------------------------ */

function TopupStep({
  amount,
  custom,
  onPick,
  onCustom,
  tiers,
  amounts,
  minTopup,
  price,
  lang,
  pv,
  onRetry,
}: {
  amount: number;
  custom: string;
  onPick: (piasters: number) => void;
  onCustom: (text: string) => void;
  tiers: { pay: number; bonus: number }[];
  /** The owner's suggested amounts (piasters), shown as chips. */
  amounts: number[];
  minTopup: number;
  /** Piasters per case = the value of one credit. */
  price: number;
  lang: string;
  pv: PreviewState;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const credit = topupCredit(amount, tiers);
  const got = creditsBreakdown(amount, credit.bonus, price);
  const typed = custom.trim() !== '';
  const tooLow = amount > 0 && amount < minTopup;
  const notNumber = typed && amount === 0;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div id="tiers-label" className="mb-2 text-[13px] font-semibold text-ink-2">
          {t('wallet.pickAmount')}
        </div>
        {amounts.length > 0 && (
          <div role="group" aria-labelledby="tiers-label" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {amounts.map((pay) => {
              const selected = !typed && amount === pay;
              // A bonus shows only when the owner has bonus tiers; with none, every chip is a plain "EGP 100 = 10 cases".
              const cb = creditsBreakdown(pay, topupCredit(pay, tiers).bonus, price);
              return (
                <button
                  key={pay}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onPick(pay)}
                  className={cx(
                    'flex min-h-[88px] flex-col items-start gap-1 rounded-xl border p-3 text-start transition-[border-color,background-color] duration-150',
                    selected ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:border-line-strong',
                  )}
                >
                  <span className="text-[18px] font-bold leading-tight text-ink tnum">{formatMoneyExact(pay, lang)}</span>
                  <span className="text-[13px] font-semibold text-ink-3 tnum">{t('wallet.chipEquals', { count: cb.credits })}</span>
                  {cb.free > 0 && <span className="rounded-full bg-reward px-2 py-0.5 text-[12px] font-bold text-on-reward tnum">{t('wallet.tierBonus', { bonus: cb.free })}</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <Field label={t('wallet.otherAmount')} htmlFor="topup-custom" hint={t('wallet.minHint', { min: formatMoneyExact(minTopup, lang) })}>
        <Input
          id="topup-custom"
          type="text"
          inputMode="numeric"
          dir="ltr"
          autoComplete="off"
          placeholder={String(minTopup / 100)}
          value={custom}
          onChange={(e) => onCustom(e.target.value)}
          aria-invalid={tooLow || notNumber}
          className={cx('text-start', (tooLow || notNumber) && '!border-danger')}
        />
        {(tooLow || notNumber) && (
          <p role="alert" className="text-[12.5px] font-medium text-danger">
            {notNumber ? t('wallet.amountInvalid') : t('wallet.belowMin', { min: formatMoneyExact(minTopup, lang) })}
          </p>
        )}
      </Field>

      <div className="rounded-2xl border border-line bg-surface-2 p-4" aria-live="polite">
        <div className="flex items-end justify-between gap-3">
          <span className="text-[13.5px] font-semibold text-ink-3">{t('wallet.youPay')}</span>
          <span className="text-[26px] font-bold leading-none text-ink tnum">{formatMoneyExact(amount, lang)}</span>
        </div>
        {amount >= minTopup && (
          <div className="mt-3 flex items-end justify-between gap-3 border-t border-line pt-3">
            <span className="text-[13.5px] font-semibold text-ink-3">{t('wallet.youGet')}</span>
            <span className="text-end">
              <span className="block text-[20px] font-bold leading-none text-accent-text tnum">{t('wallet.credits', { count: got.credits })}</span>
              {got.free > 0 && <span className="mt-1 block text-[12.5px] font-semibold text-reward-text tnum">{t('wallet.includesBonus', { bonus: t('wallet.credits', { count: got.free }) })}</span>}
              <span className="mt-1 block text-[12.5px] text-ink-3">{t('wallet.oneCredit')}</span>
            </span>
          </div>
        )}
      </div>

      {pv.state === 'loading' && (
        <p className="text-[13px] text-ink-3" role="status">
          {t('checkout.checkingPrice')}
        </p>
      )}
      {pv.state === 'error' && (
        <Alert tone="danger">
          <p>{pv.code === 'credits_disabled' ? t('wallet.disabled') : pv.code === 'topup_below_minimum' ? t('wallet.belowMin', { min: formatMoneyExact(minTopup, lang) }) : t('checkout.previewFailed')}</p>
          <Button size="sm" variant="secondary" className="mt-2" onClick={onRetry}>
            {t('common.retry')}
          </Button>
        </Alert>
      )}
      {pv.state === 'offline' && (
        <Alert tone="warn">
          <span className="flex items-start gap-2">
            <WifiOff className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t('checkout.offlineNote')}
          </span>
        </Alert>
      )}
      <p className="text-[13.5px] text-ink-2">{t('wallet.neverExpires')}</p>
    </div>
  );
}

/* ------------------------------ step 2 ------------------------------ */

function PayStep({ method, onMethod, amount, lang }: { method: PaymentMethod; onMethod: (m: PaymentMethod) => void; amount: number; lang: string }) {
  const { t } = useTranslation();
  const payment = useBilling((s) => s.plans?.payment);
  if (!payment) return <Alert tone="danger">{t('checkout.payUnavailable')}</Alert>;
  const insta = payment.instapay;
  const voda = payment.vodafone_cash;
  const qrValue = httpUrl(insta.link) ? insta.link.trim() : insta.ipa.trim();
  const noteText = (lang === 'ar' ? payment.note_ar : payment.note_en) || '';
  const tabs: { id: PaymentMethod; label: string }[] = [
    { id: 'instapay', label: t('checkout.instapay') },
    { id: 'vodafone_cash', label: t('checkout.vodafone') },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label={t('checkout.method')} className="grid grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`pay-tab-${tab.id}`}
            aria-selected={method === tab.id}
            aria-controls="pay-panel"
            onClick={() => onMethod(tab.id)}
            className={cx(
              'min-h-11 rounded-[9px] px-3 text-[14px] font-semibold transition-[background-color,color,box-shadow] duration-150',
              method === tab.id ? 'bg-surface text-ink shadow-sm' : 'text-ink-3 hover:text-ink',
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="rounded-2xl border border-accent/30 bg-accent-soft px-4 py-3.5 text-center">
        <div className="text-[13px] font-semibold text-accent-text">{t('checkout.sendExactly')}</div>
        <div className="mt-0.5 text-[34px] font-bold leading-tight tracking-[-0.02em] text-ink tnum">{formatMoney(amount, lang)}</div>
      </div>

      <div id="pay-panel" role="tabpanel" aria-labelledby={`pay-tab-${method}`} className="flex flex-col gap-3">
        {method === 'instapay' ? (
          insta.ipa || insta.link || insta.number ? (
            <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
              {qrValue && <PayQr value={qrValue} />}
              <div className="flex w-full min-w-0 flex-1 flex-col gap-2.5">
                {insta.ipa && <RecipientRow label={t('checkout.ipa')} value={insta.ipa} />}
                {insta.number && <RecipientRow label={t('checkout.instapayNumber')} value={insta.number} />}
                {insta.holder && <RecipientRow label={t('checkout.accountName')} value={insta.holder} plain />}
                {httpUrl(insta.link) && (
                  <a
                    href={insta.link.trim()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] bg-accent px-4 text-[14px] font-semibold text-on-accent transition-colors duration-150 hover:bg-accent-hover"
                  >
                    {t('checkout.openInstapay')}
                    <ArrowUpRight className="size-4 rtl:-scale-x-100" aria-hidden />
                  </a>
                )}
              </div>
            </div>
          ) : (
            <Alert tone="warn">{t('checkout.methodUnavailable')}</Alert>
          )
        ) : voda.number ? (
          <div className="flex flex-col gap-2.5">
            <RecipientRow label={t('checkout.walletNumber')} value={voda.number} />
            {voda.holder && <RecipientRow label={t('checkout.accountName')} value={voda.holder} plain />}
          </div>
        ) : (
          <Alert tone="warn">{t('checkout.methodUnavailable')}</Alert>
        )}
      </div>

      {noteText && <Alert tone="info">{noteText}</Alert>}
      <p className="flex items-start gap-2 text-[13.5px] font-medium leading-snug text-ink-2">
        <Camera className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden />
        {t('checkout.keepReceipt')}
      </p>
    </div>
  );
}

function RecipientRow({ label, value, plain }: { label: string; value: string; plain?: boolean }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-line bg-surface p-3">
      <div className="min-w-0 flex-1">
        <div className="text-[12px] font-semibold text-ink-3">{label}</div>
        <span dir={plain ? undefined : 'ltr'} className="inline-block break-all text-[15px] font-semibold text-ink tnum">
          {value}
        </span>
      </div>
      {!plain && <CopyButton value={value} label={label} />}
    </div>
  );
}

/* ------------------------------ step 3 ------------------------------ */

function ReceiptStep({
  file,
  previewUrl,
  onFile,
  senderPhone,
  onPhone,
  transactionRef,
  onRef,
  errors,
  general,
  phoneRef,
  refRef,
  offline,
  readFailed,
  readNote,
}: {
  file: File | null;
  previewUrl: string | null;
  onFile: (f: File | null) => void;
  senderPhone: string;
  onPhone: (v: string) => void;
  transactionRef: string;
  onRef: (v: string) => void;
  errors: Record<string, string>;
  general: string | null;
  phoneRef: React.RefObject<HTMLInputElement>;
  refRef: React.RefObject<HTMLInputElement>;
  offline: boolean;
  /** The picture was tried on this device and could not be read: say so, and the dentist types the id. */
  readFailed?: boolean;
  /** Why it failed, when the reader knows (the numbers are in Arabic numerals): a more helpful line than the general one. */
  readNote?: ReceiptScanNote;
}) {
  const { t } = useTranslation();
  const chooseRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const err = (code?: string) => (code ? t(`checkout.errors.${code}`, { defaultValue: t('checkout.errors.unknown') }) : undefined);
  const size = file ? (file.size >= 1024 * 1024 ? `${(file.size / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(file.size / 1024))} KB`) : '';

  return (
    <div className="flex flex-col gap-4">
      {readFailed && <Alert tone="warn">{readNote === 'arabic_digits' ? t('checkout.read.arabicDigits') : t('checkout.read.failed')}</Alert>}
      {offline && (
        <Alert tone="warn">
          <span className="flex items-start gap-2">
            <WifiOff className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t('checkout.offlineSubmit')}
          </span>
        </Alert>
      )}

      <div className="flex flex-col gap-1.5">
        <span id="receipt-label" className="text-[13px] font-semibold text-ink-2">
          {t('checkout.receipt')} <span className="text-danger" aria-hidden>*</span>
        </span>
        <input ref={chooseRef} type="file" accept="image/*,application/pdf" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => { onFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => { onFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />

        {file ? (
          <div className={cx('flex items-center gap-3 rounded-xl border bg-surface p-3', errors.receipt ? 'border-danger' : 'border-line')}>
            <div className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-lg bg-surface-2 text-ink-3">
              {previewUrl ? <img src={previewUrl} alt={t('checkout.receiptPreview')} className="size-full object-cover" /> : <FileText className="size-7" aria-hidden />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14px] font-semibold text-ink" dir="auto">{file.name}</div>
              <div className="text-[12.5px] text-ink-3 tnum">{size}</div>
              <button type="button" onClick={() => chooseRef.current?.click()} className="mt-1 inline-flex min-h-11 items-center text-[13.5px] font-semibold text-accent-text hover:underline">
                {t('checkout.replaceFile')}
              </button>
            </div>
            <button type="button" aria-label={t('common.remove')} title={t('common.remove')} onClick={() => onFile(null)} className="grid size-11 shrink-0 place-items-center rounded-lg text-ink-3 hover:bg-surface-2 hover:text-ink">
              <X className="size-[18px]" aria-hidden />
            </button>
          </div>
        ) : (
          <div className={cx('flex flex-col items-center gap-3 rounded-xl border-2 border-dashed px-4 py-6 text-center', errors.receipt ? 'border-danger bg-danger-soft/40' : 'border-line-strong bg-surface-2')}>
            <span className="grid size-11 place-items-center rounded-full bg-surface text-accent-text shadow-sm">
              <Upload className="size-5" aria-hidden />
            </span>
            <p className="max-w-xs text-[13.5px] leading-snug text-ink-2">{t('checkout.receiptHint')}</p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="secondary" className="!h-11" aria-describedby="receipt-label" onClick={() => chooseRef.current?.click()} icon={<Upload className="size-4" aria-hidden />}>
                {t('checkout.chooseFile')}
              </Button>
              <Button variant="secondary" className="!h-11 md:hidden" onClick={() => cameraRef.current?.click()} icon={<Camera className="size-4" aria-hidden />}>
                {t('checkout.takePhoto')}
              </Button>
            </div>
          </div>
        )}
        {errors.receipt && (
          <p role="alert" className="text-[12.5px] font-medium text-danger">
            {err(errors.receipt)}
          </p>
        )}
      </div>

      <Field label={t('checkout.senderPhone')} htmlFor="ck-phone" hint={errors.senderPhone ? undefined : t('checkout.senderPhoneHint')}>
        <Input
          id="ck-phone"
          ref={phoneRef}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          dir="ltr"
          value={senderPhone}
          onChange={(e) => onPhone(e.target.value)}
          aria-invalid={!!errors.senderPhone}
          aria-describedby={errors.senderPhone ? 'ck-phone-err' : undefined}
          className={cx('text-start', errors.senderPhone && '!border-danger')}
        />
        {errors.senderPhone && (
          <p id="ck-phone-err" role="alert" className="text-[12.5px] font-medium text-danger">
            {err(errors.senderPhone)}
          </p>
        )}
      </Field>

      <Field label={t('checkout.transactionRef')} htmlFor="ck-ref" hint={errors.transactionRef ? undefined : t('checkout.transactionRefHint')}>
        <Input
          id="ck-ref"
          ref={refRef}
          dir="ltr"
          autoComplete="off"
          autoCapitalize="characters"
          maxLength={64}
          value={transactionRef}
          onChange={(e) => onRef(e.target.value)}
          aria-invalid={!!errors.transactionRef}
          aria-describedby={errors.transactionRef ? 'ck-ref-err' : undefined}
          className={cx('text-start', errors.transactionRef && '!border-danger')}
        />
        {errors.transactionRef && (
          <p id="ck-ref-err" role="alert" className="text-[12.5px] font-medium text-danger">
            {err(errors.transactionRef)}
          </p>
        )}
      </Field>

      {general && <Alert tone="danger">{t(`checkout.general.${general}`, { defaultValue: t('checkout.general.unknown') })}</Alert>}

      <p className="flex items-start gap-2 text-[12.5px] leading-snug text-ink-3">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-ok" aria-hidden />
        {t('checkout.receiptPrivacy')}
      </p>
    </div>
  );
}

/* ------------------------------ step 3, the screenshot way ------------------------------ */

/** One read field: its label says where the value came from, and a green tick shows it was read off the picture (and not changed since). */
function ReadField({
  id,
  label,
  readLabel,
  ok,
  value,
  onChange,
  error,
  hint,
  inputRef,
  mode,
}: {
  id: string;
  label: string;
  readLabel: string;
  ok: boolean;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  hint?: string;
  inputRef?: React.RefObject<HTMLInputElement>;
  mode?: 'decimal' | 'text' | 'tel';
}) {
  const { t } = useTranslation();
  return (
    <Field
      label={ok ? readLabel : label}
      htmlFor={id}
      hint={error ? undefined : hint}
      aside={
        ok ? (
          <span data-read-ok className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-ok">
            <Check className="size-4" aria-hidden />
            {t('checkout.read.readTag')}
          </span>
        ) : undefined
      }
    >
      <Input
        id={id}
        ref={inputRef}
        dir="ltr"
        autoComplete="off"
        inputMode={mode}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-err` : undefined}
        className={cx('h-11 text-start font-semibold tnum', ok && '!border-ok/50 !bg-ok-soft', error && '!border-danger')}
      />
      {error && (
        <p id={`${id}-err`} role="alert" className="text-[12.5px] font-medium text-danger">
          {error}
        </p>
      )}
    </Field>
  );
}

function ScreenshotStep({
  file,
  previewUrl,
  onFile,
  onRemove,
  reading,
  amount,
  lang,
  amountText,
  onAmount,
  receiverText,
  onReceiver,
  senderPhone,
  onPhone,
  transactionRef,
  onRef,
  errors,
  general,
  phoneRef,
  refRef,
  offline,
  onType,
}: {
  file: File | null;
  previewUrl: string | null;
  onFile: (f: File | null) => void;
  onRemove: () => void;
  reading: ReadState;
  /** What this recharge costs (piasters), to say so when the picture shows another amount. */
  amount: number;
  lang: string;
  amountText: string;
  onAmount: (v: string) => void;
  receiverText: string;
  onReceiver: (v: string) => void;
  senderPhone: string;
  onPhone: (v: string) => void;
  transactionRef: string;
  onRef: (v: string) => void;
  errors: Record<string, string>;
  general: string | null;
  phoneRef: React.RefObject<HTMLInputElement>;
  refRef: React.RefObject<HTMLInputElement>;
  offline: boolean;
  onType: () => void;
}) {
  const { t } = useTranslation();
  const pickRef = useRef<HTMLInputElement>(null);
  const err = (code?: string) => (code ? t(`checkout.errors.${code}`, { defaultValue: t('checkout.errors.unknown') }) : undefined);
  const done = reading.status === 'done' ? reading.read : null;
  const shown = textToPiasters(amountText);
  const mismatch = !!done && shown !== null && amount > 0 && shown !== amount;

  return (
    <div className="flex flex-col gap-4">
      {offline && (
        <Alert tone="warn">
          <span className="flex items-start gap-2">
            <WifiOff className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t('checkout.offlineSubmit')}
          </span>
        </Alert>
      )}
      <input
        ref={pickRef}
        type="file"
        accept="image/*"
        data-shot-input
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          onFile(e.target.files?.[0] ?? null);
          e.target.value = '';
        }}
      />

      {!file ? (
        <>
          <section className="rounded-2xl border border-line bg-surface p-4">
            <h3 className="text-[16px] font-bold leading-snug text-ink">{t('checkout.read.title', { amount: formatMoney(amount, lang) })}</h3>
            <ol className="mt-3 flex flex-col divide-y divide-line">
              {(['instapay', 'vodafone', 'screenshotOnly'] as const).map((k, i) => (
                <li key={k} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                  <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-accent text-[13px] font-bold text-on-accent" aria-hidden>
                    {i + 1}
                  </span>
                  <span className="text-[14.5px] leading-snug text-ink">{t(`checkout.read.${k}`)}</span>
                </li>
              ))}
            </ol>
          </section>
          <Button variant="primary" size="lg" className="w-full !h-12" icon={<ImagePlus className="size-5" aria-hidden />} onClick={() => pickRef.current?.click()}>
            {t('checkout.read.attach')}
          </Button>
          {errors.receipt && (
            <p role="alert" className="text-center text-[12.5px] font-medium text-danger">
              {err(errors.receipt)}
            </p>
          )}
          <p className="text-center text-[13.5px] leading-snug text-ink-3">{t('checkout.read.noTyping')}</p>
          <button type="button" onClick={onType} className="mx-auto inline-flex min-h-11 items-center px-2 text-[13.5px] font-semibold text-accent-text hover:underline">
            {t('checkout.read.typeInstead')}
          </button>
        </>
      ) : (
        <>
          <div className={cx('flex items-center gap-3 rounded-xl border bg-surface p-3', errors.receipt ? 'border-danger' : 'border-line')}>
            <div className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-lg bg-surface-2 text-ink-3">
              {previewUrl ? <img src={previewUrl} alt={t('checkout.receiptPreview')} className="size-full object-cover" /> : <FileText className="size-7" aria-hidden />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14px] font-semibold text-ink" dir="auto">
                {file.name}
              </div>
              <button type="button" onClick={() => pickRef.current?.click()} className="mt-1 inline-flex min-h-11 items-center text-[13.5px] font-semibold text-accent-text hover:underline">
                {t('checkout.read.replace')}
              </button>
            </div>
            <button type="button" aria-label={t('common.remove')} title={t('common.remove')} onClick={onRemove} className="grid size-11 shrink-0 place-items-center rounded-lg text-ink-3 hover:bg-surface-2 hover:text-ink">
              <X className="size-[18px]" aria-hidden />
            </button>
          </div>
          {errors.receipt && (
            <p role="alert" className="text-[12.5px] font-medium text-danger">
              {err(errors.receipt)}
            </p>
          )}

          {reading.status === 'reading' && (
            <div role="status" aria-live="polite" data-reading className="flex items-center gap-3 rounded-xl border border-line bg-surface-2 px-4 py-3.5 text-[14px] font-medium text-ink-2">
              <LoaderCircle className="size-5 shrink-0 text-accent-text motion-safe:animate-spin" aria-hidden />
              {t('checkout.read.reading')}
            </div>
          )}

          {done && (
            <div className="flex flex-col gap-3.5">
              {mismatch && <Alert tone="warn">{t('checkout.read.amountMismatch', { read: formatMoney(shown!, lang), expected: formatMoney(amount, lang) })}</Alert>}
              <ReadField
                id="ck-amount"
                label={t('checkout.read.amount')}
                readLabel={t('checkout.read.amountRead')}
                ok={done.amount !== undefined && shown === done.amount}
                value={amountText}
                onChange={onAmount}
                mode="decimal"
                error={err(errors.amount)}
                hint={done.amount === undefined ? t('checkout.read.notRead') : undefined}
              />
              <ReadField
                id="ck-ref"
                label={t('checkout.transactionRef')}
                readLabel={t('checkout.read.refRead')}
                ok={!!done.ref && transactionRef.trim() === done.ref}
                value={transactionRef}
                onChange={onRef}
                inputRef={refRef}
                error={err(errors.transactionRef)}
                hint={done.ref ? undefined : t('checkout.read.refNotRead')}
              />
              <ReadField
                id="ck-receiver"
                label={t('checkout.read.receiver')}
                readLabel={t('checkout.read.receiverRead')}
                ok={!!done.receiver && receiverText.trim() === done.receiver}
                value={receiverText}
                onChange={onReceiver}
                hint={done.receiver === undefined ? t('checkout.read.notRead') : undefined}
              />
              <Field label={t('checkout.read.phoneFromAccount')} htmlFor="ck-phone" hint={errors.senderPhone ? undefined : t('checkout.senderPhoneHint')}>
                <Input
                  id="ck-phone"
                  ref={phoneRef}
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  dir="ltr"
                  value={senderPhone}
                  onChange={(e) => onPhone(e.target.value)}
                  aria-invalid={!!errors.senderPhone}
                  aria-describedby={errors.senderPhone ? 'ck-phone-err' : undefined}
                  className={cx('h-11 text-start font-semibold tnum', errors.senderPhone && '!border-danger')}
                />
                {errors.senderPhone && (
                  <p id="ck-phone-err" role="alert" className="text-[12.5px] font-medium text-danger">
                    {err(errors.senderPhone)}
                  </p>
                )}
              </Field>
            </div>
          )}
        </>
      )}

      {general && <Alert tone="danger">{t(`checkout.general.${general}`, { defaultValue: t('checkout.general.unknown') })}</Alert>}

      <p className="flex items-start gap-2 text-[12.5px] leading-snug text-ink-3">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-ok" aria-hidden />
        {t('checkout.receiptPrivacy')}
      </p>
    </div>
  );
}

/* ------------------------------ done ------------------------------ */

function OutcomeView({ outcome, owner }: { outcome: NonNullable<Outcome>; owner: string }) {
  const { t, i18n } = useTranslation();
  if (outcome.kind === 'queued') {
    return (
      <div className="flex flex-col items-center gap-3 py-4 text-center" role="status">
        <span className="grid size-14 place-items-center rounded-full bg-warn-soft text-warn">
          <WifiOff className="size-7" aria-hidden />
        </span>
        <h3 className="text-[18px] font-bold text-ink">{t('checkout.queuedTitle')}</h3>
        <p className="max-w-sm text-[14px] leading-relaxed text-ink-3">{t('checkout.queuedBody')}</p>
      </div>
    );
  }
  // Approved at once: only when the system really approved (a dry run never shows this: the dentist cannot tell it is being watched).
  if (approvedByItself({ auto: outcome.auto })) {
    const amount = formatMoney(outcome.amount, i18n.language);
    return (
      <div role="status" data-outcome="approved" className="flex flex-col gap-1 rounded-2xl border border-ok/40 bg-ok-soft px-4 py-4">
        <h3 className="flex items-center gap-2 text-[18px] font-bold text-ink">
          <CircleCheck className="size-6 shrink-0 text-ok" aria-hidden />
          {t(outcome.topup ? 'checkout.approvedTitle' : 'checkout.approvedTitlePaid', { amount })}
        </h3>
        <p className="text-[14px] leading-relaxed text-ink-2">
          {t(outcome.topup ? 'checkout.approvedBody' : 'checkout.approvedBodyPaid')} {t('checkout.referenceIs', { ref: outcome.referenceCode })}
        </p>
      </div>
    );
  }
  // The screenshot way, not approved at once (or watched in a dry run): "received, being checked".
  if (outcome.viaReading) {
    return (
      <div role="status" data-outcome="received" className="flex flex-col gap-1 rounded-2xl border border-warn/40 bg-warn-soft px-4 py-4">
        <h3 className="flex items-center gap-2 text-[18px] font-bold text-ink">
          <CalendarClock className="size-6 shrink-0 text-warn" aria-hidden />
          {t('checkout.receivedTitle')}
        </h3>
        <p className="text-[14px] leading-relaxed text-ink-2">{owner ? t('checkout.receivedBody', { owner }) : t('checkout.receivedBodyPlain')}</p>
        <p className="mt-1 text-[13px] text-ink-3">{t('checkout.referenceIs', { ref: outcome.referenceCode })}</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center gap-3 py-4 text-center" role="status">
      <span className="grid size-14 place-items-center rounded-full bg-ok-soft text-ok">
        <CircleCheck className="size-8" aria-hidden />
      </span>
      <h3 className="text-[18px] font-bold text-ink">{t('checkout.sentTitle')}</h3>
      <div className="flex flex-col items-center gap-1">
        <span className="text-[12.5px] font-semibold text-ink-3">{t('checkout.reference')}</span>
        <div className="flex items-center gap-2">
          <span dir="ltr" className="rounded-lg bg-surface-2 px-3 py-1.5 text-[18px] font-bold tracking-wide text-ink tnum">
            {outcome.referenceCode}
          </span>
          <CopyButton value={outcome.referenceCode} label={t('checkout.reference')} />
        </div>
      </div>
      <p className="max-w-sm text-[14px] leading-relaxed text-ink-3">{t('checkout.sentBody')}</p>
    </div>
  );
}
