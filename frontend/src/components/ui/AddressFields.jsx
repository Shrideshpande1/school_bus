import { useState } from 'react';
import { MapPin, Crosshair } from 'lucide-react';

import { MapView } from '../map/MapView.jsx';
import { Button } from './Button.jsx';
import { Input } from './Field.jsx';
import { Alert } from './Feedback.jsx';

/**
 * An address, and the point on the map it means.
 *
 * Both halves, in one control, because they are one fact. The words are what
 * a driver is told; the point is what the software can measure — which stop
 * is nearest this child, where a run ends, is this family two streets from
 * the kerb they were assigned to. An address with no point is a note nobody
 * can act on, and a point with no address is a dot nobody can find.
 *
 * The pin is placed by clicking the map. That is deliberately the primary
 * gesture rather than a fallback: a geocoder is good at "42 MG Road" and
 * hopeless at "third lane behind the temple", and this product is built for
 * places where the second kind is normal. When the server has a geocoding key
 * it fills the point in from the text on save, and a pin placed here is never
 * overwritten by it.
 */
export function AddressFields({
  value,
  onChange,
  disabled = false,
  /** Where to centre a map that has nothing on it yet — usually the school. */
  fallbackCentre = { lat: 18.4088, lng: 76.5604 },
  label = 'Address',
  hint,
  /** A control beside the hint, e.g. "Copy from parent". */
  action = null,
}) {
  const [showMap, setShowMap] = useState(Boolean(value?.location));

  const set = (field) => (event) => onChange({ ...value, [field]: event.target.value });

  const pin = value?.location ?? null;
  const centre = pin ?? fallbackCentre;

  return (
    <fieldset className="space-y-3 rounded border border-gray-200 p-3 dark:border-gray-700">
      <legend className="px-1 text-sm font-medium text-gray-700 dark:text-gray-200">{label}</legend>

      {(hint || action) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {hint && <p className="text-xs text-gray-500 dark:text-gray-400">{hint}</p>}
          {action}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          label="House / building"
          value={value?.line1 ?? ''}
          onChange={set('line1')}
          disabled={disabled}
          className="sm:col-span-2"
        />
        <Input label="Street" value={value?.line2 ?? ''} onChange={set('line2')} disabled={disabled} />
        <Input
          label="Area"
          hint="The locality a driver would recognise"
          value={value?.area ?? ''}
          onChange={set('area')}
          disabled={disabled}
        />
        <Input
          label="Landmark"
          hint="Often the only thing that actually finds a house"
          value={value?.landmark ?? ''}
          onChange={set('landmark')}
          disabled={disabled}
          className="sm:col-span-2"
        />
        <Input label="City" value={value?.city ?? ''} onChange={set('city')} disabled={disabled} />
        <Input label="District" value={value?.district ?? ''} onChange={set('district')} disabled={disabled} />
        <Input label="State" value={value?.state ?? ''} onChange={set('state')} disabled={disabled} />
        <Input
          label="PIN code"
          value={value?.postalCode ?? ''}
          onChange={set('postalCode')}
          disabled={disabled}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="secondary"
          icon={MapPin}
          onClick={() => setShowMap((open) => !open)}
          disabled={disabled}
        >
          {pin ? 'Move the pin' : 'Place on the map'}
        </Button>

        {pin ? (
          <span className="text-xs text-gray-500 dark:text-gray-400">
            {pin.lat.toFixed(5)}, {pin.lng.toFixed(5)}
            {value?.locationSource === 'GEOCODED' && ' · found from the address'}
          </span>
        ) : (
          <span className="text-xs text-gray-500 dark:text-gray-400">
            No point yet. Nothing can be measured from this address until there is one.
          </span>
        )}

        {pin && !disabled && (
          <button
            type="button"
            className="text-xs underline"
            onClick={() => onChange({ ...value, location: null, locationSource: undefined })}
          >
            Clear the pin
          </button>
        )}
      </div>

      {showMap && (
        <div className="space-y-2">
          <Alert variant="info" title="Click the map where the gate is">
            Drop the pin on the spot a bus actually stops at, not the middle of the street.
          </Alert>

          <div className="h-72 overflow-hidden rounded border border-gray-200 dark:border-gray-700">
            <MapView
              center={centre}
              zoom={pin ? 17 : 13}
              pin={pin ? { ...pin, label: 'Chosen point' } : null}
              onPick={
                disabled
                  ? undefined
                  : (point) => onChange({ ...value, location: point, locationSource: 'MANUAL' })
              }
            />
          </div>

          {'geolocation' in navigator && !disabled && (
            <Button
              size="sm"
              variant="secondary"
              icon={Crosshair}
              onClick={() =>
                navigator.geolocation.getCurrentPosition((position) =>
                  onChange({
                    ...value,
                    location: {
                      lat: position.coords.latitude,
                      lng: position.coords.longitude,
                    },
                    locationSource: 'MANUAL',
                  }),
                )
              }
            >
              Use where I am standing
            </Button>
          )}
        </div>
      )}
    </fieldset>
  );
}

export default AddressFields;
