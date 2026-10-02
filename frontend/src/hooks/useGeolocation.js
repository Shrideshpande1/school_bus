/**
 * Device location.
 *
 * Used by the crew app for two things: stamping attendance events with where
 * they happened, and (from M5) reporting the bus position.
 *
 * It never throws and never blocks the UI. A denied permission or a weak fix is
 * reported as state, because a caretaker marking a child aboard must not be
 * stopped by a location problem — the child is already on the bus. The server
 * records what it is given and flags a poor fix rather than refusing it.
 */
import { useEffect, useRef, useState } from 'react';

const DEFAULT_OPTIONS = {
  enableHighAccuracy: true,
  // A stale fix is better than none while the bus is moving; 15s is about a
  // street's length at urban speed.
  maximumAge: 15_000,
  timeout: 20_000,
};

/**
 * @param {object} [params]
 * @param {boolean} [params.watch] follow the device, rather than taking one fix
 *
 * The remaining parameters are destructured into primitives rather than kept as
 * an options object, so the effect below can depend on them directly. An object
 * literal is a new value on every render, and depending on it would tear down
 * and restart the GPS watch continuously.
 */
export function useGeolocation({
  watch = true,
  enableHighAccuracy = DEFAULT_OPTIONS.enableHighAccuracy,
  maximumAge = DEFAULT_OPTIONS.maximumAge,
  timeout = DEFAULT_OPTIONS.timeout,
} = {}) {
  const [state, setState] = useState({
    coords: null,
    accuracy: null,
    speed: null,
    heading: null,
    timestamp: null,
    error: null,
    permission: 'unknown',
  });

  const watchId = useRef(null);

  useEffect(() => {
    if (!('geolocation' in navigator)) {
      setState((s) => ({ ...s, error: 'This device cannot report its location.', permission: 'unsupported' }));
      return undefined;
    }

    const onSuccess = (position) => {
      const { latitude, longitude, accuracy, speed, heading } = position.coords;
      setState({
        coords: { lat: latitude, lng: longitude },
        accuracy,
        // Metres per second from the browser; km/h is what people read.
        speed: speed === null ? null : speed * 3.6,
        heading,
        timestamp: position.timestamp,
        error: null,
        permission: 'granted',
      });
    };

    const onError = (error) => {
      const message =
        error.code === error.PERMISSION_DENIED
          ? 'Location permission is off. Turn it on so the school can see where the bus is.'
          : error.code === error.POSITION_UNAVAILABLE
            ? 'Cannot get a location fix right now.'
            : 'Location is taking too long.';

      setState((s) => ({
        ...s,
        error: message,
        permission: error.code === error.PERMISSION_DENIED ? 'denied' : s.permission,
      }));
    };

    const opts = { enableHighAccuracy, maximumAge, timeout };

    if (watch) {
      watchId.current = navigator.geolocation.watchPosition(onSuccess, onError, opts);
    } else {
      navigator.geolocation.getCurrentPosition(onSuccess, onError, opts);
    }

    return () => {
      if (watchId.current !== null) {
        navigator.geolocation.clearWatch(watchId.current);
        watchId.current = null;
      }
    };
  }, [watch, enableHighAccuracy, maximumAge, timeout]);

  return {
    ...state,
    /** Good enough to act on. Matches GPS_ACCURACY_THRESHOLD_METERS on the server. */
    isAccurate: state.accuracy !== null && state.accuracy <= 75,
    hasFix: state.coords !== null,
  };
}

export default useGeolocation;
