import { useCallback, useEffect, useRef, useState, type DependencyList } from 'react';
import { mergePage } from '../tableLogic';

/** A value that only changes after it has stopped changing for `ms` (for search boxes). */
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(id);
  }, [value, ms]);
  return v;
}

export interface Loader<T> {
  data: T | null;
  error: unknown;
  loading: boolean;
  reload: () => Promise<void>;
  setData: (updater: T | null | ((cur: T | null) => T | null)) => void;
}

/** Load one thing (re-loads when `deps` change). Late answers from an older request are ignored. */
export function useLoader<T>(fetcher: () => Promise<T>, deps: DependencyList): Loader<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const fetchRef = useRef(fetcher);
  fetchRef.current = fetcher;

  const reload = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const result = await fetchRef.current();
      if (mine === seq.current) setData(result);
    } catch (e) {
      if (mine === seq.current) setError(e);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, error, loading, reload, setData };
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  total?: number;
}

export interface PagedList<T> {
  items: T[];
  total: number | null;
  hasMore: boolean;
  loading: boolean;
  loadingMore: boolean;
  error: unknown;
  loadMore: () => Promise<void>;
  reload: () => Promise<void>;
  setItems: (updater: (cur: T[]) => T[]) => void;
}

/** A list that loads page by page ("Load more"), and starts again from the top when `deps` change. */
export function usePagedList<T>(fetchPage: (cursor: string | null) => Promise<Page<T>>, key: (row: T) => string, deps: DependencyList): PagedList<T> {
  const [items, setItemsState] = useState<T[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const seq = useRef(0);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;
  const keyRef = useRef(key);
  keyRef.current = key;

  const reload = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const page = await fetchRef.current(null);
      if (mine !== seq.current) return;
      setItemsState(page.items);
      setCursor(page.nextCursor);
      setTotal(page.total ?? null);
    } catch (e) {
      if (mine === seq.current) setError(e);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    setItemsState([]);
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  const loadMore = useCallback(async () => {
    if (!cursor || loadingMore) return;
    const mine = seq.current;
    setLoadingMore(true);
    try {
      const page = await fetchRef.current(cursor);
      if (mine !== seq.current) return;
      setItemsState((cur) => mergePage(cur, page.items, keyRef.current));
      setCursor(page.nextCursor);
    } catch (e) {
      if (mine === seq.current) setError(e);
    } finally {
      setLoadingMore(false);
    }
  }, [cursor, loadingMore]);

  const setItems = useCallback((updater: (cur: T[]) => T[]) => setItemsState(updater), []);

  return { items, total, hasMore: cursor !== null, loading, loadingMore, error, loadMore, reload, setItems };
}
