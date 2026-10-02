/**
 * Socket.IO server.
 *
 * Two rules govern everything here, both from docs/REALTIME.md:
 *
 *   - The handshake is authenticated. An unauthenticated socket is refused at
 *     connection, not left to be checked per message.
 *   - Room joins are authorized server-side. A client asks to watch a bus; it
 *     never names a room. See `rooms.js`.
 *
 * Sockets are a delivery mechanism, never a second API. Nothing here changes
 * state — no boarding, no trip transitions — because a websocket message has no
 * idempotency key, no audit trail and no retry semantics. The HTTP API has all
 * three.
 */
import { Server } from 'socket.io';
import { User } from '../models/User.js';
import { verifyAccessToken } from '../services/tokenService.js';
import { effectivePermissions } from '../middleware/authenticate.js';
import { USER_STATUS } from '../constants/domain.js';
import { ROOM, defaultRoomsFor, canWatchBus, canWatchTrip, recordRefusedJoin } from './rooms.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

const log = logger.child({ module: 'socket' });

let io = null;

export function createSocketServer(httpServer) {
  io = new Server(httpServer, {
    path: '/socket.io',
    cors: {
      origin: env.CORS_ORIGINS,
      credentials: true,
    },
    // A crew phone on a weak connection reconnects often; be patient with it.
    pingTimeout: 30_000,
    pingInterval: 25_000,
  });

  io.use(authenticateSocket);
  io.on('connection', onConnection);

  log.info('Socket.IO ready');
  return io;
}

/**
 * Handshake authentication.
 *
 * The access token comes from `auth.token`, not a query parameter: query
 * strings end up in proxy logs, and this token can see children's locations.
 */
async function authenticateSocket(socket, next) {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('AUTH_REQUIRED'));

    const claims = verifyAccessToken(token);

    // Loaded fresh, so a deactivated account cannot hold a socket open.
    const user = await User.findById(claims.sub);
    if (!user || user.status !== USER_STATUS.ACTIVE) return next(new Error('AUTH_REQUIRED'));

    const issuedAtMs = claims.ims ?? claims.iat * 1000;
    if (user.tokensValidFrom && issuedAtMs < user.tokensValidFrom.getTime()) {
      return next(new Error('SESSION_REVOKED'));
    }

    socket.principal = {
      id: String(user._id),
      role: user.role,
      schoolId: user.schoolId ? String(user.schoolId) : null,
      contractorId: user.contractorId ? String(user.contractorId) : null,
      staffId: user.staffId ? String(user.staffId) : null,
      childStudentIds: (user.childStudentIds ?? []).map(String),
      permissions: effectivePermissions(user),
      fullName: user.fullName,
    };

    return next();
  } catch (err) {
    log.warn({ err: err.message }, 'Socket handshake refused');
    return next(new Error('AUTH_REQUIRED'));
  }
}

function onConnection(socket) {
  const { principal } = socket;

  for (const room of defaultRoomsFor(principal)) socket.join(room);

  log.debug({ userId: principal.id, role: principal.role }, 'Socket connected');

  /**
   * Watch a bus.
   *
   * The client sends an id and gets an acknowledgement. It cannot send a room
   * name, and a refusal says only that it was refused — telling a caller that a
   * bus exists but belongs to another school is itself a disclosure.
   */
  socket.on('watch:bus', async (busId, ack) => {
    const id = String(busId ?? '');
    if (!id) return ack?.({ ok: false });

    const { allowed, reason } = await canWatchBus(principal, id);

    if (!allowed) {
      void recordRefusedJoin(principal, { kind: 'bus', id, reason });
      return ack?.({ ok: false });
    }

    socket.join(ROOM.bus(id));
    return ack?.({ ok: true });
  });

  socket.on('unwatch:bus', (busId) => socket.leave(ROOM.bus(String(busId ?? ''))));

  socket.on('watch:trip', async (tripId, ack) => {
    const id = String(tripId ?? '');
    if (!id) return ack?.({ ok: false });

    const { allowed, reason } = await canWatchTrip(principal, id);

    if (!allowed) {
      void recordRefusedJoin(principal, { kind: 'trip', id, reason });
      return ack?.({ ok: false });
    }

    socket.join(ROOM.trip(id));
    return ack?.({ ok: true });
  });

  socket.on('unwatch:trip', (tripId) => socket.leave(ROOM.trip(String(tripId ?? ''))));

  socket.on('disconnect', (reason) => {
    log.debug({ userId: principal.id, reason }, 'Socket disconnected');
  });
}

/* -------------------------------------------------------------------------- */
/* Emitting                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Send an event to the rooms that should receive it.
 *
 * The caller names the *scopes* — a school, a bus, a trip — and this resolves
 * them to rooms. Socket.IO de-duplicates, so a staff member in both the school
 * room and a bus room receives one copy.
 *
 * Omitting `schoolId` is how a bus-scoped event stays off the school-wide
 * stream; the deviation broadcast uses the opposite, school only, because a
 * parent cannot act on it.
 */
export function broadcast(event, payload, { schoolId, busId, tripId } = {}) {
  if (!io) return;

  const rooms = [
    schoolId && ROOM.school(schoolId),
    busId && ROOM.bus(busId),
    tripId && ROOM.trip(tripId),
  ].filter(Boolean);

  if (rooms.length === 0) return;

  io.to(rooms).emit(event, payload);
}

/** Send to one person, wherever they are connected. */
export function emitToUser(userId, event, payload) {
  io?.to(ROOM.parent(String(userId))).emit(event, payload);
}

/** Passed into services so they can emit without importing the server. */
export const realtime = { broadcast, emitToUser };

export const getIo = () => io;

export async function closeSocketServer() {
  if (!io) return;
  await io.close();
  io = null;
  log.info('Socket.IO closed');
}

export default { createSocketServer, broadcast, emitToUser, realtime, closeSocketServer };
