/**
 * Live notifications over the socket.
 *
 * The server emits to `parent:{userId}`, a room every principal joins on
 * connection, so this needs no subscription call — there is nothing for a
 * client to ask for and therefore nothing to get wrong.
 *
 * Separate from `useLiveTracking` because the two have different lifetimes: the
 * badge is wanted on every screen, and bus positions only on the two that draw
 * a map. Sharing one hook would open a tracking subscription for a parent
 * reading their inbox.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { api, getAccessToken, unwrap, SOCKET_URL } from '../api/client.js';

export function useLiveNotifications({ onNotification } = {}) {
  const [unread, setUnread] = useState(0);
  const [latest, setLatest] = useState(null);

  const handlerRef = useRef(onNotification);
  handlerRef.current = onNotification;

  const refreshCount = useCallback(async () => {
    try {
      const { unread: count } = unwrap(await api.get('/notifications/unread-count'));
      setUnread(count);
    } catch {
      // A badge that cannot load is not worth surfacing an error for.
    }
  }, []);

  useEffect(() => {
    refreshCount();
  }, [refreshCount]);

  useEffect(() => {
    const token = getAccessToken();
    if (!token) return undefined;

    const socket = io(SOCKET_URL, { path: '/socket.io', auth: { token }, transports: ['websocket', 'polling'] });

    socket.on('connect', refreshCount);

    socket.on('notification', (notification) => {
      setLatest(notification);
      setUnread((n) => n + 1);
      handlerRef.current?.(notification);
    });

    return () => socket.close();
  }, [refreshCount]);

  return { unread, latest, refresh: refreshCount };
}

export default useLiveNotifications;
