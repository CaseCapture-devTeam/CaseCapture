import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAutoFocus } from '@/lib/hooks';
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { Badge, Button, Card, EmptyState, Field, IconButton, Input, Switch, cx } from '@/ui/primitives';
import { Dialog, confirmDialog, toast } from '@/ui/overlays';
import { formatNumber } from '../format';
import { Callout } from '../ui/States';
import { addSpecialty, buildNewSpecialty, checkSpecialtyId, countChips, enabledCount, isLastEnabled, moveSpecialty, orderedSpecialties, removeSpecialty, slugify, updateSpecialty } from './docOps';
import { useEditor } from './editorStore';
import { NewToolsNotice } from './NewToolsNotice';
import { issuesForSpecialty, specialtyRoute } from './paths';
import { IconTile, LinkButton } from './ui';

/** `/admin/content`: every specialty in the order dentists see them, with on/off, reorder, edit and delete. */
export default function SpecialtiesPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const doc = useEditor((s) => s.doc);
  const issues = useEditor((s) => s.issues);
  const edit = useEditor((s) => s.edit);
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();

  const list = useMemo(() => (doc ? orderedSpecialties(doc) : []), [doc]);
  if (!doc) return null;

  const onlyOne = enabledCount(doc) <= 1;
  const orderProblem = issues.find((i) => i.path === 'specialties.order' && i.code === 'no_enabled_specialty');

  const toggle = (id: string, on: boolean) => {
    if (!on && isLastEnabled(doc, id)) {
      toast(t('console.content.list.keepOne'), { tone: 'error' });
      return;
    }
    edit((d) => updateSpecialty(d, id, (s) => ({ ...s, enabled: on })));
  };

  const remove = async (id: string) => {
    const sp = doc.specialties.items[id];
    if (!sp) return;
    const ok = await confirmDialog({
      title: t('console.content.list.deleteTitle', { name: lang === 'ar' ? sp.name.ar : sp.name.en }),
      body: t('console.content.list.deleteBody'),
      confirmLabel: t('console.content.list.deleteConfirm'),
      danger: true,
    });
    if (ok) edit((d) => removeSpecialty(d, id));
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[70ch] text-[13.5px] text-ink-3">{t('console.content.list.hint')}</p>
        <Button variant="primary" icon={<Plus className="size-4" aria-hidden />} onClick={() => setCreating(true)}>
          {t('console.content.list.new')}
        </Button>
      </div>

      <NewToolsNotice />

      {(orderProblem || onlyOne) && (
        <Callout tone={orderProblem ? 'danger' : 'info'} className="flex items-start gap-2">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{orderProblem ? t('console.content.list.noneEnabled') : t('console.content.list.onlyOne')}</span>
        </Callout>
      )}

      {list.length === 0 ? (
        <Card>
          <EmptyState title={t('console.content.list.empty')} body={t('console.content.list.emptyBody')} action={<Button variant="primary" onClick={() => setCreating(true)}>{t('console.content.list.new')}</Button>} />
        </Card>
      ) : (
        <ol className="flex flex-col gap-2.5">
          {list.map((sp, i) => {
            const name = lang === 'ar' ? sp.name.ar : sp.name.en;
            const other = lang === 'ar' ? sp.name.en : sp.name.ar;
            const problems = issuesForSpecialty(issues, sp.id).length;
            return (
              <li key={sp.id}>
                <Card className={cx('flex flex-wrap items-center gap-x-4 gap-y-3 p-3 sm:p-4', !sp.enabled && 'bg-surface-2/60', problems > 0 && '!border-danger')}>
                  <Link to={specialtyRoute(sp.id)} className={cx('flex min-w-0 flex-1 basis-56 items-center gap-3 rounded-xl', !sp.enabled && 'opacity-70')}>
                    <IconTile icon={sp.icon} id={sp.id} />
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="truncate text-[15.5px] font-bold text-ink">{name}</span>
                        <Badge tone={sp.builtIn ? 'neutral' : 'accent'}>{sp.builtIn ? t('console.content.builtIn') : t('console.content.custom')}</Badge>
                        {problems > 0 && (
                          <Badge tone="danger">
                            <TriangleAlert className="size-3" aria-hidden />
                            {t('console.content.problemsCount', { count: problems })}
                          </Badge>
                        )}
                      </span>
                      <span dir={lang === 'ar' ? 'ltr' : 'rtl'} className="block truncate text-start text-[13px] text-ink-3">
                        {other}
                      </span>
                      <span className="mt-0.5 block text-[12.5px] text-ink-3 tnum">
                        {t('console.content.list.counts', { chips: formatNumber(countChips(sp), lang), shots: formatNumber(sp.shots.length, lang), types: formatNumber(sp.caseTypes.length, lang) })}
                      </span>
                    </span>
                  </Link>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex">
                      <IconButton label={t('console.content.list.moveUp', { name })} disabled={i === 0} onClick={() => edit((d) => moveSpecialty(d, sp.id, -1))} className="!size-11">
                        <ArrowUp className="size-4" />
                      </IconButton>
                      <IconButton label={t('console.content.list.moveDown', { name })} disabled={i === list.length - 1} onClick={() => edit((d) => moveSpecialty(d, sp.id, 1))} className="!size-11">
                        <ArrowDown className="size-4" />
                      </IconButton>
                    </span>
                    <Switch checked={sp.enabled} onChange={(v) => toggle(sp.id, v)} label={<span className="text-[13.5px]">{sp.enabled ? t('console.content.enabled') : t('console.content.disabled')}</span>} />
                    <LinkButton to={specialtyRoute(sp.id)} aria-label={t('console.content.list.edit', { name })}>
                      <Pencil className="size-4" aria-hidden />
                      {t('common.edit')}
                    </LinkButton>
                    {!sp.builtIn && (
                      <IconButton label={t('console.content.list.delete', { name })} disabled={isLastEnabled(doc, sp.id)} className="hover:!text-danger" onClick={() => void remove(sp.id)}>
                        <Trash2 className="size-4" />
                      </IconButton>
                    )}
                  </div>
                </Card>
              </li>
            );
          })}
        </ol>
      )}

      <NewSpecialtyDialog
        open={creating}
        onOpenChange={setCreating}
        existing={(id) => checkSpecialtyId(doc, id)}
        onCreate={(id, en, ar) => {
          edit((d) => addSpecialty(d, buildNewSpecialty(id, en, ar)));
          setCreating(false);
          toast(t('console.content.list.created'), { tone: 'ok' });
          navigate(specialtyRoute(id));
        }}
      />
    </div>
  );
}

