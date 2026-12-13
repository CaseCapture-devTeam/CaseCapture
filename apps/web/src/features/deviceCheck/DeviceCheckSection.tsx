import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Info, LoaderCircle, TriangleAlert } from 'lucide-react';
import { Button, cx } from '@/ui/primitives';
import { Section } from '@/features/sync/syncParts';
import { useDeviceCheck } from './store';
import type { DeviceLine } from './check';

/** The words of one line: its label, its sentence and (for a warning or a guide) the steps. Missing texts never break the screen. */
export function useLineText() {
  const { t, i18n } = useTranslation();
  return (l: DeviceLine) => {
    const key = `deviceCheck.line.${l.id}.${l.variant}`;
    const stepsKey = `deviceCheck.steps.${l.id}.${l.variant}`;
    const steps = i18n.exists(stepsKey) ? (t(stepsKey, { returnObjects: true }) as unknown) : [];
    return {
      label: t(`deviceCheck.label.${l.id}`),
      reason: t(key, l.params),
      steps: Array.isArray(steps) ? (steps as string[]) : [],
    };
  };
}

const ICON = { ok: Check, warn: TriangleAlert, info: Info } as const;
const TONE = { ok: 'text-ok', warn: 'text-warn', info: 'text-ink-3' } as const;

/**
 * "This device" on the Sync details screen: one line per question (a tick, a warning or a note), the plain reason, and for a warning the exact steps. Reads the result of the check made at
 * start and makes a fresh cheap one when it opens; "Test the connection" also times our server and Google Drive (a tiny request each).
 */
export function DeviceCheckSection() {
  const { t } = useTranslation();
  const lines = useDeviceCheck((s) => s.lines);
  const running = useDeviceCheck((s) => s.running);
  const run = useDeviceCheck((s) => s.run);
  const protect = useDeviceCheck((s) => s.protect);
  const text = useLineText();
  const [answer, setAnswer] = useState<'yes' | 'no' | 'unknown' | null>(null);
  const [network, setNetwork] = useState(false);

  useEffect(() => {
    void run();
  }, [run]);

  const onProtect = async () => {
    const a = await protect();
    setAnswer(a === true ? 'yes' : a === false ? 'no' : 'unknown');
  };
  const onNetwork = async () => {
    setNetwork(true);
    await run({ network: true });
    setNetwork(false);
  };

  return (
    <Section title={t('deviceCheck.title')} hint={t('deviceCheck.hint')}>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" className="!h-11" disabled={running} onClick={() => void run()} data-device-check-run>
          {running && !network ? t('deviceCheck.running') : t('deviceCheck.run')}
        </Button>
        <Button
          variant="secondary"
          className="!h-11"
          disabled={running}
          icon={running && network ? <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : undefined}
          onClick={() => void onNetwork()}
          data-device-check-network
        >
          {running && network ? t('deviceCheck.running') : t('deviceCheck.runNetwork')}
        </Button>
      </div>

      {!lines && (
        <p className="mt-3 flex min-h-11 items-center gap-2 text-[14px] text-ink-3" role="status">
          <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
          {t('deviceCheck.loading')}
        </p>
      )}

      {lines && (
        <ul className="mt-3 divide-y divide-line" data-device-check>
          {lines.map((l) => {
            const Icon = ICON[l.status];
            const { label, reason, steps } = text(l);
            return (
              <li key={l.id} className="py-3" data-device-line={l.id} data-status={l.status}>
                <div className="flex items-start gap-2.5">
                  <Icon className={cx('mt-0.5 size-5 shrink-0', TONE[l.status])} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="text-[14.5px] font-semibold text-ink">
                      {label}
                      <span className="sr-only">{`: ${t(`deviceCheck.status.${l.status}`)}`}</span>
                    </p>
                    <p className="mt-0.5 text-[14px] leading-snug text-ink-2">{reason}</p>
                    {l.status !== 'ok' && steps.length > 0 && (
                      <div className="mt-2">
                        <p className="text-[13px] font-semibold text-ink-3">{t('deviceCheck.stepsTitle')}</p>
                        <ol className="mt-1 list-decimal space-y-1 ps-5 text-[14px] leading-snug text-ink-2">
                          {steps.map((s, i) => (
                            <li key={i}>{s}</li>
                          ))}
                        </ol>
                      </div>
                    )}
                    {l.id === 'persistent' && l.status === 'warn' && (
                      <div className="mt-3">
                        <Button variant="secondary" className="!h-auto min-h-11 max-w-full whitespace-normal py-2 text-center" disabled={running} onClick={() => void onProtect()} data-device-protect>
                          {t('deviceCheck.protect')}
                        </Button>
                        {answer && (
                          <p className="mt-2 text-[13.5px] text-ink-2" role="status" data-device-protect-answer={answer}>
                            {t(`deviceCheck.protectAnswer.${answer}`)}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}
