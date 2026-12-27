/**
 * Redaction.
 *
 * docs/SECURITY.md is unambiguous: passwords, tokens, cookies, OTPs, API keys and
 * payment credentials must never reach a log line, and neither must unnecessary
 * child-sensitive data. This module is the single place that decides what a
 * "safe" copy of a request payload looks like.
 *
 * The rule is deny-by-key-name, applied recursively and case-insensitively, so a
 * field added anywhere in the codebase is covered the moment it is named
 * conventionally.
 */

/**
 * Matching is split three ways on purpose.
 *
 * A blanket substring list is tempting and wrong. `auth` as a substring also
 * matches `authorized` — and this product has an *authorized pickup person* on
 * every student. Redacting that would hide exactly the field a school needs to
 * see when investigating who collected a child. Likewise `pin` as a substring
 * matches `spin`, and `key` matches `monkey`.
 *
 * So: exact names, substrings that are unambiguous on their own, and suffixes
 * that make a compound name sensitive (`clientSecret`, `refreshToken`).
 */

/** Whole key names, compared after case and separators are normalised. */
const SENSITIVE_EXACT_KEYS = new Set([
  'auth',
  'key',
  'pin',
  'otp',
  'secret',
  'token',
  'credential',
  'credentials',
  'signature',
  'cvv',
  'cvc',
  'salt',
]);

/** Substrings that cannot plausibly appear in an innocent field name. */
const SENSITIVE_SUBSTRINGS = [
  'password',
  'passwd',
  'passphrase',
  'authorization',
  'cookie',
  'apikey',
  'clientsecret',
  'privatekey',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'sessiontoken',
  'bearertoken',
  'webhooksecret',
  'cardnumber',
  'creditcard',
  'accountnumber',
  'aadhaar',
  'aadhar',
  'ssn',
];

/** Endings that make a compound name sensitive. */
const SENSITIVE_SUFFIXES = [
  'password',
  'passwordhash',
  'token',
  'secret',
  'key',
  'otp',
  'pin',
  'credential',
  'credentials',
  'signature',
  'hash',
];

/**
 * Keys that are not credentials but are child-sensitive. They are reduced to a
 * presence marker rather than removed, so support staff can still tell that a
 * field was supplied without seeing its contents.
 */
const SENSITIVE_PII_PATTERNS = [
  'medicalnotes',
  'healthnotes',
  'bloodgroup',
  'homeaddress',
  'residentialaddress',
];

export const REDACTED = '[REDACTED]';
const PRESENT = '[PRESENT]';

/** Lowercase and drop separators, so `refresh-token` and `refresh_token` agree. */
const normalizeKey = (key) => String(key).toLowerCase().replace(/[-_\s.]/g, '');

/**
 * Split a key into its words, handling camelCase, snake_case, kebab-case,
 * dotted names and acronyms: `XApiKey` -> ['x', 'api', 'key'].
 *
 * Suffixes are then matched against the *last word* rather than the raw ending
 * of the string. Matching the ending would redact `monkey` because it finishes
 * with `key`, and `tokenizer` is not a token.
 */
const splitWords = (key) =>
  String(key)
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

export function isSensitiveKey(key) {
  const normalized = normalizeKey(key);
  if (SENSITIVE_EXACT_KEYS.has(normalized)) return true;
  if (SENSITIVE_SUBSTRINGS.some((p) => normalized.includes(p))) return true;

  const words = splitWords(key);
  const last = words.at(-1);
  return Boolean(last) && (SENSITIVE_SUFFIXES.includes(last) || SENSITIVE_EXACT_KEYS.has(last));
}

const matchesPii = (key) => {
  const k = normalizeKey(key);
  return SENSITIVE_PII_PATTERNS.some((p) => k.includes(p));
};

const MAX_DEPTH = 6;
const MAX_ARRAY = 25;
const MAX_STRING = 2000;

/**
 * Returns a structurally similar copy of `value` with sensitive content removed.
 * Never mutates the input. Depth, array length and string length are capped so a
 * hostile or merely large payload cannot bloat the log store.
 */
