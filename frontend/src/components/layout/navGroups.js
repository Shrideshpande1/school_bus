/**
 * Which navigation groups a viewer has collapsed.
 *
 * A per-viewer convenience, so it lives in `localStorage` rather than on the
 * server: it is worth nothing to anybody else, it must not follow somebody to
 * another machine, and it is not worth a round trip. Every read and write is
 * wrapped, because a private window, cleared site data or a blocked origin
 * makes `localStorage` throw rather than return nothing — and a navigation
 * that cannot remember is a navigation that still has to work.
 *
 * Only the *collapsed* labels are stored, never the open ones. The default is
 * open, so a group added to the navigation later appears rather than hiding
 * behind a preference recorded before it existed.
 *
 * Labels are unique across the portals that use them ("Operations" is the
 * school's, "My work" the contractor's), so one bucket serves all of them.
 */
const KEY = 'schoolbus.nav.collapsed';

export function readCollapsedGroups() {
  try {
    const held = JSON.parse(window.localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(held) ? held.filter((label) => typeof label === 'string') : [];
  } catch {
    return [];
  }
}

export function writeCollapsedGroups(labels) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(labels));
  } catch {
    /* A viewer who cannot store a preference still gets a working navigation. */
  }
  return labels;
}
