import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LoaderCircle, TriangleAlert } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { db } from '@/storage/db';
import { STORAGE_STEPS, lastStorageTest, runStorageTest, type StorageTestResult } from './storageTest';
import { Section } from './syncParts';

type State = { kind: 'idle' } | { kind: 'running'; step: number } | { kind: 'error' } | { kind: 'done'; result: StorageTestResult };

/**
 * "Test this device's storage": a button that times the few things a backup asks of this device's database and tells, in plain words, what is slow. The last result stays
 * on this device and is part of the copied details. The numbers come from `runStorageTest`; the sentence from `verdictOf` (both in storageTest.ts).
 */
export function StorageTestSection({ ms, when }: { ms: (v: number) => string; when: (at: number) => string }) {
  const { t } = useTranslation();
  const [state, setState] = useState<State>({ kind: 'idle' });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    // The last result kept on this device is shown at once.
    void lastStorageTest(db).then((r) => {
      if (r && alive.current) setState((was) => (was.kind === 'idle' ? { kind: 'done', result: r } : was));
    });
    return () => {
      alive.current = false;
    };
  }, []);

  const run = useCallback(async () => {
    setState({ kind: 'running', step: 0 });
    try {
      const result = await runStorageTest({ db, onStep: (_s, index) => alive.current && setState({ kind: 'running', step: index }) });
      if (!alive.current) return;
      setState({ kind: 'done', result });
    } catch {
      if (alive.current) setState({ kind: 'error' });
    }
  }, []);

  const running = state.kind === 'running';
  const result = state.kind === 'done' ? state.result : null;
  const eachMs = (v: number) => (v < 10 ? t('syncDetails.ms', { n: String(Math.round(v * 10) / 10) }) : ms(v));

  return (
    <Section title={t('syncDetails.storageTest.title')} hint={t('syncDetails.storageTest.hint')}>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          className="!h-11"
          disabled={running}
          icon={running ? <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : undefined}
          onClick={() => void run()}
          data-storage-test-run
        >
          {result ? t('syncDetails.storageTest.again') : t('syncDetails.storageTest.run')}
        </Button>
        {running && (
          <p className="text-[14px] text-ink-3" role="status" data-storage-test-progress>
            {t('syncDetails.storageTest.running', { n: Math.min(STORAGE_STEPS.length, state.step + 1), total: STORAGE_STEPS.length })}
          </p>
        )}
        {!running && !result && state.kind !== 'error' && <p className="text-[14px] text-ink-3">{t('syncDetails.storageTest.notYet')}</p>}
      </div>
      {state.kind === 'error' && (
        <p className="mt-3 flex items-start gap-2 text-[14px] text-warn" role="alert">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t('syncDetails.storageTest.error')}
        </p>
      )}
      {result && !running && (
        <div className="mt-4" data-storage-test-result data-verdict={result.verdict}>
          <p className="text-[12.5px] text-ink-3">{t('syncDetails.storageTest.last', { when: when(result.at) })}</p>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[420px] border-collapse text-[13.5px]">
              <thead>
                <tr className="text-ink-3">
                  <th scope="col" className="py-1.5 pe-3 text-start font-semibold">
                    {t('syncDetails.storageTest.colStep')}
                  </th>
                  <th scope="col" className="px-2 py-1.5 text-end font-semibold">
                    {t('syncDetails.storageTest.colTried')}
                  </th>
                  <th scope="col" className="px-2 py-1.5 text-end font-semibold">
                    {t('syncDetails.storageTest.colTotal')}
                  </th>
                  <th scope="col" className="ps-2 py-1.5 text-end font-semibold">
                    {t('syncDetails.storageTest.colEach')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {result.steps.map((s) => (
                  <tr key={s.step} data-step={s.step}>
                    <th scope="row" className="py-2 pe-3 text-start font-normal text-ink-2">
                      {t(`syncDetails.storageTest.steps.${s.step}`)}
                    </th>
                    {s.failed ? (
                      <td colSpan={3} className="px-2 py-2 text-end font-semibold text-warn">
                        {t(`syncDetails.storageTest.${s.failed === 'timeout' ? 'timeout' : 'failed'}`)}
                      </td>
                    ) : s.items === 0 ? (
                      <td colSpan={3} className="px-2 py-2 text-end text-ink-3">
                        {t('syncDetails.storageTest.none')}
                      </td>
                    ) : (
                      <>
                        <td className="px-2 py-2 text-end tabular-nums text-ink">{s.items}</td>
                        <td className="px-2 py-2 text-end font-semibold tabular-nums text-ink">{ms(s.ms)}</td>
                        <td className="ps-2 py-2 text-end tabular-nums text-ink-2">{eachMs(s.perItemMs)}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 rounded-xl bg-surface-2 p-3">
            <h3 className="text-[13px] font-semibold text-ink-3">{t('syncDetails.storageTest.verdictTitle')}</h3>
            <p className="mt-1 text-[14.5px] leading-snug text-ink" role="status" data-storage-verdict>
              {t(`syncDetails.storageTest.verdict.${result.verdict}`, { time: ms(result.pictureMs) })}
            </p>
          </div>
        </div>
      )}
    </Section>
  );
}
