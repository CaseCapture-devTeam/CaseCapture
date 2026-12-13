import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, FolderOpen, Send } from 'lucide-react';
import { useSession } from '@/features/auth/session';
import { Button, Segmented } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { ProblemBox } from '../dialog/bits';
import type { StageView } from '@/features/cases/journey';

type When = 'before' | 'during' | 'after';

/**
 * A contributor adds a picture to a stage they own: which step (or the whole stage), when it was taken, then the camera or the files. The picture is made
 * small and locked on this device before it leaves it. Sending needs a connection (said in words when there is none). Closing returns focus to the
 * button that opened it.
 */
export function AddPhotoSheet({
  open,
  onOpenChange,
  stage,
  say = (x) => x,
  lead,
  send,
  initialStepKey = '',
  title,
  hideWhen = false,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  stage: StageView | undefined;
  /** Prints a step the app wrote in the language in use; the picture is still filed under the step's key. */
  say?: (text: string) => string;
  /** The lead's name, for "waiting for Dr X's device". */
  lead: string;
  send: (input: { stageId: string; stepKey?: string; role: When; file: File }) => Promise<void>;
  /** The step that is chosen when it opens (the link for another app opens it from a step's own camera button). */
  initialStepKey?: string;
  /** Another title (a picture added to a line of the diagnosis has no stage). */
  title?: string;
  /** Leave out "before / during / after" (a picture of a diagnosis line is not about a moment of the treatment). */
  hideWhen?: boolean;
}) {
  const { t } = useTranslation();
  const online = useSession((s) => s.online);
  const [stepKey, setStepKey] = useState('');
  const [when, setWhen] = useState<When>('during');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<'notImage' | 'error' | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);

  // Fresh every time it opens.
  useEffect(() => {
    if (!open) return;
    setStepKey(initialStepKey);
    setWhen('during');
    setFile(null);
    setProblem(null);
    setBusy(false);
  }, [open, stage?.id, initialStepKey]);
  useEffect(() => {
    if (!file) return setPreview(null);
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (f.type && !f.type.startsWith('image/')) return setProblem('notImage');
    setProblem(null);
    setFile(f);
  };
  const go = async () => {
    if (!file || !stage || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await send({ stageId: stage.id, ...(stepKey ? { stepKey } : {}), role: when, file });
      toast(t('team.addPhoto.sent', { lead }), { tone: 'ok' });
      onOpenChange(false);
    } catch {
      setProblem('error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title ?? t('team.addPhoto.title', { stage: stage?.title ?? '' })}
      description={t('team.addPhoto.hint', { lead })}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={busy} disabled={!file || !online} icon={<Send className="size-4" aria-hidden />} onClick={() => void go()} data-testid="addphoto-send">
            {busy ? t('team.addPhoto.sending') : t('team.addPhoto.send')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1" data-testid="addphoto">
        {stage && stage.steps.length > 0 && (
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold text-ink-2">{t('team.addPhoto.step')}</span>
            <select
              value={stepKey}
              onChange={(e) => setStepKey(e.target.value)}
              className="h-11 rounded-[10px] border border-line bg-surface px-3 text-[14.5px] text-ink outline-none focus:border-accent focus:ring-[3px] focus:ring-accent/20"
            >
              <option value="">{t('team.addPhoto.wholeStage')}</option>
              {stage.steps.map((s) => (
                <option key={s.key} value={s.key}>
                  {say(s.text)}
                </option>
              ))}
            </select>
          </label>
        )}
        {!hideWhen && (
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold text-ink-2">{t('team.addPhoto.when')}</span>
            <Segmented<When>
              value={when}
              onChange={setWhen}
              options={[
                { value: 'before', label: t('team.view.before') },
                { value: 'during', label: t('team.view.during') },
                { value: 'after', label: t('team.view.after') },
              ]}
            />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button icon={<Camera className="size-4" aria-hidden />} onClick={() => camera.current?.click()}>
            {file ? t('team.addPhoto.change') : t('team.addPhoto.camera')}
          </Button>
          <Button icon={<FolderOpen className="size-4" aria-hidden />} onClick={() => files.current?.click()}>
            {t('team.addPhoto.files')}
          </Button>
          <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" data-testid="addphoto-camera" onChange={(e) => pick(e.target.files?.[0])} />
          <input ref={files} type="file" accept="image/*" className="hidden" data-testid="addphoto-files" onChange={(e) => pick(e.target.files?.[0])} />
        </div>
        {preview && (
          <div className="flex flex-col gap-1.5" role="status">
            <img data-patient-photo src={preview} alt={t('team.addPhoto.preview')} className="max-h-56 w-full rounded-xl border border-line object-contain" />
            <span className="text-[12.5px] font-medium text-ok">{t('team.addPhoto.ready')}</span>
          </div>
        )}
        {!online && (
          <p role="status" className="text-[13px] leading-snug text-warn" data-testid="addphoto-offline">
            {t('team.addPhoto.offline')}
          </p>
        )}
        {problem && <ProblemBox testId="addphoto-problem">{t(`team.addPhoto.${problem}`)}</ProblemBox>}
      </div>
    </Dialog>
  );
}