function NewSpecialtyDialog({ open, onOpenChange, existing, onCreate }: { open: boolean; onOpenChange: (o: boolean) => void; existing: (id: string) => 'invalid' | 'taken' | null; onCreate: (id: string, en: string, ar: string) => void }) {
  const { t } = useTranslation();
  const autoFocus = useAutoFocus();
  const [en, setEn] = useState('');
  const [ar, setAr] = useState('');
  const [id, setId] = useState('');
  const [idEdited, setIdEdited] = useState(false);
  const [touched, setTouched] = useState(false);

  // Start clean each time the dialog opens.
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setEn('');
      setAr('');
      setId('');
      setIdEdited(false);
      setTouched(false);
    }
  }

  const problem = existing(id);
  const errors = { en: !en.trim(), ar: !ar.trim(), id: problem };
  const valid = !errors.en && !errors.ar && !errors.id;
  const submit = () => {
    setTouched(true);
    if (valid) onCreate(id, en.trim(), ar.trim());
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('console.content.new.title')}
      description={t('console.content.new.hint')}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" onClick={submit}>
            {t('console.content.new.create')}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4 pt-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label={t('console.content.new.nameEn')} htmlFor="new-sp-en">
          <Input
            id="new-sp-en"
            dir="ltr"
            value={en}
            autoFocus={autoFocus}
            onChange={(e) => {
              setEn(e.target.value);
              if (!idEdited) setId(slugify(e.target.value));
            }}
            aria-invalid={(touched && errors.en) || undefined}
            className={cx('rtl:text-right', touched && errors.en && '!border-danger')}
          />
          {touched && errors.en && <p role="alert" className="text-[12.5px] font-medium text-danger">{t('console.content.new.nameRequired')}</p>}
        </Field>
        <Field label={t('console.content.new.nameAr')} htmlFor="new-sp-ar">
          <Input id="new-sp-ar" dir="rtl" value={ar} onChange={(e) => setAr(e.target.value)} aria-invalid={(touched && errors.ar) || undefined} className={cx(touched && errors.ar && '!border-danger')} />
          {touched && errors.ar && <p role="alert" className="text-[12.5px] font-medium text-danger">{t('console.content.new.nameRequired')}</p>}
        </Field>
        <Field label={t('console.content.new.id')} htmlFor="new-sp-id" hint={t('console.content.new.idHint')}>
          <Input
            id="new-sp-id"
            dir="ltr"
            value={id}
            maxLength={41}
            onChange={(e) => {
              setId(e.target.value.toLowerCase());
              setIdEdited(true);
            }}
            aria-invalid={((touched || idEdited) && !!problem) || undefined}
            className={cx('font-mono rtl:text-right', (touched || idEdited) && problem && '!border-danger')}
            autoComplete="off"
            spellCheck={false}
          />
          {(touched || idEdited) && problem && (
            <p role="alert" className="text-[12.5px] font-medium text-danger">
              {t(`console.content.new.idProblem.${problem}`)}
            </p>
          )}
        </Field>
        <p className="rounded-xl bg-surface-2 px-3 py-2.5 text-[13px] text-ink-3">{t('console.content.new.startsOff')}</p>
        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden>
          {t('console.content.new.create')}
        </button>
      </form>
    </Dialog>
  );
}
