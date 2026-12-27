import { lazy, Suspense } from 'react';
import { LoadingState } from '../ui/index.js';
import { GOOGLE_MAPS_KEY } from './mapStyle.js';

/**
 * Map provider abstraction (ADR-015).
 *
 * Google Maps when `VITE_GOOGLE_MAPS_API_KEY` is set, Leaflet and OpenStreetMap
 * otherwise. The product has to be runnable and demonstrable without a billing
 * account, and a school evaluating it should not need to create one first.
 *
 * The important part is what this abstraction does *not* cover: tracking logic
 * never crosses it. Where the bus is, whether it is off route, how far it is
 * from a stop — all of that is decided by our backend and arrives as data. The
 * map provider draws markers and lines. Swapping it changes how the picture
 * looks, never what it means.
 *
 * Both implementations are lazy-loaded: Leaflet and the Google SDK are each
 * several hundred kilobytes, and most screens never show a map.
 */
const LeafletMapView = lazy(() => import('./LeafletMapView.jsx'));
const GoogleMapView = lazy(() => import('./GoogleMapView.jsx'));

/**
 * @param {object} props
 * @param {{lat:number,lng:number}} props.center
 * @param {number} [props.zoom]
 * @param {Array}  [props.buses]   [{ id, fleetNumber, lat, lng, heading, health }]
 * @param {Array}  [props.stops]   [{ id, name, lat, lng, sequence, radius }]
 * @param {Array}  [props.path]    [{ lat, lng }] the planned route
 * @param {Array}  [props.trail]   [{ lat, lng }] where the bus has actually been
 * @param {string} [props.followBusId] keep this bus centred as it moves
 * @param {{lat:number,lng:number}|null} [props.pin] a single placed point
 * @param {(point:{lat:number,lng:number}) => void} [props.onPick] clicking the
 *   map reports where — used by the address control to place that pin
 */
export function MapView(props) {
  const Impl = GOOGLE_MAPS_KEY ? GoogleMapView : LeafletMapView;

  return (
    <Suspense fallback={<LoadingState label="Loading map…" className="h-full" />}>
      <Impl {...props} apiKey={GOOGLE_MAPS_KEY} />
    </Suspense>
  );
}

export default MapView;
