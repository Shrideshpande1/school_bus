/**
 * Pagination and sorting.
 *
 * docs/API.md: pagination is mandatory on large collections, and sortable and
 * filterable fields must be allowlisted. Allowlisting matters here beyond tidiness
 * — an unchecked `sort` lets a caller order by a field they are not allowed to
 * read and infer its values from the ordering.
 */

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

/**
 * Normalise `page`/`limit` query parameters into skip/limit.
 * Out-of-range and non-numeric values are clamped, never rejected: a bad page
 * number is not worth a 422.
 */
export function parsePagination(query = {}, { defaultLimit = DEFAULT_LIMIT, maxLimit = MAX_LIMIT } = {}) {
  const rawPage = Number.parseInt(query.page, 10);
  const rawLimit = Number.parseInt(query.limit, 10);

  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, maxLimit) : defaultLimit;

  return { page, limit, skip: (page - 1) * limit };
}

/**
 * Build a Mongoose sort object from a `sort` query parameter such as
 * `-createdAt,name`. Fields outside `allowed` are dropped silently.
 *
 * @param {string}   sortParam
 * @param {string[]} allowed     allowlist of sortable field names
 * @param {object}   fallback    used when nothing valid was requested
 */
export function parseSort(sortParam, allowed = [], fallback = { createdAt: -1 }) {
  if (typeof sortParam !== 'string' || !sortParam.trim()) return fallback;

  const sort = {};
  for (const token of sortParam.split(',')) {
    const field = token.trim();
    if (!field) continue;
    const descending = field.startsWith('-');
    const name = descending ? field.slice(1) : field;
    if (allowed.includes(name)) sort[name] = descending ? -1 : 1;
  }
  return Object.keys(sort).length ? sort : fallback;
}

/**
 * Pick allowlisted filters out of a query string.
 *
 * @param {object} query
 * @param {Record<string, (value: string) => any>} spec
 *        field name -> parser. A parser returning `undefined` drops the filter.
 */
export function parseFilters(query = {}, spec = {}) {
  const filters = {};
  for (const [field, parse] of Object.entries(spec)) {
    const raw = query[field];
    if (raw === undefined || raw === '') continue;
    const value = parse(raw);
    if (value !== undefined) filters[field] = value;
  }
  return filters;
}

/* Common filter parsers. */
export const asString = (v) => (typeof v === 'string' ? v.trim() : undefined);
export const asBoolean = (v) => (v === 'true' ? true : v === 'false' ? false : undefined);
export const asEnum = (values) => (v) => (values.includes(v) ? v : undefined);
export const asNumber = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};
export const asDate = (v) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
};

/**
 * Case-insensitive "contains" match with the input escaped.
 *
 * Without the escape a caller could submit a catastrophically backtracking
 * pattern and stall the database — user input must never become regex syntax.
 */
export const asSearchRegex = (v) => {
  const s = asString(v);
  if (!s) return undefined;
  return new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
};

export default { parsePagination, parseSort, parseFilters };
