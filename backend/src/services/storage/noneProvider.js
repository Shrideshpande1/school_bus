/**
 * Object storage — the absent provider.
 *
 * Selected by `STORAGE_DRIVER=none`, for a deployment that has no bucket yet.
 * Every operation refuses with a 503 and a message that says why, so the
 * feature is visibly unavailable rather than quietly broken.
 *
 * The temptation this exists to remove is `disk` on an ephemeral container.
 * That one appears to work: the upload succeeds, the record is written, the
 * UI shows the document — and the bytes are gone at the next restart, with a
 * database row still pointing at them. A child's medical form is not
 * something to discover that about months later, so `env.js` refuses `disk`
 * in production and offers this instead.
 *
 * Severity is LOW deliberately. A disabled feature being asked for is a
 * configuration fact, not an incident, and it must not fill the error log
 * every time somebody opens the Documents page.
 */
import { ERROR_CODES, ERROR_SEVERITY } from '../../constants/errorCodes.js';
import { AppError } from '../../errors/AppError.js';

const MESSAGE =
  'File storage is not configured for this deployment. Uploads and downloads are unavailable.';

const refuse = () =>
  new AppError(ERROR_CODES.SERVICE_UNAVAILABLE, MESSAGE, {
    severity: ERROR_SEVERITY.LOW,
  });

// eslint-disable-next-line require-await -- matches the async seam the other providers implement.
export async function put() {
  throw refuse();
}

// eslint-disable-next-line require-await
export async function get() {
  throw refuse();
}

// eslint-disable-next-line require-await
export async function stream() {
  throw refuse();
}

/**
 * Removing nothing succeeds.
 *
 * A delete that throws would block deleting the *record* — a student being
 * removed, a trip being purged — over bytes that were never stored. There is
 * nothing to remove, so this is honest rather than lenient.
 */
 
export async function remove() {
  // Nothing was ever stored.
}

// eslint-disable-next-line require-await
export async function exists() {
  return false;
}

export default { put, get, stream, remove, exists };
