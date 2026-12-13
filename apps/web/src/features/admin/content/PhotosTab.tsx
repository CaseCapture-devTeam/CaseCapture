import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { CONTENT_LIMITS, CONTENT_PHOTO_KINDS, CONTENT_SHOT_ICONS, type ContentPhotoKind, type ContentShotIcon } from '@casecapture/shared';
import { Button, Card, EmptyState, Field, IconButton, Input, cx } from '@/ui/primitives';
import { confirmDialog } from '@/ui/overlays';
import { Section } from '../ui/Section';
import { moveItem, removeAt } from './chips';
import { canAddCategory, canAddShot, checkCategoryId, nextCategoryId, removeCategory, renameCategoryId, shotsUsing, type CategoryIdProblem } from './photoOps';
import { ContentSelect, IssueLine, TextField } from './ui';
import type { TabProps } from './SpecialtyTabs';

/**
 * A category id is what shots point at, so it is only applied when the person leaves the box (typing "extra" must not
 * pass through "e", "ex", "ext" and re-point the shots each time).
 */
function CategoryIdField({ id, value, problem, path, code, onCommit }: { id: string; value: string; problem: (v: string) => CategoryIdProblem; path: string; code?: string; onCommit: (v: string) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const p = text === value ? null : problem(text);
  const shownCode = p ?? code;
  const commit = () => {
    if (text === value) return;
    if (problem(text) === null) onCommit(text);
    else setText(value);
  };
  return (
    <Field label={t('console.content.photos.catId')} htmlFor={id} hint={t('console.content.photos.catIdHint')}>
      <Input
        id={id}
        data-path={path}
        dir="ltr"
        value={text}
        maxLength={31}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          }
        }}
        aria-invalid={!!shownCode || undefined}
        className={cx('font-mono rtl:text-right', shownCode && '!border-danger')}
        autoComplete="off"
        spellCheck={false}
      />
      {p ? (
        <p role="alert" className="text-[12.5px] font-medium text-danger">
          {t(`console.content.photos.idProblem.${p}`)}
        </p>
      ) : (
        <IssueLine code={code} />
      )}
    </Field>
  );
}

