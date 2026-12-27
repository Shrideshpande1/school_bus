import { useEffect, useMemo, useRef } from 'react';
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  Polyline,
  Circle,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

import { healthColour, healthLabel } from './mapStyle.js';

/**
 * Leaflet + OpenStreetMap.
 *
 * The no-key default (ADR-015), so the product runs without a Google billing
 * account. OSM's tile policy expects a identifiable usage pattern and
 * attribution, both of which are honoured below; a production deployment at
 * scale should move to Google or a paid tile host rather than leaning on the
 * community servers.
 */

/**
 * A bus marker.
 *
 * Built as a divIcon rather than an image so it can carry the fleet number and
 * rotate to the bus's heading. Colour alone never conveys state — the number is
 * always on the marker and the health is in the popup, because a parent
 * checking on their child should not have to distinguish amber from red.
 */
const busIcon = (fleetNumber, health, heading) =>
  L.divIcon({
    className: '',
    iconSize: [44, 44],
    iconAnchor: [22, 22],
    popupAnchor: [0, -20],
    html: `
      <div style="position:relative;width:44px;height:44px;">
        ${
          heading == null
            ? ''
            : `<div style="position:absolute;inset:0;transform:rotate(${heading}deg);">
                 <div style="position:absolute;top:-2px;left:50%;margin-left:-5px;width:0;height:0;
                             border-left:5px solid transparent;border-right:5px solid transparent;
                             border-bottom:8px solid ${healthColour(health)};"></div>
               </div>`
        }
        <div style="position:absolute;inset:6px;border-radius:9999px;background:${healthColour(health)};
                    color:#fff;display:flex;align-items:center;justify-content:center;
                    font:600 10px/1 ui-sans-serif,system-ui;box-shadow:0 1px 4px rgba(0,0,0,.35);
                    border:2px solid #fff;">
          ${String(fleetNumber ?? '').replace(/^BUS-?/i, '').slice(0, 4)}
        </div>
      </div>`,
  });

const stopIcon = (sequence) =>
  L.divIcon({
    className: '',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    html: `
      <div style="width:22px;height:22px;border-radius:9999px;background:#fff;border:2px solid #1d4ed8;
                  color:#1d4ed8;display:flex;align-items:center;justify-content:center;
                  font:600 10px/1 ui-sans-serif,system-ui;">${sequence ?? ''}</div>`,
  });

/**
 * The pin a person has dropped — a campus, a home.
 *
 * Deliberately unlike a stop or a bus: it is a thing being placed, not a
 * thing being tracked, and on a map that may hold both it has to be the one
 * your eye goes to.
 */
const pinIcon = L.divIcon({
  className: '',
  iconSize: [26, 26],
  iconAnchor: [13, 26],
  html: `
    <div style="width:26px;height:26px;">
      <div style="width:20px;height:20px;margin:0 auto;border-radius:9999px 9999px 2px 9999px;
                  transform:rotate(45deg);background:#b91c1c;border:2px solid #fff;
                  box-shadow:0 1px 3px rgba(0,0,0,.4);"></div>
    </div>`,
});

/**
 * Keep a followed bus in view.
 *
 * Pans rather than re-centring on every update: a map that jumps on each GPS
 * tick is unusable, and a parent trying to read the next stop would lose their
 * place. Only moves when the bus is actually drifting out of view.
 */
function FollowBus({ buses, followBusId }) {
  const map = useMap();
  const lastPan = useRef(0);

  useEffect(() => {
    if (!followBusId) return;

    const bus = buses.find((b) => String(b.id) === String(followBusId));
    if (!bus) return;

    const target = L.latLng(bus.lat, bus.lng);

    // Leave the user alone while they are looking at something else.
    if (map.getBounds().pad(-0.25).contains(target)) return;

    // And never fight them for control of the map.
    const now = Date.now();
    if (now - lastPan.current < 3000) return;
    lastPan.current = now;

    map.panTo(target, { animate: true, duration: 0.6 });
  }, [buses, followBusId, map]);

  return null;
}

