/**
 * The last few things somebody looked for.
 *
 * A per-viewer convenience, so it lives in `localStorage` rather than on the
 * server: it is worth nothing to anybody else, it must not follow somebody to
 * a different machine, and it is not worth a round trip. Every read and write
 * is wrapped, because a private window, cleared site data or a blocked origin
 * makes `localStorage` throw rather than return nothing — and a search box that
 * cannot remember is a search box that still has to work.
 *
 * Only the record that was opened is kept, not the term that found it. "Aarav"
 * is a worse thing to offer back than the child it led to: going somewhere
 * twice is the common case, and the result is one click rather than two.
 */
const KEY = 'schoolbus.orgchart.recent';
const LIMIT = 6;

/** Keyed by school, so switching tenant does not offer another school's records. */
const bucket = (schoolId) => `${KEY}.${schoolId ?? 'none'}`;

export function readRecent(schoolId) {
  try {
    const held = JSON.parse(window.localStorage.getItem(bucket(schoolId)) ?? '[]');
    return Array.isArray(held) ? held.slice(0, LIMIT) : [];
  } catch {
    return [];
  }
}

/**
 * Remember one.
 *
 * The whole match is kept, path and all, so picking it from the list opens the
 * way to the record without asking the server again. It can go stale — a child
 * moved to another class since — which the reveal handles the way it handles
 * any branch that is no longer there: it stops short rather than inventing one.
 */
export function rememberRecent(schoolId, match) {
  if (!match?.key) return readRecent(schoolId);

  const next = [
    { key: match.key, kind: match.kind, label: match.label, caption: match.caption, trail: match.trail, path: match.path },
    ...readRecent(schoolId).filter((m) => m.key !== match.key),
  ].slice(0, LIMIT);

  try {
    window.localStorage.setItem(bucket(schoolId), JSON.stringify(next));
  } catch {
    // Nothing to do: the list is a convenience and the search still works.
  }

  return next;
}

export function clearRecent(schoolId) {
  try {
    window.localStorage.removeItem(bucket(schoolId));
  } catch {
    // As above.
  }
  return [];
}

export default { readRecent, rememberRecent, clearRecent };