export function PhotosTab({ sp, base, issues, update, showCategoryIds = true }: TabProps) {
  const { t } = useTranslation();

  const removeCat = async (i: number) => {
    const cat = sp.photoCats[i]!;
    const used = shotsUsing(sp.shots, cat.id);
    if (used > 0) {
      const ok = await confirmDialog({
        title: t('console.content.photos.removeCatTitle', { name: cat.label || cat.id }),
        body: t('console.content.photos.removeCatBody', { count: used }),
        confirmLabel: t('console.content.photos.removeCatConfirm'),
        danger: true,
      });
      if (!ok) return;
    }
    update((s) => removeCategory(s, i));
  };

  return (
    <div className="flex flex-col gap-5">
      <Section
        title={t('console.content.photos.categories')}
        description={t('console.content.photos.categoriesHint')}
        actions={
          <Button variant="secondary" icon={<Plus className="size-4" aria-hidden />} disabled={!canAddCategory(sp)} onClick={() => update((s) => ({ ...s, photoCats: [...s.photoCats, { id: nextCategoryId(s.photoCats), label: t('console.content.photos.newCategory'), kind: 'intra' }] }))}>
            {t('console.content.photos.addCategory')}
          </Button>
        }
      >
        <div data-path={`${base}.photoCats`} className="flex flex-col gap-4">
          <p className={cx('text-[12.5px] tnum', sp.photoCats.length < CONTENT_LIMITS.photoCats.min || sp.photoCats.length > CONTENT_LIMITS.photoCats.max ? 'font-bold text-danger' : 'text-ink-3')}>
            {t('console.content.rows.counter', { count: sp.photoCats.length, max: CONTENT_LIMITS.photoCats.max })} · {t('console.content.rows.atLeast', { count: CONTENT_LIMITS.photoCats.min })}
          </p>
          <IssueLine code={issues[`${base}.photoCats`]} />
          <p className="rounded-xl bg-surface-2 px-3 py-2.5 text-[13px] text-ink-3">{t('console.content.photos.fixedNote')}</p>
          <ol className="flex flex-col gap-3">
            {sp.photoCats.map((c, i) => {
              const path = `${base}.photoCats.${i}`;
              const rowCode = issues[path];
              return (
                <li key={i} data-path={path}>
                  <Card className={cx('p-4', rowCode && '!border-danger')}>
                    <div className={cx('grid gap-4 sm:items-start', showCategoryIds ? 'sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,11rem)_auto]' : 'sm:grid-cols-[minmax(0,1fr)_minmax(0,11rem)_auto]')}>
                      <TextField id={`${base}-cat-${i}-label`} label={t('console.content.photos.catLabel')} value={c.label} onChange={(v) => update((s) => ({ ...s, photoCats: s.photoCats.map((x, j) => (j === i ? { ...x, label: v } : x)) }))} path={`${path}.label`} issues={issues} maxLen={CONTENT_LIMITS.text} />
                      {showCategoryIds && <CategoryIdField id={`${base}-cat-${i}-id`} value={c.id} problem={(v) => checkCategoryId(sp.photoCats, i, v)} path={`${path}.id`} code={issues[`${path}.id`]} onCommit={(v) => update((s) => renameCategoryId(s, i, v))} />}
                      <Field label={t('console.content.photos.catKind')} htmlFor={`${base}-cat-${i}-kind`}>
                        <ContentSelect id={`${base}-cat-${i}-kind`} data-path={`${path}.kind`} value={c.kind} onChange={(e) => update((s) => ({ ...s, photoCats: s.photoCats.map((x, j) => (j === i ? { ...x, kind: e.target.value as ContentPhotoKind } : x)) }))}>
                          {CONTENT_PHOTO_KINDS.map((k) => (
                            <option key={k} value={k}>
                              {t(`console.content.photoKinds.${k}`)}
                            </option>
                          ))}
                        </ContentSelect>
                        <IssueLine code={issues[`${path}.kind`]} />
                      </Field>
                      <div className="flex items-center gap-1 sm:mt-6">
                        <IconButton label={t('console.content.rows.moveUp', { name: c.label || c.id })} disabled={i === 0} onClick={() => update((s) => ({ ...s, photoCats: moveItem(s.photoCats, i, -1) }))}>
                          <ArrowUp className="size-4" />
                        </IconButton>
                        <IconButton label={t('console.content.rows.moveDown', { name: c.label || c.id })} disabled={i === sp.photoCats.length - 1} onClick={() => update((s) => ({ ...s, photoCats: moveItem(s.photoCats, i, 1) }))}>
                          <ArrowDown className="size-4" />
                        </IconButton>
                        <IconButton label={t('console.content.rows.remove', { name: c.label || c.id })} className="hover:!text-danger" onClick={() => void removeCat(i)}>
                          <Trash2 className="size-4" />
                        </IconButton>
                      </div>
                    </div>
                    <IssueLine code={rowCode} />
                  </Card>
                </li>
              );
            })}
          </ol>
        </div>
      </Section>

      <Section
        title={t('console.content.photos.shots')}
        description={t('console.content.photos.shotsHint')}
        actions={
          <Button variant="secondary" icon={<Plus className="size-4" aria-hidden />} disabled={!canAddShot(sp) || sp.photoCats.length === 0} onClick={() => update((s) => ({ ...s, shots: [...s.shots, { label: t('console.content.photos.newShot'), cat: s.photoCats[0]?.id ?? '', icon: 'tooth' }] }))}>
            {t('console.content.photos.addShot')}
          </Button>
        }
      >
        <div data-path={`${base}.shots`} className="flex flex-col gap-4">
          <p className={cx('text-[12.5px] tnum', sp.shots.length > CONTENT_LIMITS.shots.max ? 'font-bold text-danger' : 'text-ink-3')}>{t('console.content.rows.counter', { count: sp.shots.length, max: CONTENT_LIMITS.shots.max })}</p>
          <IssueLine code={issues[`${base}.shots`]} />
          {sp.shots.length === 0 ? (
            <Card>
              <EmptyState title={t('console.content.photos.noShots')} body={t('console.content.photos.noShotsBody')} className="!py-8" />
            </Card>
          ) : (
            <ol className="flex flex-col gap-3">
              {sp.shots.map((s, i) => {
                const path = `${base}.shots.${i}`;
                const rowCode = issues[path];
                const catKnown = sp.photoCats.some((c) => c.id === s.cat);
                return (
                  <li key={i} data-path={path}>
                    <Card className={cx('p-4', rowCode && '!border-danger')}>
                      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-start">
                        <TextField id={`${base}-shot-${i}-label`} label={t('console.content.photos.shotLabel')} value={s.label} onChange={(v) => update((sp2) => ({ ...sp2, shots: sp2.shots.map((x, j) => (j === i ? { ...x, label: v } : x)) }))} path={`${path}.label`} issues={issues} maxLen={CONTENT_LIMITS.text} />
                        <Field label={t('console.content.photos.shotCat')} htmlFor={`${base}-shot-${i}-cat`}>
                          <ContentSelect id={`${base}-shot-${i}-cat`} data-path={`${path}.cat`} value={s.cat} aria-invalid={!catKnown || undefined} className={cx(!catKnown && '!border-danger')} onChange={(e) => update((sp2) => ({ ...sp2, shots: sp2.shots.map((x, j) => (j === i ? { ...x, cat: e.target.value } : x)) }))}>
                            {!catKnown && <option value={s.cat}>{s.cat || t('console.content.photos.pickCategory')}</option>}
                            {sp.photoCats.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.label || c.id}
                              </option>
                            ))}
                          </ContentSelect>
                          <IssueLine code={issues[`${path}.cat`]} />
                        </Field>
                        <Field label={t('console.content.photos.shotIcon')} htmlFor={`${base}-shot-${i}-icon`}>
                          <ContentSelect id={`${base}-shot-${i}-icon`} data-path={`${path}.icon`} value={s.icon} onChange={(e) => update((sp2) => ({ ...sp2, shots: sp2.shots.map((x, j) => (j === i ? { ...x, icon: e.target.value as ContentShotIcon } : x)) }))}>
                            {CONTENT_SHOT_ICONS.map((k) => (
                              <option key={k} value={k}>
                                {t(`console.content.shotIcons.${k}`)}
                              </option>
                            ))}
                          </ContentSelect>
                          <IssueLine code={issues[`${path}.icon`]} />
                        </Field>
                        <div className="flex items-center gap-1 sm:mt-6">
                          <IconButton label={t('console.content.rows.moveUp', { name: s.label })} disabled={i === 0} onClick={() => update((sp2) => ({ ...sp2, shots: moveItem(sp2.shots, i, -1) }))}>
                            <ArrowUp className="size-4" />
                          </IconButton>
                          <IconButton label={t('console.content.rows.moveDown', { name: s.label })} disabled={i === sp.shots.length - 1} onClick={() => update((sp2) => ({ ...sp2, shots: moveItem(sp2.shots, i, 1) }))}>
                            <ArrowDown className="size-4" />
                          </IconButton>
                          <IconButton label={t('console.content.rows.remove', { name: s.label })} className="hover:!text-danger" onClick={() => update((sp2) => ({ ...sp2, shots: removeAt(sp2.shots, i) }))}>
                            <Trash2 className="size-4" />
                          </IconButton>
                        </div>
                      </div>
                      <IssueLine code={rowCode} />
                    </Card>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </Section>
    </div>
  );
}
