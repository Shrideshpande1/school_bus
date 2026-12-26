/**
 * Live bus positions over Socket.IO.
 *
 * Seeds from the REST fleet endpoint, then applies socket updates on top. The
 * seed matters: a socket only carries *changes*, so a page opened between two
 * GPS ticks would otherwise show an empty map for several seconds and look
 * broken.
 *
 * The client never names a room. It asks to watch a bus and the server decides
 * — see `backend/src/sockets/rooms.js`. A refused subscription is surfaced as
 * state rather than thrown, because the common cause is benign: the trip ended
 * while the tab was open.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { api, getAccessToken, unwrap, SOCKET_URL } from '../api/client.js';

/**
 * Recompute staleness locally between updates.
 *
 * The server stamps health when a fix arrives, but a bus that stops reporting
 * sends nothing at all — so without a local timer the map would show a bus as
 * "live" indefinitely after its device died. That is the failure this product
 * most needs to avoid showing confidently.
 */
const AGE_TICK_MS = 5000;

const STALE_WARNING_S = 30;
const STALE_ALERT_S = 120;
const STALE_CRITICAL_S = 300;

const healthForAge = (ageSeconds, serverHealth) => {
  if (ageSeconds >= STALE_CRITICAL_S) return 'STALE_CRITICAL';
  if (ageSeconds >= STALE_ALERT_S) return 'STALE_ALERT';
  if (ageSeconds >= STALE_WARNING_S) return 'STALE_WARNING';
  return serverHealth ?? 'OK';
};

export function useLiveTracking({ busIds, enabled = true } = {}) {
  const [buses, setBuses] = useState([]);
  const [connected, setConnected] = useState(false);
  const [events, setEvents] = useState([]);
  const [error, setError] = useState(null);

  const socketRef = useRef(null);
  /** Receipt time per bus, so age is measured from when *we* saw the fix. */
  const seenAt = useRef(new Map());

  /* Seed from REST so the map is populated on first paint. */
  const seed = useCallback(async () => {
    try {
      const fleet = unwrap(await api.get('/tracking/fleet'));
      const now = Date.now();

      for (const bus of fleet) {
        if (bus.position) {
          seenAt.current.set(bus.busId, now - (bus.ageSeconds ?? 0) * 1000);
        }
      }

      setBuses(
        fleet.map((bus) => ({
          id: bus.busId,
          fleetNumber: bus.fleetNumber,
          publicId: bus.publicId,
          status: bus.status,
          lat: bus.position?.lat,
          lng: bus.position?.lng,
          speed: bus.position?.speed ?? null,
          heading: bus.position?.heading ?? null,
          accuracy: bus.accuracy,
          health: bus.health,
          ageSeconds: bus.ageSeconds,
          tripId: bus.tripId,
        })),
      );
    } catch (err) {
      setError(err);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    seed();
    return undefined;
  }, [enabled, seed]);

  /* Connect and subscribe. */
  useEffect(() => {
    if (!enabled) return undefined;

    const token = getAccessToken();
    if (!token) return undefined;

    const socket = io(SOCKET_URL, {
      path: '/socket.io',
      // The token goes in the handshake, never a query string: query strings
      // end up in proxy logs, and this one can see children's locations.
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10_000,
    });

    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      setError(null);

      // Re-seed on reconnect: anything that happened while disconnected was missed.
      seed();

      for (const busId of busIds ?? []) {
        socket.emit('watch:bus', busId, (ack) => {
          if (!ack?.ok) setError(new Error('You are not able to watch that bus.'));
        });
      }
    });

    socket.on('disconnect', () => setConnected(false));

    socket.on('bus:location', (fix) => {
      seenAt.current.set(fix.busId, Date.now());

      setBuses((current) => {
        const next = [...current];
        const index = next.findIndex((b) => b.id === fix.busId);

        const updated = {
          id: fix.busId,
          fleetNumber: fix.fleetNumber,
          lat: fix.lat,
          lng: fix.lng,
          speed: fix.speed,
          heading: fix.heading,
          accuracy: fix.accuracy,
          health: fix.health,
          ageSeconds: 0,
          tripId: fix.tripId,
        };

        // Merge, so a bus seeded from REST keeps fields the socket omits.
        if (index === -1) next.push(updated);
        else next[index] = { ...next[index], ...updated };

        return next;
      });
    });

    socket.on('bus:stop-event', (event) =>
      setEvents((current) => [{ ...event, id: `${event.tripId}-${event.stop.id}-${event.type}` }, ...current].slice(0, 50)),
    );

    socket.on('bus:deviation', (event) =>
      setEvents((current) => [{ ...event, type: 'ROUTE_DEVIATION', id: event.deviationId }, ...current].slice(0, 50)),
    );

    socket.on('bus:deviation-resolved', (event) =>
      setEvents((current) =>
        [{ ...event, type: 'ROUTE_DEVIATION_RESOLVED', id: `${event.tripId}-resolved-${Date.now()}` }, ...current].slice(0, 50),
      ),
    );

    socket.on('connect_error', (err) => {
      // AUTH_REQUIRED here means the access token expired while the tab was
      // open; the axios layer will refresh it and the socket reconnects.
      if (err.message !== 'AUTH_REQUIRED') setError(err);
    });

    return () => {
      socket.close();
      socketRef.current = null;
    };
  }, [enabled, busIds, seed]);

  /* Age every bus locally, so a device that dies visibly goes stale. */
  useEffect(() => {
    if (!enabled) return undefined;

    const timer = setInterval(() => {
      setBuses((current) =>
        current.map((bus) => {
          const seen = seenAt.current.get(bus.id);
          if (!seen) return bus;

          const ageSeconds = Math.round((Date.now() - seen) / 1000);
          return { ...bus, ageSeconds, health: healthForAge(ageSeconds, bus.health) };
        }),
      );
    }, AGE_TICK_MS);

    return () => clearInterval(timer);
  }, [enabled]);

  return {
    buses,
    /** Only those actually reporting a position, for drawing on a map. */
    locatedBuses: buses.filter((b) => Number.isFinite(b.lat) && Number.isFinite(b.lng)),
    events,
    connected,
    error,
    refresh: seed,
    watchBus: (busId) =>
      new Promise((resolve) => socketRef.current?.emit('watch:bus', busId, (ack) => resolve(ack?.ok ?? false))),
  };
}

export default useLiveTracking;
