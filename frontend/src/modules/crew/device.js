/**
 * The crew device's own identity.
 *
 * Every position report and every attendance event carries a `deviceId`, which
 * is how the server tells one caretaker's phone from another's and how
 * `jobs/gpsWatch.js` decides a device has gone quiet. `CrewManifestPage` has
 * always read this key; nothing ever wrote it, so every attendance event
 * shipped `deviceId: undefined` and no device was ever recorded as having been
 * heard from.
 *
 * The id is generated on the device and kept in `localStorage`. It is not a
 * credential and grants nothing on its own — the bearer token decides what the
 * request may do, and the server checks the device belongs to the trip's bus.
 * It only has to be stable for as long as the phone is the phone, which is why
 * clearing site data simply mints a new one rather than breaking anything.
 *
 * `localStorage` rather than the IndexedDB outbox beside it: this is a single
 * short string read synchronously at the top of a request, and a value that
 * must survive the tab closing. The outbox's reasons for IndexedDB — volume and
 * transactional writes off the main thread — do not apply to one id.
 */

const DEVICE_KEY = 'sb_device_id';

/** Matches the server's `fixSchema`: 8–128 characters. */
const MIN_LENGTH = 8;

/**
 * A device id that is unlikely to collide and carries nothing about the person
 * holding the phone. `crypto.randomUUID` where it exists — every browser the
 * crew app supports — with a random fallback for insecure origins, where
 * `crypto` is not exposed and a caretaker would otherwise be stuck.
 */
function mint() {
  if (globalThis.crypto?.randomUUID) return `dev-${globalThis.crypto.randomUUID()}`;

  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);

  return `dev-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * This device's id, creating and persisting one on first call.
 *
 * Never throws. A phone in private mode, or one with site data blocked, denies
 * `localStorage` — and a crew member cannot be told to go and change a browser
 * setting while the bus is loading. They get a fresh id for the session
 * instead, which reports positions correctly and only loses the ability to
 * recognise the device across a restart.
 */
let memoryFallback = null;

export function getDeviceId() {
  try {
    const stored = localStorage.getItem(DEVICE_KEY);
    if (stored && stored.length >= MIN_LENGTH) return stored;

    const minted = mint();
    localStorage.setItem(DEVICE_KEY, minted);
    return minted;
  } catch {
    memoryFallback ??= mint();
    return memoryFallback;
  }
}
