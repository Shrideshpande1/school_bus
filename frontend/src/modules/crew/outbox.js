/**
 * Offline outbox for attendance events.
 *
 * A school bus route passes through places with no signal. A caretaker marking
 * a child aboard cannot be told "try again later" — the child is already on the
 * bus, and the record has to reflect that whether or not the phone can reach us.
 *
 * So every attendance action is written to IndexedDB first and sent second. The
 * UI updates from the local queue immediately; the network is a background
 * concern.
 *
 * IndexedDB rather than localStorage because localStorage is synchronous (it
 * blocks the main thread, and this runs while the caretaker is tapping) and
 * caps out around 5MB with no transactional guarantee.
 *
 * Each queued event carries a `clientEventId` generated here. The server treats
 * a repeat of that id as the same event, so a flaky connection that sends
 * something twice cannot produce two boardings. See
 * `backend/src/services/attendanceService.js`.
 */

const DB_NAME = 'school-bus-crew';
const DB_VERSION = 1;
const STORE = 'outbox';

let dbPromise = null;

function openDb() {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'clientEventId' });
        store.createIndex('byTrip', 'tripId');
        store.createIndex('byState', 'state');
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  return dbPromise;
}

const tx = async (mode, fn) => {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const store = transaction.objectStore(STORE);
    let result;

    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);

    Promise.resolve(fn(store))
      .then((value) => {
        result = value;
      })
      .catch(reject);
  });
};

const req = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/**
 * A unique id for one attendance action.
 *
 * `crypto.randomUUID` where available. The fallback matters: it is only absent
 * on older browsers and on insecure origins, which is exactly where a crew
 * phone might be, and an undefined id would break idempotency silently.
 */
export const newClientEventId = () => {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();

  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
};

export const OUTBOX_STATE = Object.freeze({
  PENDING: 'pending',
  SENDING: 'sending',
  /** The server refused it and will keep refusing. Needs a human. */
  REJECTED: 'rejected',
});

/**
 * Queue an attendance event.
 *
 * Returns immediately once it is durably stored. Sending is a separate step, so
 * the caretaker's tap is never waiting on a network round trip.
 */
export async function enqueue(event) {
  const record = {
    ...event,
    clientEventId: event.clientEventId ?? newClientEventId(),
    // Captured now, not at send time — an event queued at 07:42 and sent at
    // 08:10 happened at 07:42, and the server keeps both times.
    occurredAt: event.occurredAt ?? new Date().toISOString(),
    queuedAt: new Date().toISOString(),
    state: OUTBOX_STATE.PENDING,
    attempts: 0,
  };

  await tx('readwrite', (store) => req(store.put(record)));
  return record;
}

export const allEvents = () => tx('readonly', (store) => req(store.getAll()));

export async function pendingEvents() {
  const all = await allEvents();
  // SENDING is included: a page reload mid-flight would otherwise strand it.
  return all.filter((e) => e.state !== OUTBOX_STATE.REJECTED);
}

export async function countPending() {
  return (await pendingEvents()).length;
}

export const rejectedEvents = async () =>
  (await allEvents()).filter((e) => e.state === OUTBOX_STATE.REJECTED);

const update = (clientEventId, patch) =>
  tx('readwrite', async (store) => {
    const existing = await req(store.get(clientEventId));
    if (!existing) return null;
    return req(store.put({ ...existing, ...patch }));
  });

export const markSending = (id) => update(id, { state: OUTBOX_STATE.SENDING });

export const markRejected = (id, reason) =>
  update(id, { state: OUTBOX_STATE.REJECTED, rejectionReason: reason });

export const remove = (clientEventId) =>
  tx('readwrite', (store) => req(store.delete(clientEventId)));

export const discardRejected = async () => {
  const rejected = await rejectedEvents();
  await Promise.all(rejected.map((e) => remove(e.clientEventId)));
  return rejected.length;
};

/**
 * Flush the queue.
 *
 * Sends the whole batch in one request rather than one request per event: a
 * caretaker who has been out of signal for twenty minutes may have thirty
 * queued actions, and thirty round trips over a weak connection is how a sync
 * fails halfway.
 *
 * @param {(events: object[]) => Promise<{results: object[]}>} send
 */
export async function flush(send) {
  const pending = await pendingEvents();
  if (pending.length === 0) return { sent: 0, rejected: 0, failed: 0 };

  await Promise.all(pending.map((e) => markSending(e.clientEventId)));

  let response;
  try {
    response = await send(pending.map(toWireFormat));
  } catch {
    /*
     * The request itself failed — still offline, or the server is unreachable.
     * Put everything back to pending and leave it queued. Nothing is lost, and
     * the next flush will try again.
     */
    await Promise.all(
      pending.map((e) =>
        update(e.clientEventId, { state: OUTBOX_STATE.PENDING, attempts: (e.attempts ?? 0) + 1 }),
      ),
    );
    return { sent: 0, rejected: 0, failed: pending.length };
  }

  let sent = 0;
  let rejected = 0;

  for (const result of response.results ?? []) {
    if (result.status === 'recorded' || result.status === 'duplicate') {
      // A duplicate means the server already has it — exactly as good as a new
      // record, and the whole reason the id is generated on the device.
      await remove(result.clientEventId);
      sent += 1;
    } else {
      /*
       * The server will not accept this one. Keep it, flagged, so the caretaker
       * can see what happened rather than it vanishing — but stop resending it.
       */
      await markRejected(result.clientEventId, result.message ?? 'The server rejected this event.');
      rejected += 1;
    }
  }

  return { sent, rejected, failed: 0 };
}

/**
 * The fields the sync endpoint accepts.
 *
 * An allowlist rather than stripping the local bookkeeping fields, so a field
 * added to the queue record later cannot leak into the request by accident.
 */
const toWireFormat = (record) => ({
  tripId: record.tripId,
  studentId: record.studentId,
  eventType: record.eventType,
  clientEventId: record.clientEventId,
  occurredAt: record.occurredAt,
  location: record.location,
  locationAccuracy: record.locationAccuracy,
  stopId: record.stopId,
  deviceId: record.deviceId,
  reason: record.reason,
  notes: record.notes,
});

/** Clear everything. Used on sign-out so one crew member's queue is not another's. */
export const clear = () => tx('readwrite', (store) => req(store.clear()));

export default { enqueue, flush, pendingEvents, countPending, clear };
