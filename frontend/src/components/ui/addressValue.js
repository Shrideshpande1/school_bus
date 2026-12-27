/**
 * Turning an address between the shape a form holds and the shape the API
 * takes. Kept out of the component file so the control stays a component and
 * nothing else — these two are imported by forms that never render it.
 */

/**
 * The address as the API takes it.
 *
 * `location` goes as plain lat/lng — the server converts to GeoJSON in one
 * place, because the [lng, lat] inversion is the most common geographic bug
 * there is. `locationSource` is the server's to decide and is not sent.
 */
export const addressPayload = (value) => {
  if (!value) return undefined;

  const { location, locationSource: _ignored, geocodedAt: _also, ...text } = value;

  /*
   * A form nobody touched sends nothing at all, rather than an empty address
   * that would overwrite a real one with blanks — the control is rendered on
   * every account and every child, and most of them are left alone.
   */
  const written = Object.values(text).some((field) => String(field ?? '').trim() !== '');
  if (!written && !location) return undefined;

  return {
    ...text,
    ...(location === null
      ? { location: null }
      : location
        ? { location: { lat: location.lat, lng: location.lng } }
        : {}),
  };
};

/** The shape this control works in, from what the API returned. */
export const addressFromApi = (address) => ({
  ...(address ?? {}),
  location: address?.location?.coordinates
    ? { lat: address.location.coordinates[1], lng: address.location.coordinates[0] }
    : null,
});
