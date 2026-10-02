/**
 * Data fetching hooks.
 *
 * Deliberately small rather than a query library. The app has one API, one
 * error shape and one envelope, and three hooks cover every screen built so
 * far. Adding a cache layer before anything needs one would be guessing at the
 * problem.
 *
 * What they do guarantee is the part screens get wrong by hand: loading, error
 * and empty are always distinguishable, and a response from a superseded
 * request never overwrites a newer one.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { normalizeError } from '../api/client.js';

/**
 * Fetch a paginated list.
 *
 * @param {(query) => Promise<{data, meta}>} fetcher
 * @param {object} [initialQuery]
 */
export function useList(fetcher, initialQuery = {}) {
  const [query, setQuery] = useState({ page: 1, limit: 25, ...initialQuery });
  const [state, setState] = useState({ items: [], meta: null, loading: true, error: null });

  /**
   * Guards against out-of-order responses. Typing in a search box fires several
   * requests; without this, a slow early one can land after a fast later one and
   * show results for a term the user has already changed.
   */
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = (requestId.current += 1);
    setState((s) => ({ ...s, loading: true, error: null }));

    try {
      const { data, meta } = await fetcher(query);
      if (id !== requestId.current) return;
      setState({ items: data ?? [], meta, loading: false, error: null });
    } catch (err) {
      if (id !== requestId.current) return;
      setState({ items: [], meta: null, loading: false, error: normalizeError(err) });
    }
  }, [fetcher, query]);

  useEffect(() => {
    load();
  }, [load]);

  return {
    ...state,
    query,
    /** Changing any filter returns to page 1; staying on page 7 of a new filter is never right. */
    setFilter: (patch) => setQuery((q) => ({ ...q, ...patch, page: 1 })),
    setPage: (page) => setQuery((q) => ({ ...q, page })),
    reload: load,
    isEmpty: !state.loading && !state.error && state.items.length === 0,
  };
}

/**
 * Fetch a single record.
 * @param {(id) => Promise<object>} fetcher
 * @param {string|null} id  null skips the fetch entirely
 */
export function useRecord(fetcher, id) {
  const [state, setState] = useState({ data: null, loading: Boolean(id), error: null });
  const requestId = useRef(0);

  const load = useCallback(async () => {
    if (!id) {
      setState({ data: null, loading: false, error: null });
      return;
    }

    const reqId = (requestId.current += 1);
    setState((s) => ({ ...s, loading: true, error: null }));

    try {
      const data = await fetcher(id);
      if (reqId !== requestId.current) return;
      setState({ data, loading: false, error: null });
    } catch (err) {
      if (reqId !== requestId.current) return;
      setState({ data: null, loading: false, error: normalizeError(err) });
    }
  }, [fetcher, id]);

  useEffect(() => {
    load();
  }, [load]);

  return { ...state, reload: load };
}

/**
 * Run a mutation, tracking its in-flight and error state.
 *
 * Returns `{ ok, data, error }` rather than throwing, so a form can apply field
 * errors without a try/catch around every submit.
 */
export function useMutation(mutator) {
  const [state, setState] = useState({ loading: false, error: null });
  const mounted = useRef(true);

  /**
   * The flag is set on *every* mount, not just initialised once.
   *
   * StrictMode mounts, cleans up, and mounts again in development. With only a
   * cleanup, that second mount leaves `mounted.current` false forever, every
   * `setState` below is skipped, and a button that starts a mutation spins
   * permanently — including after the server has already answered.
   */
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(
    async (...args) => {
      setState({ loading: true, error: null });
      try {
        const data = await mutator(...args);
        if (mounted.current) setState({ loading: false, error: null });
        return { ok: true, data };
      } catch (err) {
        const error = normalizeError(err);
        if (mounted.current) setState({ loading: false, error });
        return { ok: false, error };
      }
    },
    [mutator],
  );

  return { ...state, run, reset: () => setState({ loading: false, error: null }) };
}

/** Delay a fast-changing value — a search box firing a request per keystroke. */
export function useDebounced(value, delayMs = 300) {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}

export default useList;
