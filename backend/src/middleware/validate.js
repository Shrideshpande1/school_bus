/**
 * Request validation.
 *
 * Every route declares Zod schemas for the parts of the request it reads.
 * Validation is allowlisting: the parsed result *replaces* `req.body`, so a
 * field nobody declared cannot reach a service, let alone a database write.
 *
 *   router.post('/', validate({ body: createBusSchema }), createBus)
 */
import { z } from 'zod';
import mongoose from 'mongoose';
import { validationError } from '../errors/AppError.js';

/** Flatten Zod issues into something a form can render field by field. */
const toDetails = (error) =>
  error.issues.map((issue) => ({
    field: issue.path.join('.') || '(root)',
    code: issue.code,
    message: issue.message,
  }));

/**
 * @param {object} schemas
 * @param {import('zod').ZodTypeAny} [schemas.body]
 * @param {import('zod').ZodTypeAny} [schemas.params]
 * @param {import('zod').ZodTypeAny} [schemas.query]
 */
export const validate = (schemas = {}) => (req, _res, next) => {
  const issues = [];

  for (const part of ['params', 'query', 'body']) {
    const schema = schemas[part];
    if (!schema) continue;

    const result = schema.safeParse(req[part] ?? {});
    if (!result.success) {
      issues.push(...toDetails(result.error).map((d) => ({ ...d, in: part })));
      continue;
    }

    // Replace with the parsed value: coerced types, defaults applied, extras gone.
    if (part === 'query') {
      // Express 5 exposes `query` as a getter.
      try {
        req.query = result.data;
      } catch {
        Object.defineProperty(req, 'query', { value: result.data, writable: true, configurable: true });
      }
    } else {
      req[part] = result.data;
    }
  }

  if (issues.length) return next(validationError(issues));
  return next();
};

/* -------------------------------------------------------------------------- */
/* Shared schema fragments                                                    */
/* -------------------------------------------------------------------------- */

export const objectId = z
  .string()
  .refine((v) => mongoose.isValidObjectId(v), { message: 'Must be a valid identifier.' });

/** Resources are addressed by publicId in URLs (ADR-017), but both are accepted. */
export const resourceId = z
  .string()
  .min(3)
  .max(40)
  .refine((v) => mongoose.isValidObjectId(v) || /^[A-Z]{3,5}(-[A-Z])?-[0-9A-Z]{4,12}(-\d{4})?$/.test(v), {
    message: 'Must be a valid identifier.',
  });

export const email = z.string().trim().toLowerCase().email().max(254);

/** Permissive on format: this product is used in several countries. */
export const phone = z
  .string()
  .trim()
  .regex(/^[+]?[\d\s()-]{7,20}$/, 'Enter a valid phone number.');

/**
 * Minimum 12 characters rather than the traditional 8-with-symbols. Length is
 * what actually resists offline attack, and complexity rules mostly produce
 * `Password1!`. Common passwords are rejected outright.
 */
const COMMON_PASSWORDS = new Set([
  'password', 'passw0rd', 'pass', '123456', '12345678', '123456789', '1234567890',
  'qwerty', 'qwertyuiop', 'letmein', 'welcome', 'admin', 'administrator',
  'iloveyou', 'abc', 'abcd', 'monkey', 'dragon', 'football', 'baseball',
  'school', 'schoolbus', 'changeme', 'secret', 'sunshine', 'princess',
  'master', 'login', 'trustno', 'starwars', 'whatever', 'qazwsx',
]);

/** Common substitutions, so `p@ssw0rd` is recognised as `password`. */
const LEET = { '@': 'a', 4: 'a', 8: 'b', '(': 'c', 3: 'e', 6: 'g', 1: 'i', '!': 'i', 0: 'o', 5: 's', $: 's', 7: 't', 2: 'z' };

const leetFold = (s) => s.replace(/[@480(36!15$72]/g, (c) => LEET[c] ?? c);
const lettersOnly = (s) => s.replace(/[^a-z]/g, '');

/**
 * Rejects the common bases with digits or symbols bolted on, which is what a
 * length rule alone invites: `password123456` clears twelve characters and is
 * still the first guess anyone would make, and so is `p@ssw0rd1234`.
 *
 * Several normalizations are tried, including one that drops a trailing run of
 * digits and punctuation — that suffix is where people put the characters a
 * complexity rule demanded.
 */
const isCommonPassword = (value) => {
  const lower = value.toLowerCase();
  const withoutSuffix = lower.replace(/[^a-z]+$/, '');

  const candidates = [
    lettersOnly(lower),
    lower.replace(/[^a-z0-9]/g, ''),
    lettersOnly(leetFold(lower)),
    lettersOnly(leetFold(withoutSuffix)),
  ];

  return candidates.some((c) => COMMON_PASSWORDS.has(c));
};

export const password = z
  .string()
  .min(12, 'Use at least 12 characters.')
  .max(200)
  .refine((v) => !isCommonPassword(v), {
    message: 'That password is too common. Choose something harder to guess.',
  })
  // A single repeated character satisfies any length rule and nothing else.
  .refine((v) => new Set(v).size >= 5, {
    message: 'Use a greater variety of characters.',
  });

export const latitude = z.coerce.number().min(-90).max(90);
export const longitude = z.coerce.number().min(-180).max(180);

/** Human-ordered coordinates at the API boundary; GeoJSON order internally. */
export const coordinates = z.object({ lat: latitude, lng: longitude });

export const paginationQuery = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(25),
  sort: z.string().max(120).optional(),
  q: z.string().trim().max(200).optional(),
});

/**
 * Client-generated idempotency key for mobile event writes
 * (docs/ARCHITECTURE.md: offline events carry a clientEventId).
 */
export const clientEventId = z
  .string()
  .trim()
  .min(8)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, 'Must be URL-safe.');

export const isoDate = z.coerce.date();

/** A calendar day with no time component — a trip's service date. */
export const serviceDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.')
  .transform((v) => new Date(`${v}T00:00:00.000Z`));

export default validate;
