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
import * as outbox from './outbox.js';
import { sendBatch } from './sync.js';
import { useAuth } from '../../hooks/useAuth.js';

/** Long enough not to hammer a weak connection, short enough to feel prompt. */
const FLUSH_INTERVAL_MS = 15_000;

/**
 * @param {object}   [options]
 * @param {Function} [options.onSynced]  called after a flush that sent something
 * @param {string}   [options.tripId]    narrows the rejected list to one trip
 */
export function useOutbox({ onSynced, tripId } = {}) {
  /*
   * Every read and write below is scoped to this id. The outbox is one store
   * per browser, the phone is handed between a driver and a caretaker, and the
   * two sign in one after the other: unscoped, the second one sees the first
   * one's failures and sends the first one's taps under their own name.
   */
  const { user } = useAuth();
  const userId = user?.id ?? null;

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
    const [count, bad] = await Promise.all([
      outbox.countPending(userId),
      outbox.rejectedEvents(userId, tripId),
    ]);
    setPending(count);
    setRejected(bad);
  }, [userId, tripId]);

  const flush = useCallback(async () => {
    // No session, nothing to send under. The queue waits.
    if (!userId) return null;
    if (inFlight.current) return null;

    inFlight.current = true;
    setFlushing(true);

    try {
      const result = await outbox.flush(sendBatch, userId);
      await refresh();

      if (result.sent > 0) onSyncedRef.current?.(result);
      return result;
    } finally {
      inFlight.current = false;
      setFlushing(false);
    }
  }, [refresh, userId]);

  /** Queue an event, then try to send straight away. */
  const queue = useCallback(
    async (event) => {
      const record = await outbox.enqueue({ ...event, userId });
      await refresh();
      // Deliberately not awaited: the UI must not wait on the network.
      void flush();
      return record;
    },
    [flush, refresh, userId],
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
      await outbox.discardRejected(userId);
      await refresh();
    },
  };
}

export default useOutbox;
