/**
 * Password hashing (ADR-012).
 *
 * scrypt from node:crypto, not bcrypt or argon2. Both of those are native
 * modules needing a C++ toolchain, which makes a fresh checkout fail on a
 * Windows machine without build tools. scrypt is memory-hard, built in, and has
 * no install step.
 *
 * Stored format:  scrypt$N$r$p$<salt-b64>$<hash-b64>
 *
 * The parameters live in the hash, so raising the cost later does not invalidate
 * existing passwords — `needsRehash()` tells the login path when to upgrade one
 * transparently.
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { env } from '../config/env.js';

const scrypt = promisify(scryptCb);

/**
 * Cost parameters. N is the work factor; 2^16 means ~64 MiB and ~250 ms per
 * hash, which is the point of the exercise.
 *
 * The test suite lowers it via PASSWORD_SCRYPT_COST, because a run creates
 * hundreds of accounts and would otherwise spend minutes in the KDF. Production
 * cost is deliberately not reachable from a request — only from configuration,
 * and `env.js` refuses a weakened value outside the test environment.
 */
const COST_LOG2 = env.PASSWORD_SCRYPT_COST;
const PARAMS = Object.freeze({ N: 2 ** COST_LOG2, r: 8, p: 1, keylen: 64, saltlen: 16 });

// scrypt needs roughly 128 * N * r bytes; Node's default 32 MiB cap is too low.
const maxmem = 256 * PARAMS.N * PARAMS.r;

export async function hashPassword(plain) {
  if (typeof plain !== 'string' || plain.length === 0) {
    throw new TypeError('A password is required.');
  }
  const salt = randomBytes(PARAMS.saltlen);
  const derived = await scrypt(plain.normalize('NFKC'), salt, PARAMS.keylen, {
    N: PARAMS.N,
    r: PARAMS.r,
    p: PARAMS.p,
    maxmem,
  });
  return [
    'scrypt',
    PARAMS.N,
    PARAMS.r,
    PARAMS.p,
    salt.toString('base64'),
    derived.toString('base64'),
  ].join('$');
}

/**
 * Constant-time verification. Returns false for malformed stored values rather
 * than throwing — a corrupt hash must not become a 500 on the login route.
 */
export async function verifyPassword(plain, stored) {
  if (typeof plain !== 'string' || typeof stored !== 'string') return false;

  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;

  const [, nRaw, rRaw, pRaw, saltB64, hashB64] = parts;
  const N = Number(nRaw);
  const r = Number(rRaw);
  const p = Number(pRaw);
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  // Refuse absurd parameters from a tampered record rather than trying to honour them.
  if (N > 2 ** 20 || r > 32 || p > 16) return false;

  try {
    const salt = Buffer.from(saltB64, 'base64');
    const expected = Buffer.from(hashB64, 'base64');
    const derived = await scrypt(plain.normalize('NFKC'), salt, expected.length, {
      N,
      r,
      p,
      maxmem: 256 * N * r,
    });
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/** True when a stored hash uses weaker parameters than the current policy. */
export function needsRehash(stored) {
  if (typeof stored !== 'string') return true;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return true;
  const [, N, r, p] = parts;
  return Number(N) < PARAMS.N || Number(r) < PARAMS.r || Number(p) < PARAMS.p;
}

/**
 * Spends roughly the same time as a real verification when no account exists, so
 * response timing does not reveal which email addresses are registered.
 */
let decoyHash = null;
export async function dummyVerify(plain = 'not-a-real-password') {
  decoyHash ??= await hashPassword(randomBytes(16).toString('hex'));
  await verifyPassword(plain, decoyHash);
  return false;
}

export default { hashPassword, verifyPassword, needsRehash, dummyVerify };
