/**
 * Shared map presentation.
 *
 * Kept out of `MapView.jsx` so that file exports only components — React Fast
 * Refresh cannot hot-reload a module that mixes the two, and both map
 * implementations import these.
 *
 * Colour is never the only signal. Every bus marker carries its fleet number,
 * and the panels beside the map state the health in words, because a parent
 * checking on their child must not have to distinguish amber from red.
 */

/** Whether a Google Maps key is configured for this deployment (ADR-015). */
export const GOOGLE_MAPS_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY ?? '';
export const mapProvider = GOOGLE_MAPS_KEY ? 'google' : 'osm';

export const HEALTH_COLOURS = Object.freeze({
  OK: '#16a34a',
  POOR_ACCURACY: '#d97706',
  STALE_WARNING: '#d97706',
  STALE_ALERT: '#dc2626',
  STALE_CRITICAL: '#dc2626',
  OFFLINE: '#64748b',
});

export const healthColour = (health) => HEALTH_COLOURS[health] ?? HEALTH_COLOURS.OFFLINE;

/** Plain-language GPS health, for the label beside a marker. */
export const healthLabel = (health) =>
  ({
    OK: 'Live',
    POOR_ACCURACY: 'Weak signal',
    STALE_WARNING: 'Signal delayed',
    STALE_ALERT: 'Signal lost',
    STALE_CRITICAL: 'Signal lost',
    OFFLINE: 'Not reporting',
  })[health] ?? 'Unknown';

/** The tone a status badge should use for a given GPS health. */
export const healthTone = (health) =>
  ({
    OK: 'ok',
    POOR_ACCURACY: 'warn',
    STALE_WARNING: 'warn',
    STALE_ALERT: 'danger',
    STALE_CRITICAL: 'danger',
    OFFLINE: 'idle',
  })[health] ?? 'idle';
