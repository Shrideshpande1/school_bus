/**
 * Local disk storage.
 *
 * The development and test provider. Not usable in production — `env` refuses
 * to boot that combination — because files written to a container's disk
 * vanish with it and are invisible to every other instance.
 *
 * The one thing worth care here is path handling. A storage key is built by
 * `newKey` and is therefore safe, but this module is the last place that could
 * turn a key into a path outside the root, so it checks rather than trusts:
 * a key that resolves outside the configured root is refused. Defence against
 * a future caller, not against the current one.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';

import { env } from '../../config/env.js';
import { notFound } from '../../errors/AppError.js';

const root = resolve(env.storage.diskRoot);

/** Resolve a key to a path, refusing anything that escapes the root. */
function pathFor(key) {
  const full = resolve(root, key);

  if (full !== root && !full.startsWith(root + sep)) {
    throw new Error(`Storage key escapes the storage root: ${key}`);
  }

  return full;
}

export async function put(key, buffer) {
  const full = pathFor(key);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, buffer);

  return {
    key,
    size: buffer.length,
    checksum: createHash('sha256').update(buffer).digest('hex'),
  };
}

export async function get(key) {
  try {
    return await readFile(pathFor(key));
  } catch (err) {
    if (err.code === 'ENOENT') throw notFound('File');
    throw err;
  }
}

export function stream(key) {
  return createReadStream(pathFor(key));
}

export async function remove(key) {
  await rm(pathFor(key), { force: true });
}

export async function exists(key) {
  try {
    await stat(pathFor(key));
    return true;
  } catch {
    return false;
  }
}

export default { put, get, stream, remove, exists };
