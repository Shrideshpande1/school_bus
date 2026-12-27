import { useEffect, useRef, useState } from 'react';
import { healthColour, healthLabel } from './mapStyle.js';
import { Alert } from '../ui/index.js';

/**
 * Google Maps.
 *
 * Used when `VITE_GOOGLE_MAPS_API_KEY` is set; otherwise `MapView` picks the
 * Leaflet implementation instead (ADR-015). The two render the same data with
 * the same colours and the same labels, so swapping providers changes how the
 * picture looks and never what it means.
 *
 * Written against the Maps JavaScript API directly rather than through a
 * wrapper library: the surface used here is small — a map, some markers, two
 * polylines — and a wrapper would add a dependency, its own release cadence,
 * and a second abstraction on top of the one this file already is.
 */

const SCRIPT_ID = 'google-maps-js';
let loaderPromise = null;

/**
 * Load the SDK once, on demand.
 *
 * Deliberately not in index.html: a deployment with no key should make no
 * request to Google at all, and most screens never show a map.
 */
function loadGoogleMaps(apiKey) {
  if (window.google?.maps) return Promise.resolve(window.google.maps);

  loaderPromise ??= new Promise((resolve, reject) => {
    const existing = document.getElementById(SCRIPT_ID);
    if (existing) {
      existing.addEventListener('load', () => resolve(window.google.maps), { once: true });
      existing.addEventListener('error', reject, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.id = SCRIPT_ID;
    script.async = true;
    script.defer = true;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&libraries=geometry&loading=async`;
    script.onload = () => resolve(window.google.maps);
    script.onerror = () => reject(new Error('Could not load Google Maps.'));
    document.head.appendChild(script);
  }).catch((err) => {
    // Let a later attempt retry rather than caching the failure for the session.
    loaderPromise = null;
    throw err;
  });

  return loaderPromise;
}

/** Matches the Leaflet marker: a coloured disc carrying the fleet number. */
const busMarkerIcon = (maps, fleetNumber, health) => ({
  path: maps.SymbolPath.CIRCLE,
  scale: 12,
  fillColor: healthColour(health),
  fillOpacity: 1,
  strokeColor: '#ffffff',
  strokeWeight: 2,
  labelOrigin: new maps.Point(0, 0),
});

export function GoogleMapView({
  apiKey,
  center = { lat: 18.4088, lng: 76.5604 },
  zoom = 13,
  buses = [],
  stops = [],
  path = [],
  trail = [],
  followBusId,
  showGeofences = false,
  className = 'h-full w-full',
  /** Called with `{lat, lng}` when the map is clicked, for placing a pin. */
  onPick,
  /** A pin already placed, drawn where it is. */
  pin,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const overlays = useRef({ buses: new Map(), stops: [], circles: [], path: null, trail: null });
  const hasFitted = useRef(false);
  const lastPan = useRef(0);

  const [error, setError] = useState(null);
  const [ready, setReady] = useState(false);

  /* Create the map once. */
  useEffect(() => {
    let cancelled = false;

    loadGoogleMaps(apiKey)
      .then((maps) => {
        if (cancelled || !containerRef.current) return;

        mapRef.current = new maps.Map(containerRef.current, {
          center,
          zoom,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: false,
          // The default set is noisy behind a route line and a dozen markers.
          styles: [{ featureType: 'poi', stylers: [{ visibility: 'off' }] }],
        });

        setReady(true);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      });

    return () => {
      cancelled = true;
    };
    // Intentionally once: `center` and `zoom` are the initial view only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiKey]);

  /* Buses. Markers are reused across updates rather than recreated. */
  useEffect(() => {
    if (!ready) return;

    const maps = window.google.maps;
    const map = mapRef.current;
    const live = overlays.current.buses;

    for (const bus of buses) {
      if (!Number.isFinite(bus.lat) || !Number.isFinite(bus.lng)) continue;

      const existing = live.get(bus.id);

      if (existing) {
        /*
         * Moving an existing marker rather than replacing it is what makes the
         * bus glide instead of blinking out and reappearing every few seconds.
         */
        existing.marker.setPosition({ lat: bus.lat, lng: bus.lng });
        existing.marker.setIcon(busMarkerIcon(maps, bus.fleetNumber, bus.health));
        existing.info.setContent(infoContent(bus));
        continue;
      }

      const marker = new maps.Marker({
        map,
        position: { lat: bus.lat, lng: bus.lng },
        icon: busMarkerIcon(maps, bus.fleetNumber, bus.health),
        label: {
          text: String(bus.fleetNumber ?? '').replace(/^BUS-?/i, '').slice(0, 4),
          color: '#ffffff',
          fontSize: '10px',
          fontWeight: '600',
        },
        title: `${bus.fleetNumber} — ${healthLabel(bus.health)}`,
        zIndex: 10,
      });

      const info = new maps.InfoWindow({ content: infoContent(bus) });
      marker.addListener('click', () => info.open({ anchor: marker, map }));

      live.set(bus.id, { marker, info });
    }

    // Drop markers for buses no longer in the payload.
    const present = new Set(buses.map((b) => b.id));
    for (const [id, entry] of live) {
      if (!present.has(id)) {
        entry.marker.setMap(null);
        live.delete(id);
      }
    }
  }, [buses, ready]);

  /* Stops and their geofences. Static for a given route. */
  useEffect(() => {
    if (!ready) return;

    const maps = window.google.maps;
    const map = mapRef.current;

    for (const marker of overlays.current.stops) marker.setMap(null);
    for (const circle of overlays.current.circles) circle.setMap(null);

    overlays.current.stops = stops.map(
      (stop) =>
        new maps.Marker({
          map,
          position: { lat: stop.lat, lng: stop.lng },
          title: stop.name,
          label: { text: String(stop.sequence ?? ''), color: '#1d4ed8', fontSize: '10px', fontWeight: '600' },
          icon: {
            path: maps.SymbolPath.CIRCLE,
            scale: 9,
            fillColor: '#ffffff',
            fillOpacity: 1,
            strokeColor: '#1d4ed8',
            strokeWeight: 2,
          },
        }),
    );

    overlays.current.circles = showGeofences
      ? stops
          .filter((s) => s.radius > 0)
          .map(
            (stop) =>
              new maps.Circle({
                map,
                center: { lat: stop.lat, lng: stop.lng },
                radius: stop.radius,
                strokeColor: '#2563eb',
                strokeOpacity: 0.4,
                strokeWeight: 1,
                fillColor: '#2563eb',
                fillOpacity: 0.06,
              }),
          )
      : [];
  }, [stops, showGeofences, ready]);

  /* The planned route and the actual trail. */
  useEffect(() => {
    if (!ready) return;

    const maps = window.google.maps;
    const map = mapRef.current;

    overlays.current.path?.setMap(null);
    overlays.current.trail?.setMap(null);

    overlays.current.path =
      path.length >= 2
        ? new maps.Polyline({
            map,
            path,
            strokeColor: '#2563eb',
            strokeOpacity: 0.55,
            strokeWeight: 4,
          })
        : null;

    overlays.current.trail =
      trail.length >= 2
        ? new maps.Polyline({
            map,
            path: trail,
            strokeColor: '#16a34a',
            strokeOpacity: 0.8,
            strokeWeight: 3,
          })
        : null;
  }, [path, trail, ready]);

  /* Fit once, then follow. */
  useEffect(() => {
    if (!ready || hasFitted.current) return;

    const maps = window.google.maps;
    const points = [...buses, ...stops, ...path].filter(
      (p) => Number.isFinite(p.lat) && Number.isFinite(p.lng),
    );

    if (points.length === 0) return;
    hasFitted.current = true;

    if (points.length === 1) {
      mapRef.current.setCenter(points[0]);
      mapRef.current.setZoom(15);
      return;
    }

    const bounds = new maps.LatLngBounds();
    for (const p of points) bounds.extend({ lat: p.lat, lng: p.lng });
    mapRef.current.fitBounds(bounds, 48);
  }, [buses, stops, path, ready]);

  /* Clicking the map places a pin — a campus, a home. */
  useEffect(() => {
    if (!ready || !onPick) return;

    const listener = mapRef.current.addListener('click', (event) => {
      onPick({ lat: event.latLng.lat(), lng: event.latLng.lng() });
    });

    return () => listener.remove();
  }, [ready, onPick]);

  /* The pin itself, kept in step with whatever has been chosen. */
  useEffect(() => {
    if (!ready) return undefined;

    if (!pin) return undefined;

    const marker = new window.google.maps.Marker({
      map: mapRef.current,
      position: { lat: pin.lat, lng: pin.lng },
      title: pin.label ?? 'Chosen point',
      zIndex: 999,
    });

    return () => marker.setMap(null);
  }, [pin, ready]);

  useEffect(() => {
    if (!ready || !followBusId) return;

    const bus = buses.find((b) => String(b.id) === String(followBusId));
    if (!bus) return;

    const map = mapRef.current;
    const position = new window.google.maps.LatLng(bus.lat, bus.lng);

    // Only intervene when the bus is leaving the view, and never more than
    // once every few seconds — a map that recentres on each tick is unreadable.
    if (map.getBounds()?.contains(position)) return;

    const now = Date.now();
    if (now - lastPan.current < 3000) return;
    lastPan.current = now;

    map.panTo(position);
  }, [buses, followBusId, ready]);

  if (error) {
    return (
      <Alert variant="warning" title="Map unavailable">
        {error} The rest of this page still works.
      </Alert>
    );
  }

  return <div ref={containerRef} className={className} />;
}

const infoContent = (bus) => `
  <div style="font:400 12px/1.4 ui-sans-serif,system-ui;min-width:140px">
    <strong style="font-size:13px">${bus.fleetNumber ?? ''}</strong><br/>
    ${healthLabel(bus.health)}${bus.speed != null ? ` · ${Math.round(bus.speed)} km/h` : ''}
    ${bus.ageSeconds != null ? `<br/><span style="color:#64748b">Updated ${bus.ageSeconds}s ago</span>` : ''}
  </div>`;

export default GoogleMapView;