export function redact(value, depth = 0) {
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') {
    return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…[truncated]` : value;
  }
  if (typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return `[Buffer ${value.length}b]`;

  if (depth >= MAX_DEPTH) return '[Object]';

  if (Array.isArray(value)) {
    const head = value.slice(0, MAX_ARRAY).map((v) => redact(v, depth + 1));
    return value.length > MAX_ARRAY ? [...head, `…${value.length - MAX_ARRAY} more`] : head;
  }

  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (isSensitiveKey(key)) {
      out[key] = REDACTED;
    } else if (matchesPii(key)) {
      out[key] = val === null || val === undefined || val === '' ? val : PRESENT;
    } else {
      out[key] = redact(val, depth + 1);
    }
  }
  return out;
}

/** Redacted copy of a request body/query/params, safe to persist in errorLogs. */
export const safePayload = (payload) => (payload ? redact(payload) : undefined);

/* -------------------------------------------------------------------------- */
/* Free text                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * `redact()` is deny-by-key-name, which only works when there *is* a key.
 *
 * A browser crash report has none: it is a message, a stack and a component
 * stack, written by whatever threw. Those are the strings most likely to carry
 * a credential by accident — a fetch wrapper that puts the failing URL in the
 * message carries its query string with it, and `?token=…` is exactly how a
 * signed download link is built in this product (`PL-27`). A key-name rule
 * never sees it, so free text needs a value-shaped rule of its own.
 *
 * Deliberately a small list of shapes that are unambiguous on sight. Guessing
 * more aggressively — "anything long and random" — would blank out the stack
 * frames and bundle hashes that make a report worth keeping.
 */
const SECRET_SHAPES = [
  // `?token=…`, `&password=…`, `#id_token=…` in a URL the client echoed.
  [/\b((?:access_?|refresh_?|id_?|session_?|api_?)?(?:token|key|secret|password|passwd|otp|credential|signature|sig)\s*[=:]\s*)[^\s&#"'`,;)]+/gi, `$1${REDACTED}`],
  // A JWT, wherever it appears. Three base64url segments is not a coincidence.
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, REDACTED],
  // `Authorization: Bearer …` copied verbatim out of a failed request.
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${REDACTED}`],
];

/** Control characters, which belong in no log line and corrupt a terminal. */
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Make an untrusted free-text string safe to store and bounded in size.
 *
 * Used for anything a browser sends us about its own crash. Returns `undefined`
 * for a value that is not a non-empty string, so a caller can spread the result
 * into a document without writing `null`s into the collection.
 *
 * @param {*} value
 * @param {number} max characters to keep
 */
export function scrubText(value, max = MAX_STRING) {
  if (typeof value !== 'string') return undefined;

  let out = value.replace(CONTROL_CHARS, ' ');
  for (const [pattern, replacement] of SECRET_SHAPES) out = out.replace(pattern, replacement);

  out = out.trim();
  if (!out) return undefined;
  return out.length > max ? `${out.slice(0, max)}…[truncated]` : out;
}

/* -------------------------------------------------------------------------- */
/* Contact tokenisation (`M23`)                                               */
/* -------------------------------------------------------------------------- */

/**
 * Keeping a child's phone number away from a third-party model.
 *
 * `redact()` above is for logs, and it is the wrong tool here: it destroys the
 * value, and the assistant has to be able to *answer* with a phone number. What
 * is needed is the opposite — carry the value past the model without the model
 * seeing it.
 *
 * So a tool result's contact fields are swapped for opaque tokens before the
 * payload is handed to Gemini. The model composes a sentence containing the
 * token; the server puts the real values back afterwards. Google receives the
 * shape of the answer and never the digits.
 *
 * **Why contact fields and not names.** Names are load-bearing — "which bus is
 * Aarav on" cannot be answered by a model that cannot read "Aarav" — and the
 * audience for this feature can already read every one of these records on a
 * screen. Phone numbers, email addresses and home addresses are the opposite:
 * they contribute nothing to the model's reasoning, and they are the fields
 * whose disclosure is a child-safety incident rather than an embarrassment.
 * Drawing the line here buys most of the protection for none of the quality.
 *
 * The map lives in the request that made it. It is never cached, never written
 * to Redis and never logged — a token that outlives its map is just a leak with
 * an extra step.
 */

/** Field names whose value is a contact detail, however it is nested. */
const CONTACT_KEYS = [
  'phone',
  'mobile',
  'telephone',
  'altphone',
  'alternatephone',
  'whatsapp',
  'email',
  'address',
  'addressline1',
  'addressline2',
  'homeaddress',
  'residentialaddress',
  'pickupaddress',
  'dropaddress',
  'guardianphone',
  'guardianemail',
  'emergencycontact',
  'emergencyphone',
  'contactnumber',
];

const isContactKey = (key) => {
  const k = normalizeKey(key);
  return CONTACT_KEYS.includes(k) || CONTACT_KEYS.some((c) => k.endsWith(c));
};

/**
 * A token the model will copy through verbatim.
 *
 * The guillemets matter. They are characters a model will not helpfully
 * "correct", they do not occur in the data, and they make an unsubstituted
 * token obvious on screen rather than invisible — a token that leaked into a
 * user's answer should look wrong, not look like a value.
 */
const token = (n) => `\u00abc${n}\u00bb`;
const TOKEN_PATTERN = /\u00abc\d+\u00bb/g;

/**
 * Replace every contact value in `value` with a token.
 *
 * @param {*} value anything JSON-shaped; never mutated
 * @returns {{ safe: *, map: Map<string, string> }}
 */
export function tokeniseContacts(value) {
  const map = new Map();
  let n = 0;

  const walk = (node, depth = 0) => {
    if (node === null || node === undefined) return node;
    if (depth >= MAX_DEPTH) return '[Object]';
    if (Array.isArray(node)) return node.map((v) => walk(v, depth + 1));
    if (node instanceof Date) return node.toISOString();
    if (typeof node !== 'object') return node;

    const out = {};
    for (const [key, val] of Object.entries(node)) {
      if (isContactKey(key) && typeof val === 'string' && val.trim()) {
        const t = token((n += 1));
        map.set(t, val);
        out[key] = t;
      } else if (isSensitiveKey(key)) {
        // A password hash has no business in a tool result at all, but if one
        // ever arrives it must not reach the model either.
        out[key] = REDACTED;
      } else {
        out[key] = walk(val, depth + 1);
      }
    }
    return out;
  };

  return { safe: walk(value), map };
}

/**
 * Put the real contact values back into text the model wrote.
 *
 * A token the map does not know is replaced with a plain phrase rather than
 * left on screen: the model inventing a token is a hallucination, and a
 * hallucinated reference must not be shown as though it were a withheld value.
 */
export function restoreContacts(text, map) {
  if (typeof text !== 'string' || !map?.size) {
    return typeof text === 'string' ? text.replace(TOKEN_PATTERN, '[not available]') : text;
  }
  return text.replace(TOKEN_PATTERN, (t) => map.get(t) ?? '[not available]');
}

/**
 * Pino `redact.paths`. Pino redacts by path rather than by key name, so the
 * common carriers of credentials are listed explicitly; `redact()` above handles
 * anything we hand to the logger ourselves.
 */
export const pinoRedactPaths = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'req.headers["x-auth-token"]',
  'req.headers["proxy-authorization"]',
  'res.headers["set-cookie"]',
  'headers.authorization',
  'headers.cookie',
  'body.password',
  'body.currentPassword',
  'body.newPassword',
  'body.confirmPassword',
  'body.token',
  'body.idToken',
  'body.credential',
  'body.refreshToken',
  'body.accessToken',
  'body.otp',
  'password',
  'passwordHash',
  'token',
  'idToken',
  'accessToken',
  'refreshToken',
  'refreshTokenHash',
  'otp',
  'secret',
  'apiKey',
  '*.password',
  '*.token',
  '*.secret',
];

export default redact;
