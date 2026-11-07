import type { ComponentType } from 'react';
import type { CaseRecord } from '@/domain/types';
import type { DeckContext } from '@/features/export/context';
import type { InputType, ReadContext } from './context';
import type { NormRow } from './normsKit';
import type { PrintedChart } from './teeth/printSvg';
import { type L10n, type StaleProposal, type Lang, type Suggested, type WidgetCell, type WidgetSchema } from './schema';

export interface WidgetEditorProps<T = unknown> {
  value: T | undefined;
  onChange: (v: T) => void;
  specialty: string;
}

export interface WidgetTable {
  readings?: true;
  head: string[];
  rows: WidgetCell[][];
  colW?: number[];
}

export interface WidgetPage {
  suffix?: string;
  table: WidgetTable;
  images?: string[];
  note?: string;
  needsImage?: boolean;
}

export type WidgetExportContext = Pick<DeckContext, 'c'> & { rc?: ReadContext };

export interface WidgetDef {
  id: string;
  name: L10n;
  slideTitle: L10n;
  isFilled: (data: unknown) => boolean;
  toTable?: (data: unknown, ctx: WidgetExportContext) => WidgetTable;
  pages?: (data: unknown, ctx: WidgetExportContext) => WidgetPage[];
  image?: (data: unknown, lang: Lang, c: Pick<CaseRecord, 'widgets' | 'specialty'>) => PrintedChart | null;
  images?: (data: unknown, lang: Lang, c: Pick<CaseRecord, 'widgets' | 'specialty'>) => Record<string, PrintedChart>;
}

export const langOf = (ctx: Pick<DeckContext, 'c'>): Lang => (ctx.c.output?.lang === 'ar' ? 'ar' : 'en');

export interface ProvidedValue {
  type: InputType;
  label: L10n;
  read: (data: unknown) => unknown;
}

export interface ToolNorms {
  title: string;
  order?: number;
  rows: readonly NormRow[];
  confirm?: readonly { item: string; question: string }[];
  notes?: Readonly<Record<string, string>>;
  intro?: string;
}

export interface ClinicalTool {
  id: string;
  def: WidgetDef;
  schema?: WidgetSchema;
  placement?: 'plan';
  editor: () => Promise<{ default: ComponentType<WidgetEditorProps<unknown>> }>;
  provides?: Readonly<Record<string, ProvidedValue>>;
  norms?: ToolNorms;
  stale?: (data: unknown, ctx: WidgetExportContext) => StaleProposal[];
  suggest?: (data: unknown, ctx: { c: Pick<CaseRecord, 'widgets'>; rc: ReadContext; specialty: string }) => Suggested[];
  rebuild?: (schema: WidgetSchema) => ClinicalTool;
}
