/**
 * The outbox belongs to one person at a time.
 *
 * A crew phone is handed from a driver to a caretaker, and both sign in on the
 * same browser. The queue is one IndexedDB store per origin, so without an
 * owner on every row the second person inherits the first person's failures —
 * and, worse, their unsent taps go to the server under the second person's
 * token, recording the wrong actor against a child's boarding.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

const DRIVER = 'usr_driver';
const CARETAKER = 'usr_caretaker';

const event = (userId, overrides = {}) => ({
  userId,
  tripId: 'trip_1',
  studentId: 'stu_1',
  eventType: 'ONBOARD',
  ...overrides,
});

let outbox;

beforeEach(async () => {
  // A fresh database and a fresh module, so the cached connection in
  // `outbox.js` does not outlive the store it was opened against.
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  outbox = await import('../src/modules/crew/outbox.js');
});

describe('outbox ownership', () => {
  it('refuses an event that names nobody', async () => {
    await expect(outbox.enqueue({ tripId: 't', studentId: 's' })).rejects.toThrow(/user/i);
  });

  it('counts only the signed-in user’s pending events', async () => {
    await outbox.enqueue(event(DRIVER));
    await outbox.enqueue(event(DRIVER, { studentId: 'stu_2' }));
    await outbox.enqueue(event(CARETAKER, { studentId: 'stu_3' }));

    expect(await outbox.countPending(DRIVER)).toBe(2);
    expect(await outbox.countPending(CARETAKER)).toBe(1);
    // No session: nothing is claimable.
    expect(await outbox.countPending(null)).toBe(0);
  });

  it('sends only the signed-in user’s events', async () => {
    const mine = await outbox.enqueue(event(CARETAKER));
    await outbox.enqueue(event(DRIVER, { studentId: 'stu_2' }));

    const send = vi.fn(async (events) => ({
      results: events.map((e) => ({ clientEventId: e.clientEventId, status: 'recorded' })),
    }));

    const result = await outbox.flush(send, CARETAKER);

    expect(result.sent).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toHaveLength(1);
    expect(send.mock.calls[0][0][0].clientEventId).toBe(mine.clientEventId);

    // The driver's tap is untouched, still waiting for the driver.
    expect(await outbox.countPending(DRIVER)).toBe(1);
  });

  it('shows a rejection only to the user who caused it, on the trip it belongs to', async () => {
    await outbox.enqueue(event(DRIVER));
    await outbox.enqueue(event(DRIVER, { studentId: 'stu_2', tripId: 'trip_2' }));

    const send = vi.fn(async (events) => ({
      results: events.map((e) => ({
        clientEventId: e.clientEventId,
        status: 'rejected',
        message: 'The caretaker records attendance on this bus.',
      })),
    }));

    await outbox.flush(send, DRIVER);

    expect(await outbox.rejectedEvents(DRIVER)).toHaveLength(2);
    expect(await outbox.rejectedEvents(DRIVER, 'trip_1')).toHaveLength(1);
    // The caretaker who signs in next sees none of it.
    expect(await outbox.rejectedEvents(CARETAKER)).toHaveLength(0);
    expect(await outbox.rejectedEvents(CARETAKER, 'trip_1')).toHaveLength(0);
  });

  it('discards only the signed-in user’s rejections, and keeps what is pending', async () => {
    await outbox.enqueue(event(DRIVER));
    await outbox.enqueue(event(CARETAKER, { studentId: 'stu_2' }));

    await outbox.flush(
      async (events) => ({
        results: events.map((e) => ({ clientEventId: e.clientEventId, status: 'rejected', message: 'No.' })),
      }),
      DRIVER,
    );

    expect(await outbox.discardRejected(DRIVER)).toBe(1);
    expect(await outbox.rejectedEvents(DRIVER)).toHaveLength(0);
    expect(await outbox.countPending(CARETAKER)).toBe(1);
  });
});
