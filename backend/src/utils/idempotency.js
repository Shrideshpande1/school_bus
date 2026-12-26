/**
 * Collapsing a retry that arrives from a phone.
 *
 * `CLAUDE.md` requires idempotency for mobile and offline event submission, and
 * the codebase has two different shapes of it because the two kinds of write
 * fail differently.
 *
 * An **attendance event** is a fact about a child. A duplicate corrupts the
 * count that end-of-trip reconciliation depends on — the manifest says four
 * aboard when three are — so it is held by a unique index in MongoDB
 * (`AttendanceEvent`, `{schoolId, clientEventId}`). An index is the only
 * version that survives two retries racing: both would pass a read-then-write
 * check and both would insert.
 *
 * A **position report** is not a fact about anyone; it is a claim about where a
 * bus was at one instant, and the next one along replaces it. A duplicate costs
 * a redundant Redis write, a possible extra history sample, and — the one that
 * actually matters — a *stale* fix re-ingested behind a fresher one, which
 * walks the bus backwards on the parents' map. Worth collapsing, not worth a
 * collection and an index.
 *
 * So this is the Redis half: a claim that the first caller wins and every later
 * caller loses, using `SET NX EX` rather than a read-then-compare, for exactly
 * the reason `docs/REALTIME.md` gives for history sampling — two ticks arriving
 * together both pass a read-then-compare check and both write, and `NX` lets
 * exactly one of them win.
 *
 * **It is deliberately fail-open.** If Redis cannot answer, the claim is
 * granted and the write proceeds. Losing deduplication degrades to the
 * behaviour that shipped before this existed; refusing the write instead would
 * take a bus off the map because a cache was unreachable, which is the
 * strictly worse failure. That trade is only acceptable where a duplicate is a
 * nuisance — anything where a duplicate is a correctness break belongs behind a
 * unique index, not here.
 */
import { redis, keys } from '../config/redis.js';
import { logger } from '../config/logger.js';

const log = logger.child({ module: 'idempotency' });

/**
 * Claim a key once.
 *
 * @param {string} scope       what kind of write this is, e.g. 'ping'
 * @param {string} key         the client-generated idempotency key
 * @param {number} ttlSeconds  how long a replay is still recognised as one
 * @returns {Promise<boolean>} true for the first caller, false for a replay
 */
export async function claimOnce(scope, key, ttlSeconds) {
  try {
    const result = await redis.set(keys.idempotency(scope, key), '1', 'EX', ttlSeconds, 'NX');
    return result === 'OK';
  } catch (err) {
    /*
     * Debug, not warn. Redis being unreachable is already reported loudly by
     * `config/redis.js`, once per distinct failure; repeating it here at a
     * level somebody watches would mean one line per position report per bus.
     */
    log.debug({ err: err.message, scope }, 'Idempotency claim unavailable — allowing the write');
    return true;
  }
}

export default { claimOnce };
