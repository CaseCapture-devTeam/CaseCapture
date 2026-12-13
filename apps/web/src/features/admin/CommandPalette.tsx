import { useEffect, useId, useMemo, useRef, useState } from 'react';
import * as RDialog from '@radix-ui/react-dialog';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CornerDownLeft, Loader2, Search, User } from 'lucide-react';
import type { AdminUserRowDto } from '@casecapture/shared';
import { cx, Kbd } from '@/ui/primitives';
import { adminApi } from './api';
import { can, useAdmin, visibleNav } from './access';
import { errorText } from './errors';
import { useDebounced } from './ui/hooks';

type Entry = { id: string; kind: 'page' | 'user'; label: string; sub?: string; to: string };

/** Ctrl+K quick finder: type a name, email or phone to jump straight to a dentist; with nothing typed it lists the pages. */
export function CommandPalette({ open, onOpenChange, permissions }: { open: boolean; onOpenChange: (o: boolean) => void; permissions: readonly string[] }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const listId = useId();
  const [query, setQuery] = useState('');
  const debounced = useDebounced(query.trim(), 250);
  const [users, setUsers] = useState<AdminUserRowDto[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const seq = useRef(0);
  const role = useAdmin((s) => s.me?.role);
  const canSearch = can(permissions, 'users.view');

  useEffect(() => {
    if (open) {
      setQuery('');
      setUsers([]);
      setError(null);
      setIndex(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !canSearch || debounced.length < 2) {
      setUsers([]);
      setBusy(false);
      return;
    }
    const mine = ++seq.current;
    setBusy(true);
    setError(null);
    adminApi.users
      .list({ q: debounced, limit: 8 })
      .then((res) => mine === seq.current && setUsers(res.items))
      .catch((e) => mine === seq.current && setError(errorText(t, e)))
      .finally(() => mine === seq.current && setBusy(false));
  }, [debounced, open, canSearch, t]);

  const entries: Entry[] = useMemo(() => {
    const pages: Entry[] = visibleNav(permissions, role)
      .flatMap((g) => g.items)
      .filter((i) => !i.soon)
      .map((i) => ({ id: `p-${i.id}`, kind: 'page' as const, label: t(`console.nav.${i.labelKey}`), to: i.to }));
    if (debounced.length >= 2) {
      const userEntries = users.map((u) => ({ id: `u-${u.id}`, kind: 'user' as const, label: u.name, sub: `${u.email} · ${u.phone}`, to: `/admin/users/${u.id}` }));
      const q = debounced.toLowerCase();
      return [...userEntries, ...pages.filter((p) => p.label.toLowerCase().includes(q))];
    }
    return pages;
  }, [users, debounced, permissions, role, t]);

  useEffect(() => setIndex(0), [entries.length]);

  const go = (e: Entry) => {
    onOpenChange(false);
    nav(e.to);
  };

  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className="fixed inset-0 z-[var(--z-modal)] bg-[rgb(8_12_18/0.55)] backdrop-blur-[2px]" />
        <RDialog.Content
          aria-label={t('console.search.title')}
          className="fixed inset-x-3 top-[10dvh] z-[var(--z-modal)] mx-auto flex max-h-[70dvh] max-w-xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-lg outline-none"
        >
          <RDialog.Title className="sr-only">{t('console.search.title')}</RDialog.Title>
          <RDialog.Description className="sr-only">{t('console.search.hint')}</RDialog.Description>
          <div className="flex items-center gap-3 border-b border-line px-4">
            <Search className="size-5 shrink-0 text-ink-3" aria-hidden />
            <input
              autoFocus
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-activedescendant={entries[index] ? `${listId}-${entries[index].id}` : undefined}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setIndex((i) => Math.min(entries.length - 1, i + 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setIndex((i) => Math.max(0, i - 1));
                } else if (e.key === 'Enter' && entries[index]) {
                  e.preventDefault();
                  go(entries[index]);
                }
              }}
              placeholder={canSearch ? t('console.search.placeholder') : t('console.search.pagesOnly')}
              className="h-14 min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-3"
            />
            {busy && <Loader2 className="size-4 animate-spin text-ink-3 motion-reduce:animate-none" aria-label={t('common.loading')} />}
            <Kbd>Esc</Kbd>
          </div>
          <ul id={listId} role="listbox" aria-label={t('console.search.results')} className="scroll-thin min-h-0 flex-1 overflow-y-auto p-2">
            {entries.map((e, i) => (
              <li key={e.id} id={`${listId}-${e.id}`} role="option" aria-selected={i === index}>
                <button
                  type="button"
                  tabIndex={-1}
                  onMouseEnter={() => setIndex(i)}
                  onClick={() => go(e)}
                  className={cx('flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2 text-start', i === index ? 'bg-accent-soft' : 'hover:bg-surface-2')}
                >
                  <span className={cx('grid size-8 shrink-0 place-items-center rounded-lg', e.kind === 'user' ? 'bg-accent-soft text-accent-text' : 'bg-surface-2 text-ink-3')}>
                    {e.kind === 'user' ? <User className="size-4" aria-hidden /> : <Search className="size-4" aria-hidden />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold text-ink">{e.label}</span>
                    {e.sub && (
                      <span dir="ltr" className="block truncate text-start text-[12.5px] text-ink-3 rtl:text-right">
                        {e.sub}
                      </span>
                    )}
                  </span>
                  {i === index && <CornerDownLeft className="size-4 shrink-0 text-ink-3 rtl:scale-x-[-1]" aria-hidden />}
                </button>
              </li>
            ))}
            {entries.length === 0 && !busy && <li className="px-3 py-8 text-center text-[14px] text-ink-3">{error ?? t('console.search.none')}</li>}
            {error && entries.length > 0 && <li className="px-3 py-2 text-[13px] font-medium text-danger">{error}</li>}
          </ul>
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}
