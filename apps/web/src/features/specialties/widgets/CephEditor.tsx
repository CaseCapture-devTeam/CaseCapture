/**
 * The Cephalometric widget: the usual schema form, with a "Read values from a tracing" action on top. The action reads the printed
 * values of a ceph analysis report on the device (see CephReadDialog) and fills the ticked ones through this editor's normal
 * `onChange`, so one Apply is one undo step and is saved like any other edit.
 */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScanText } from 'lucide-react';
import { useEditor, useSpecialties, getSpecialty } from '@/app/stores';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { CEPH_KEYS, type CephKey } from '@/features/photos/cephParse';
import { Button } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import type { CephReader } from '@/features/photos/ceph/types';
import { CephReadDialog } from './CephReadDialog';
import type { WidgetEditorProps } from './tool';
import { activeKeys, activeSetIds, parseWidgetData } from './schema';
import { effectiveSchema } from './effective';
import { schemaEditor } from './SchemaWidgetEditor';
import { CEPH_SCHEMA, setsToShow } from './tools/cephSchema';

const CephForm = schemaEditor(CEPH_SCHEMA);

export function CephEditor(props: WidgetEditorProps<unknown> & { reader?: Partial<CephReader> }) {
  const { reader, ...editorProps } = props;
  const { t } = useTranslation();
  const ocrOn = useGlobalFeatures().ocr;
  const [open, setOpen] = useState(false);
  // The cephalometric table as this specialty's template shapes it (default analyses, own and hidden fields).
  const custom = useSpecialties((s) => s.custom);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const schema = useMemo(() => effectiveSchema(getSpecialty(props.specialty), CEPH_SCHEMA), [props.specialty, custom]);
  const data = useMemo(() => parseWidgetData(schema, props.value), [schema, props.value]);
  const current = useMemo(() => {
    const out: Partial<Record<CephKey, number>> = {};
    for (const k of CEPH_KEYS) if (typeof data[k] === 'number') out[k] = data[k] as number;
    return out;
  }, [data]);

  const shown = useMemo(() => {
    const on = activeKeys(schema, data);
    return on ? CEPH_KEYS.filter((k) => on.has(k)) : CEPH_KEYS;
  }, [schema, data]);

  const apply = (values: Partial<Record<CephKey, number>>) => {
    const keys = CEPH_KEYS.filter((k) => values[k] !== undefined);
    if (!keys.length) return;
    const next: Record<string, unknown> = { ...data };
    for (const k of keys) next[k] = values[k];
    // a value of an analysis that is switched off would be filled but hidden: switch that analysis on
    const add = setsToShow(keys, activeSetIds(schema, data));
    if (add.length) next._sets = [...activeSetIds(schema, data), ...add];
    props.onChange(next);
    toast(t('cephReader.applied', { count: keys.length }), { tone: 'ok', action: { label: t('common.undo'), run: () => useEditor.getState().undo() } });
  };

  return (
    <div className="flex flex-col gap-5">
      {ocrOn && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-accent/30 bg-accent-soft px-4 py-3">
          <div className="min-w-0 flex-1 basis-56">
            <div className="text-[14px] font-bold text-ink">{t('cephReader.banner')}</div>
            <p className="text-[12.5px] text-ink-2">{t('cephReader.hint')}</p>
          </div>
          <Button variant="secondary" icon={<ScanText className="size-4" />} onClick={() => setOpen(true)} className="min-h-11">
            {t('cephReader.action')}
          </Button>
        </div>
      )}
      <CephForm {...editorProps} />
      <CephReadDialog open={open} onOpenChange={setOpen} current={current} keys={shown} onApply={apply} specialty={props.specialty} reader={reader} />
    </div>
  );
}
