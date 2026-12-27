/**
 * Turning an address into a point, and back.
 *
 * A school, a parent's home and a child's home are all places a bus has to
 * reach. The words a person types are for a driver to read; the point is what
 * the software can measure — which stop is nearest this child, is this child
 * two streets from the stop they were put on, where is the campus a run ends
 * at. Without the point none of those questions can be asked at all.
 *
 * **Optional on purpose.** With no key this returns null and says so, the
 * address is still stored, and a person drops the pin on a map instead. That
 * is not a degraded mode to apologise for: no geocoder reliably knows the
 * third lane behind the temple, and in the towns this product is built for a
 * human with local knowledge is the better instrument. The geocoder is a
 * shortcut for the ninety per cent that are ordinary.
 *
 * **A point placed by a person is never overwritten.** `locationSource` is
 * what guards that — see `models/shared/addressSchema.js`.
 */
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { formatAddress, LOCATION_SOURCE } from '../models/shared/addressSchema.js';
import { toPoint } from '../utils/geo.js';

const ENDPOINT = 'https://maps.googleapis.com/maps/api/geocode/json';
const TIMEOUT_MS = 5_000;

const log = logger.child({ module: 'geocode' });

export const geocodingEnabled = () => env.geocodingEnabled;

/**
 * One address to one point.
 *
 * Returns `null` rather than throwing when it cannot answer — no key, no
 * match, the service down. Every caller is saving something that is valid
 * without a point, and failing their save over a map lookup would be the
 * wrong trade every time.
 *
 * @param {object} address  an `addressSchema` shape
 * @param {object} [options]
 * @param {string} [options.region]  ccTLD bias, e.g. 'in'
 * @returns {Promise<{location: object, formatted: string, precision: string}|null>}
 */
export async function geocode(address, { region = 'in' } = {}) {
  if (!env.geocodingEnabled) return null;

  const text = formatAddress(address);
  if (!text) return null;

  const url = new URL(ENDPOINT);
  url.searchParams.set('address', text);
  url.searchParams.set('region', region);
  url.searchParams.set('key', env.GOOGLE_MAPS_SERVER_KEY);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(url, { signal: controller.signal });

    if (!response.ok) {
      log.warn({ status: response.status }, 'Geocoder refused the request');
      return null;
    }

    const body = await response.json();

    /*
     * `ZERO_RESULTS` is an ordinary answer, not a fault: half-written
     * addresses are normal while a school is still filling its records in.
     * Anything else is worth a line, without the address in it — that is
     * somebody's home.
     */
    if (body.status === 'ZERO_RESULTS') return null;

    if (body.status !== 'OK' || !body.results?.length) {
      log.warn({ status: body.status }, 'Geocoder returned no usable result');
      return null;
    }

    const best = body.results[0];
    const { lat, lng } = best.geometry?.location ?? {};

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

    return {
      location: toPoint(lat, lng),
      formatted: best.formatted_address ?? text,
      /*
       * How much to trust it. `ROOFTOP` is a building; `APPROXIMATE` is often
       * the centre of a locality, which for a pickup point is a different
       * street. Carried so a screen can say "approximate — check the pin"
       * rather than presenting a guess as a fact.
       */
      precision: best.geometry?.location_type ?? 'UNKNOWN',
    };
  } catch (err) {
    // An abort is the timeout firing, which is a slow network, not a bug.
    log.warn({ err: err.name === 'AbortError' ? 'timeout' : err.message }, 'Geocoding failed');
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fill in an address's point, if it needs one and may have one.
 *
 * The single place that decides whether to call out: a point dropped by a
 * person is left alone, an unchanged address is not re-looked-up, and an
 * address with no text is not sent anywhere.
 *
 * @param {object} next      the address as it is being saved
 * @param {object} [previous] the address as it was, to see what changed
 * @returns {Promise<object>} the address to store
 */
export async function withLocation(next, previous) {
  if (!next) return next;

  // A person placed this pin. It is the best information there is.
  if (next.locationSource === LOCATION_SOURCE.MANUAL && next.location) return next;

  const textChanged = formatAddress(next) !== formatAddress(previous ?? {});

  // Already located, and nobody rewrote the address: nothing to ask about.
  if (next.location && !textChanged) return next;

  const result = await geocode(next);
  if (!result) return next;

  return {
    ...next,
    location: result.location,
    locationSource: LOCATION_SOURCE.GEOCODED,
    geocodedAt: new Date(),
  };
}

export default { geocode, withLocation, geocodingEnabled };