/** Fit the view to everything there is to see, once. */
function FitToContent({ buses, stops, path }) {
  const map = useMap();
  const fitted = useRef(false);

  useEffect(() => {
    if (fitted.current) return;

    const points = [
      ...buses.map((b) => [b.lat, b.lng]),
      ...stops.map((s) => [s.lat, s.lng]),
      ...path.map((p) => [p.lat, p.lng]),
    ].filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng));

    if (points.length === 0) return;

    fitted.current = true;

    if (points.length === 1) {
      map.setView(points[0], 15);
      return;
    }
    map.fitBounds(L.latLngBounds(points).pad(0.15));
  }, [buses, stops, path, map]);

  return null;
}

/**
 * Turns a click into a point.
 *
 * A component rather than a prop on `MapContainer` because react-leaflet only
 * exposes map events through a hook, and the hook has to run inside the map's
 * own context.
 */
function PickOnClick({ onPick }) {
  useMapEvents({
    click: (event) => onPick({ lat: event.latlng.lat, lng: event.latlng.lng }),
  });

  return null;
}

export function LeafletMapView({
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
  const plannedPath = useMemo(() => path.map((p) => [p.lat, p.lng]), [path]);
  const actualTrail = useMemo(() => trail.map((p) => [p.lat, p.lng]), [trail]);

  return (
    <MapContainer
      center={[center.lat, center.lng]}
      zoom={zoom}
      scrollWheelZoom
      className={className}
      // Stops the map stealing the page scroll on a phone.
      tap={false}
    >
      <TileLayer
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        maxZoom={19}
      />

      {/* The planned route, drawn under everything else. */}
      {plannedPath.length >= 2 && (
        <Polyline positions={plannedPath} pathOptions={{ color: '#2563eb', weight: 4, opacity: 0.55 }} />
      )}

      {/* Where the bus has actually been — dashed, to read as a trace. */}
      {actualTrail.length >= 2 && (
        <Polyline
          positions={actualTrail}
          pathOptions={{ color: '#16a34a', weight: 3, opacity: 0.8, dashArray: '6 6' }}
        />
      )}

      {stops.map((stop) => (
        <div key={stop.id}>
          {showGeofences && stop.radius > 0 && (
            <Circle
              center={[stop.lat, stop.lng]}
              radius={stop.radius}
              pathOptions={{ color: '#2563eb', weight: 1, opacity: 0.4, fillOpacity: 0.06 }}
            />
          )}
          <Marker position={[stop.lat, stop.lng]} icon={stopIcon(stop.sequence)}>
            <Popup>
              <p className="font-medium">{stop.name}</p>
              {stop.arrivalTime && <p className="text-xs text-gray-500 dark:text-gray-400">Due {stop.arrivalTime}</p>}
            </Popup>
          </Marker>
        </div>
      ))}

      {buses
        .filter((b) => Number.isFinite(b.lat) && Number.isFinite(b.lng))
        .map((bus) => (
          <Marker
            key={bus.id}
            position={[bus.lat, bus.lng]}
            icon={busIcon(bus.fleetNumber, bus.health, bus.heading)}
          >
            <Popup>
              <p className="font-medium">{bus.fleetNumber}</p>
              <p className="text-xs">{healthLabel(bus.health)}</p>
              {bus.speed != null && <p className="text-xs">{Math.round(bus.speed)} km/h</p>}
              {bus.ageSeconds != null && (
                <p className="text-xs text-gray-500 dark:text-gray-400">Updated {bus.ageSeconds}s ago</p>
              )}
            </Popup>
          </Marker>
        ))}

      {pin && (
        <Marker position={[pin.lat, pin.lng]} icon={pinIcon}>
          <Popup>{pin.label ?? 'Chosen point'}</Popup>
        </Marker>
      )}

      {onPick && <PickOnClick onPick={onPick} />}

      <FitToContent buses={buses} stops={stops} path={path} />
      <FollowBus buses={buses} followBusId={followBusId} />
    </MapContainer>
  );
}

export default LeafletMapView;
