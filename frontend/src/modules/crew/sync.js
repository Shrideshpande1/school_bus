/**
 * Sending the outbox.
 *
 * Kept apart from `outbox.js`, which is storage and nothing else, so that the
 * queue can be read and written by code — and by tests — that has no HTTP
 * client. This module is the only place that knows the sync endpoint.
 */
import { api } from '../../api/client.js';
import * as outbox from './outbox.js';

export const sendBatch = (events) =>
  api.post('/trips/attendance/sync', { events }).then((res) => res.data?.data ?? { results: [] });

/**
 * Last call before the token goes away.
 *
 * A crew member signing out may still have taps that never reached us. Their
 * access token is valid for a moment longer, and it is the only token those
 * events may ever be sent under: after sign-out they belong to nobody the
 * device can speak for. So we try once, here, while we still can.
 *
 * Anything that does not get through stays queued under their id. It is
 * invisible and unsendable to whoever signs in next, and goes out the moment
 * its owner signs back in on this phone.
 *
 * Never throws: signing out must succeed whatever the network is doing.
 */
export async function flushBeforeSignOut(userId) {
  if (!userId) return { sent: 0, rejected: 0, failed: 0 };

  try {
    return await outbox.flush(sendBatch, userId);
  } catch {
    return { sent: 0, rejected: 0, failed: 0 };
  }
}

export default { sendBatch, flushBeforeSignOut };
