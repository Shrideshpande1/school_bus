/**
 * File storage (`PL-27`).
 *
 * One seam with a provider behind it: disk in development and in tests,
 * object storage in production. Everything above this file deals in opaque
 * keys and streams and never learns which it is talking to — which is the
 * point, because the decision this unblocks (`SC-22`, blocked since M6) is
 * about *where* files live, and a decision that leaks into every call site is
 * a decision that cannot be changed.
 *
 * Three rules are enforced here rather than left to callers, because a caller
 * that forgets one produces a quiet security problem rather than an error:
 *
 *   - **Keys are random, never the uploaded name.** `docs/SECURITY.md`. A
 *     filename from a browser is attacker-controlled: it can carry a path, a
 *     double extension, or simply collide with somebody else's.
 *   - **Keys are tenant-prefixed.** A bug in a caller that loses the schoolId
 *     cannot reach another school's objects, because the prefix is applied
 *     where the key is minted.
 *   - **Nothing is ever executable.** Stored without an extension at all; the
 *     content type travels in the database, not in the path.
 */
import { randomUUID } from 'node:crypto';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import * as disk from './diskProvider.js';
import * as s3 from './s3Provider.js';
import * as none from './noneProvider.js';

const log = logger.child({ module: 'storage' });

const PROVIDERS = { disk, s3, none };

/** Chosen once at startup. `env` has already refused an impossible combination. */
const provider = PROVIDERS[env.storage.driver];

if (!provider) {
  throw new Error(`Unknown STORAGE_DRIVER: ${env.storage.driver}`);
}

if (env.storage.enabled) {
  log.info({ driver: env.storage.driver }, 'File storage ready');
} else {
  log.warn(
    'STORAGE_DRIVER=none — file upload and download are disabled. ' +
      'Set s3 with a bucket to turn them on.',
  );
}

/** Whether this deployment can store files at all. Callers may refuse early. */
export const enabled = env.storage.enabled;

/**
 * What a file may be.
 *
 * An allowlist, not a denylist: the question "is this dangerous" has no
 * reliable answer, and the question "is this one of the six things a school
 * actually uploads" has an easy one. Extensions are kept alongside the types
 * so a mismatched pair can be refused — `docs/SECURITY.md` asks for both to
 * be validated, because either alone is trivially fooled.
 */
export const ALLOWED_TYPES = Object.freeze({
  'application/pdf': ['.pdf'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
  'image/heic': ['.heic'],
  'text/csv': ['.csv'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
});

export const isAllowedType = (mimeType) =>
  Object.prototype.hasOwnProperty.call(ALLOWED_TYPES, mimeType);

/** Does the name's extension agree with the declared type? */
export function extensionMatches(mimeType, originalName = '') {
  const allowed = ALLOWED_TYPES[mimeType];
  if (!allowed) return false;

  const dot = originalName.lastIndexOf('.');
  // No extension at all is acceptable: the type is what we store and serve by.
  if (dot < 0) return true;

  return allowed.includes(originalName.slice(dot).toLowerCase());
}

/**
 * Mint a storage key.
 *
 * `<schoolId>/<yyyy>/<mm>/<uuid>` — tenant first so a prefix listing can never
 * cross a school, dated so that a bucket stays navigable by a human after a
 * year, and random at the leaf. No extension, deliberately: a key that ends in
 * `.pdf` invites something, somewhere, to serve it by path.
 */
export function newKey(schoolId, { prefix = 'files' } = {}) {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');

  return `${prefix}/${String(schoolId)}/${year}/${month}/${randomUUID()}`;
}

/* -------------------------------------------------------------------------- */
/* The seam                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Store bytes under a key.
 * @returns {Promise<{key: string, size: number, checksum: string}>}
 */
export const put = (key, buffer, options) => provider.put(key, buffer, options);

/** Read bytes back. Throws if the key is unknown. */
export const get = (key) => provider.get(key);

/** A readable stream, for serving without loading the whole file into memory. */
export const stream = (key) => provider.stream(key);

/**
 * Remove an object.
 *
 * Callers decide whether a *record* may be deleted; this only removes bytes.
 * Retention rules live on the models that own them.
 */
export const remove = (key) => provider.remove(key);

export const exists = (key) => provider.exists(key);

export default {
  put,
  get,
  stream,
  remove,
  exists,
  newKey,
  isAllowedType,
  extensionMatches,
  enabled,
};
