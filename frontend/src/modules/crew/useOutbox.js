/**
 * Outbox hook.
 *
 * Owns when the queue gets flushed. Three triggers, because any one alone
 * leaves a gap:
 *
 *   - on reconnect, since that is the moment sending can work again;
 *   - on a timer, because `navigator.onLine` reports whether a network
 *     interface exists, not whether anything is reachable — a phone showing one
 *     bar is "online" and cannot reach us;
 *   - immediately after queueing, so a caretaker with signal sees the event
 *     land rather than waiting for a tick.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.js';
import * as outbox from './outbox.js';

/** Long enough not to hammer a weak connection, short enough to feel prompt. */
const FLUSH_INTERVAL_MS = 15_000;

const sendBatch = (events) =>
  api.post('/trips/attendance/sync', { events }).then((res) => res.data?.data ?? { results: [] });

export function useOutbox({ onSynced } = {}) {
  const [pending, setPending] = useState(0);
  const [rejected, setRejected] = useState([]);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [flushing, setFlushing] = useState(false);

  // Guards against two flushes overlapping — a timer tick landing while a
  // reconnect flush is still in flight would send the same batch twice.
  const inFlight = useRef(false);
  const onSyncedRef = useRef(onSynced);
  onSyncedRef.current = onSynced;

  const refresh = useCallback(async () => {
    const [count, bad] = await Promise.all([outbox.countPending(), outbox.rejectedEvents()]);
    setPending(count);
    setRejected(bad);
  }, []);

  const flush = useCallback(async () => {
    if (inFlight.current) return null;

    inFlight.current = true;
    setFlushing(true);

    try {
      const result = await outbox.flush(sendBatch);
      await refresh();

      if (result.sent > 0) onSyncedRef.current?.(result);
      return result;
    } finally {
      inFlight.current = false;
      setFlushing(false);
    }
  }, [refresh]);

  /** Queue an event, then try to send straight away. */
  const queue = useCallback(
    async (event) => {
      const record = await outbox.enqueue(event);
      await refresh();
      // Deliberately not awaited: the UI must not wait on the network.
      void flush();
      return record;
    },
    [flush, refresh],
  );

  useEffect(() => {
    refresh();

    const handleOnline = () => {
      setOnline(true);
      void flush();
    };
    const handleOffline = () => setOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    /*
     * The timer is the one that actually matters on a bus. `online` flips when
     * the OS thinks an interface is up, which on a moving vehicle is often
     * optimistic; retrying on a schedule is what gets the queue through.
     */
    const timer = setInterval(() => {
      if (navigator.onLine) void flush();
    }, FLUSH_INTERVAL_MS);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      clearInterval(timer);
    };
  }, [flush, refresh]);

  return {
    pending,
    rejected,
    online,
    flushing,
    queue,
    flush,
    refresh,
    discardRejected: async () => {
      await outbox.discardRejected();
      await refresh();
    },
  };
}

export default useOutbox;
