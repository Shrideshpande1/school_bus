/**
 * Mongo operator sanitization (ADR-013).
 *
 * Mongoose will happily interpret `{ email: { $ne: null } }` arriving from a
 * request body as a query operator. That is how a login form becomes an
 * authentication bypass. This strips anything that could be read as an operator
 * before a request reaches a validator or a query.
 *
 * Written here rather than pulled from `express-mongo-sanitize`, which is
 * unmaintained and mutates `req.query` in a way newer Express versions forbid.
 *
 * This is belt-and-braces: Zod validators allowlist fields independently, and
 * repositories build queries from parsed values rather than raw input. Removing
 * any one of the three should still leave the system safe.
 */

const FORBIDDEN_KEY = /^\$|\./;

/**
 * Keys that may legitimately contain a dot and are not query operators.
 * Nothing qualifies today; the hook exists so a future dotted field name is an
 * explicit decision rather than a silent hole.
 */
const ALLOWED_DOTTED_KEYS = new Set();

const MAX_DEPTH = 12;

function clean(value, depth, report) {
  if (value === null || typeof value !== 'object') return value;
  if (depth > MAX_DEPTH) return undefined;
  if (value instanceof Date) return value;

  if (Array.isArray(value)) {
    return value.map((item) => clean(item, depth + 1, report)).filter((v) => v !== undefined);
  }

  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (FORBIDDEN_KEY.test(key) && !ALLOWED_DOTTED_KEYS.has(key)) {
      report.push(key);
      continue;
    }
    const cleaned = clean(val, depth + 1, report);
    if (cleaned !== undefined) out[key] = cleaned;
  }
  return out;
}

export function sanitize(req, _res, next) {
  const stripped = [];

  if (req.body && typeof req.body === 'object') {
    req.body = clean(req.body, 0, stripped);
  }
  if (req.params && typeof req.params === 'object') {
    req.params = clean(req.params, 0, stripped);
  }
  if (req.query && typeof req.query === 'object') {
    const cleaned = clean(req.query, 0, stripped);
    // Express 5 defines `query` as a getter; assigning to the property throws.
    // Redefining it keeps this middleware working on both 4 and 5.
    try {
      req.query = cleaned;
    } catch {
      Object.defineProperty(req, 'query', { value: cleaned, writable: true, configurable: true });
    }
  }

  if (stripped.length) {
    // Worth knowing about: legitimate clients never send these.
    req.log?.warn({ strippedKeys: stripped, path: req.path }, 'Stripped Mongo operator keys from request');
    req.sanitizedKeys = stripped;
  }

  next();
}

export default sanitize;
