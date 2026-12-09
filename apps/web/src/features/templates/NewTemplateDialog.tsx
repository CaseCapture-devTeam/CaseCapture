import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import type { ContentIcon } from '@casecapture/shared';
import { allSpecialties, useSpecialties } from '@/app/stores';
import { Button, Field, Input, cx, inputCls } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { IconPicker } from '@/features/admin/content/SpecialtyTabs';
import { IssueLine } from '@/features/admin/content/ui';
import { trackFeature } from '@/features/sync/caseEvents';
import { OWN_NAME_MAX } from './convert';
import { BLANK_START, OwnTemplateError, createOwnTemplate } from './repo';

/**
 * "New template": a name (required, shown in both languages unless an Arabic name is given), an icon and what to start from. The new template
 * is a normal template of the dentist's own (see repo.ts createOwnTemplate) and opens in the editor so its lists can be shaped at once.
 */
export function NewTemplateDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  useSpecialties((s) => s.custom);
  const ar = i18n.language === 'ar';
  const [name, setName] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [icon, setIcon] = useState<ContentIcon>('stethoscope');
  const [startFrom, setStartFrom] = useState('general');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<'name_required' | 'name_too_long' | 'limit' | null>(null);

  // A fresh form every time it opens.
  useEffect(() => {
    if (!open) return;
    setName('');
    setNameAr('');
    setIcon('stethoscope');
    setStartFrom('general');
    setProblem(null);
    setBusy(false);
  }, [open]);

  const tooLong = [...name.trim()].length > OWN_NAME_MAX || [...nameAr.trim()].length > OWN_NAME_MAX;
  const nameIssue = problem === 'name_required' ? 'required' : tooLong || problem === 'name_too_long' ? 'too_long' : undefined;
  const choices = allSpecialties();

  const create = async () => {
    if (busy) return;
    if (!name.trim()) return void setProblem('name_required');
    if (tooLong) return void setProblem('name_too_long');
    setBusy(true);
    try {
      const row = await createOwnTemplate({ name, nameAr, icon, startFrom });
      void trackFeature('template_own_create');
      toast(t('specialtyTemplates.newDone', { name: row.name }), { tone: 'ok' });
      onOpenChange(false);
      onCreated(row.id);
    } catch (e) {
      if (e instanceof OwnTemplateError) setProblem(e.code);
      else {
        console.error(e);
        toast(t('specialtyTemplates.newFailed'), { tone: 'error' });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('specialtyTemplates.newTitle')}
      description={t('specialtyTemplates.newIntro')}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon={<Plus className="size-4" aria-hidden />} disabled={busy} onClick={() => void create()}>
            {busy ? t('specialtyTemplates.creating') : t('specialtyTemplates.create')}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4 pt-1"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <Field label={t('specialtyTemplates.identity.name')} htmlFor="new-tpl-name" aside={<span className={cx('text-[12px] tnum', tooLong ? 'font-bold text-danger' : 'text-ink-3')}>{[...name.trim()].length}/{OWN_NAME_MAX}</span>}>
          <Input
            id="new-tpl-name"
            value={name}
            autoFocus
            autoComplete="off"
            aria-invalid={!!nameIssue || undefined}
            aria-describedby={nameIssue ? 'new-tpl-name-issue' : undefined}
            className={cx(nameIssue && '!border-danger')}
            onChange={(e) => {
              setName(e.target.value);
              if (problem && problem !== 'limit') setProblem(null);
            }}
          />
          <IssueLine code={nameIssue} id="new-tpl-name-issue" />
        </Field>
        <Field label={t('specialtyTemplates.identity.nameAr')} htmlFor="new-tpl-name-ar" hint={t('specialtyTemplates.identity.nameArHint')}>
          <Input
            id="new-tpl-name-ar"
            dir="rtl"
            value={nameAr}
            autoComplete="off"
            onChange={(e) => {
              setNameAr(e.target.value);
              if (problem && problem !== 'limit') setProblem(null);
            }}
          />
        </Field>
        <IconPicker value={icon} onChange={setIcon} path="newTemplate.icon" />
        <Field label={t('specialtyTemplates.startFrom')} htmlFor="new-tpl-start" hint={t('specialtyTemplates.startFromHint')}>
          <select id="new-tpl-start" className={cx(inputCls, 'h-11 cursor-pointer')} value={startFrom} onChange={(e) => setStartFrom(e.target.value)}>
            <option value={BLANK_START}>{t('specialtyTemplates.startBlank')}</option>
            {choices.map((sp) => (
              <option key={sp.id} value={sp.id}>
                {ar ? sp.nameAr || sp.name : sp.name}
              </option>
            ))}
          </select>
        </Field>
        {problem === 'limit' && (
          <p role="alert" className="text-[13px] font-medium text-danger">
            {t('specialtyTemplates.limitReached')}
          </p>
        )}
      </form>
    </Dialog>
  );
}
