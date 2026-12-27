/**
 * The model budget, enforced by us rather than discovered from Google.
 *
 * Google's free tier does not publish a fixed table and sets the ceiling per
 * project. Left alone, the first symptom of running out is a 429 in front of a
 * user, mid-question, with nothing useful to say. That is the wrong place to
 * find out.
 *
 * So the budget is counted here, before the call, against a number the
 * operator sets from their own AI Studio dashboard. Running out then becomes a
 * planned state rather than an error: the assistant falls back to the
 * deterministic resolver, says it is in its reduced mode, and keeps working.
 *
 * Two counters, because they fail differently. The platform counter protects
 * the key. The per-school counter protects every *other* school from the one
 * that discovered the feature this morning.
 *
 * Counters live in Redis and expire on their own at the end of the UTC day —
 * no sweeper job, and nothing to go wrong if a worker is not running.
 */
import { redis } from '../../config/redis.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

const log = logger.child({ module: 'assistant.quota' });

/** The UTC day, as a key fragment. Resets with Google's own reset, near enough. */
const today = () => new Date().toISOString().slice(0, 10);

const platformKey = () => `${env.REDIS_KEY_PREFIX}:ask:q:${today()}`;
const schoolKey = (schoolId) => `${env.REDIS_KEY_PREFIX}:ask:q:${today()}:${schoolId}`;

/** Two days, so a counter read just before midnight is never missing its pair. */
const TTL_SECONDS = 48 * 60 * 60;

/**
 * Take one model call from the budget.
 *
 * Increments first and compares after, deliberately: checking then incrementing
 * is a race that two concurrent questions win together, and a budget that can
 * be exceeded by the number of people typing at once is not a budget. An
 * over-count is refunded.
 *
 * @returns {Promise<{allowed: boolean, reason?: string, remaining: number}>}
 */
export async function spend(schoolId) {
  if (env.assistant.dailyCalls === 0) {
    return { allowed: false, reason: 'DISABLED', remaining: 0 };
  }

  try {
    const pKey = platformKey();
    const sKey = schoolId ? schoolKey(schoolId) : null;

    const pipeline = redis.multi();
    pipeline.incr(pKey);
    pipeline.expire(pKey, TTL_SECONDS);
    if (sKey) {
      pipeline.incr(sKey);
      pipeline.expire(sKey, TTL_SECONDS);
    }

    const results = await pipeline.exec();
    const platformCount = Number(results?.[0]?.[1] ?? 0);
    const schoolCount = sKey ? Number(results?.[2]?.[1] ?? 0) : 0;

    if (platformCount > env.assistant.dailyCalls) {
      await redis.decr(pKey);
      if (sKey) await redis.decr(sKey);
      return { allowed: false, reason: 'PLATFORM_DAILY', remaining: 0 };
    }

    if (sKey && schoolCount > env.assistant.schoolDailyCalls) {
      await redis.decr(pKey);
      await redis.decr(sKey);
      return { allowed: false, reason: 'SCHOOL_DAILY', remaining: 0 };
    }

    return { allowed: true, remaining: Math.max(0, env.assistant.dailyCalls - platformCount) };
  } catch (err) {
    /*
     * Redis is down. Fail *closed* here, which is the opposite of what
     * `rateLimit.js` does, and for the opposite reason: there, failing open
     * briefly unthrottles a product that must stay up for a moving bus. Here,
     * failing open spends an unmetered amount of a paid or rationed external
     * resource with no way to stop it. The resolver still answers, so failing
     * closed costs a nicety rather than a capability.
     */
    log.warn({ err: err.message }, 'quota counter unavailable; model calls withheld');
    return { allowed: false, reason: 'COUNTER_UNAVAILABLE', remaining: 0 };
  }
}

/** Give a call back when it was taken but never made. */
export async function refund(schoolId) {
  try {
    const pipeline = redis.multi();
    pipeline.decr(platformKey());
    if (schoolId) pipeline.decr(schoolKey(schoolId));
    await pipeline.exec();
  } catch {
    // A lost refund costs one call out of the day's budget. Not worth raising.
  }
}

/** What is left, without taking any. Used to decide whether to narrate. */
export async function remaining(schoolId) {
  try {
    const [platformUsed, schoolUsed] = await Promise.all([
      redis.get(platformKey()),
      schoolId ? redis.get(schoolKey(schoolId)) : Promise.resolve('0'),
    ]);

    const platform = Math.max(0, env.assistant.dailyCalls - Number(platformUsed ?? 0));
    const school = Math.max(0, env.assistant.schoolDailyCalls - Number(schoolUsed ?? 0));

    return {
      platform,
      school,
      ratio: env.assistant.dailyCalls > 0 ? platform / env.assistant.dailyCalls : 0,
    };
  } catch {
    return { platform: 0, school: 0, ratio: 0 };
  }
}

/**
 * Whether the composer may spend a second call narrating this answer.
 *
 * `auto` is the interesting case: narration is the first thing to go when the
 * day is running short, because a templated answer is a complete answer. The
 * user loses some fluency and keeps the information.
 */
export async function mayNarrate(schoolId) {
  if (env.assistant.narrate === 'never') return false;
  if (env.assistant.narrate === 'always') return true;
  const left = await remaining(schoolId);
  return left.ratio >= env.assistant.narrateFloorRatio && left.school > 1;
}

export default { spend, refund, remaining, mayNarrate };
