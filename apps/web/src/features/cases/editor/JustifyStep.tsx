import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, MessageSquareQuote, Sparkles, Wand2 } from 'lucide-react';
import { useEditor, getSpecialty } from '@/app/stores';
import { useLearning, useSuggestions, whyField, topWhy } from '@/features/learning/engine';
import { justifyKey } from '@/domain/types';
import { eqi } from '@/lib/text';
import { Button, Card, EmptyState, Input, SectionTitle, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { highlight } from '@/ui/ChipInput';

export function JustifyStep() {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const items = c.plan.flatMap((row) =>
    row.label.trim() ? row.values.filter((v) => v.trim()).map((value) => ({ rowId: row.id, label: row.label, value })) : [],
  );

  const autofill = () => {
    const learning = useLearning.getState();
    let count = 0;
    useEditor.getState().update((d) => {
      for (const row of d.plan) {
        if (!row.label.trim()) continue;
        for (const value of row.values) {
          if (!value.trim()) continue;
          const key = justifyKey(row.label, value);
          if ((d.justify[key] || '').trim()) continue;
          const match = sp.plan.find((r) => eqi(r.label, row.label));
          const guess = topWhy(learning, c.specialty, row.label, value) ?? match?.why?.[0] ?? '';
          if (guess) {
            d.justify[key] = guess;
            count++;
          }
        }
      }
    });
    if (count) toast(t('justify.filled', { count }));
  };

  if (!items.length) {
    return (
      <div className="flex flex-col gap-6">
        <SectionTitle title={t('steps.justify')} subtitle={t('justify.subtitle')} />
        <EmptyState icon={<MessageSquareQuote className="size-6" />} title={t('justify.empty')} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <SectionTitle
        title={t('steps.justify')}
        subtitle={t('justify.subtitle')}
        aside={
          <Button variant="secondary" size="sm" icon={<Wand2 className="size-4" />} onClick={autofill}>
            {t('justify.autofill')}
          </Button>
        }
      />
      <div className="flex flex-col gap-3">
        {items.map((it) => (
          <JustifyItem key={`${it.rowId}:${it.value}`} sp={c.specialty} label={it.label} value={it.value} />
        ))}
      </div>
    </div>
  );
}

function JustifyItem({ sp, label, value }: { sp: string; label: string; value: string }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const spData = getSpecialty(sp);
  const match = spData.plan.find((r) => eqi(r.label, label));
  const key = justifyKey(label, value);
  const text = c.justify[key] ?? '';
  const recordUse = useLearning((s) => s.use);
  const field = whyField(sp, label, value);
  // Same learning as every other step: this option's own reasons first, then reasons the dentist used for ANY other
  // treatment in this specialty (and the curated reasons of the whole plan), so good wording is reused everywhere.
  const ranked = useSuggestions(field, match?.why ?? [], {
    limit: 40,
    pool: `${sp}|why.`,
    poolPresets: spData.plan.flatMap((r) => r.why ?? []),
  });
  const suggestions = ranked.slice(0, 8);
  // While typing: reasons that contain what has been typed (like the chip fields), best first.
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const q = text.trim().toLowerCase();
  const matches = useMemo(
    () => (q ? ranked.filter((s) => s.value.toLowerCase().includes(q) && s.value.trim().toLowerCase() !== q).slice(0, 8) : []),
    [ranked, q],
  );
  const showList = open && matches.length > 0;

  const commit = (v: string) => {
    useEditor.getState().update((d) => {
      d.justify[key] = v;
    }, `justify.${key}`);
  };

  const pick = (v: string) => {
    commit(v);
    recordUse(field, v, match?.why ?? []);
    setOpen(false);
  };

  return (
    <Card className="p-4 sm:p-5">
      <div className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold">
        <span className="truncate text-ink-2">{label}</span>
        <ChevronRight className="size-3.5 shrink-0 text-ink-3 rtl:rotate-180" />
        <span className="truncate text-ink">{value}</span>
      </div>
      <div className="relative">
        <Input
          value={text}
          placeholder={t('justify.placeholder')}
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          autoComplete="off"
          onChange={(e) => {
            commit(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (!showList) return;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => (a + 1) % matches.length);
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => (a - 1 + matches.length) % matches.length);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              pick(matches[active]!.value);
            } else if (e.key === 'Escape') {
              setOpen(false);
            }
          }}
          onBlur={() => {
            if (text.trim()) recordUse(field, text.trim(), match?.why ?? []);
            setTimeout(() => setOpen(false), 120);
          }}
        />
        {showList && (
          <ul
            id={listId}
            role="listbox"
            className="absolute inset-x-0 top-full z-[var(--z-popover)] mt-1.5 overflow-hidden rounded-xl border border-line bg-surface p-1 shadow-lg"
          >
            {matches.map((m, i) => (
              <li
                key={m.value}
                role="option"
                aria-selected={i === active}
                // mousedown keeps the field focused, so choosing never blurs it or moves the screen
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(m.value);
                }}
                onMouseEnter={() => setActive(i)}
                className={cx('flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-[14px]', i === active ? 'bg-surface-2 text-ink' : 'text-ink-2')}
              >
                <span className="flex-1">{highlight(m.value, q)}</span>
                {m.learned && <Sparkles className="size-3.5 text-accent" aria-hidden />}
              </li>
            ))}
          </ul>
        )}
      </div>
      {suggestions.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {suggestions.map((s) => (
            <button
              key={s.value}
              type="button"
              aria-pressed={text.trim().toLowerCase() === s.value.trim().toLowerCase()}
              onClick={() => pick(s.value)}
              className={cx(
                'inline-flex min-h-7 items-center gap-1 rounded-full border px-2.5 text-[12.5px] font-medium transition-colors duration-150',
                s.learned
                  ? 'border-accent/35 bg-accent-soft text-accent-text'
                  : 'border-line bg-surface text-ink-2 hover:border-accent hover:text-accent-text',
              )}
            >
              {s.learned && <Sparkles className="size-3 opacity-70" />}
              {s.value}
            </button>
          ))}
        </div>
      )}
    </Card>
  );
}
