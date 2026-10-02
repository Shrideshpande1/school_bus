import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  CarFront,
  CheckCircle2,
  Phone,
  ShieldAlert,
  Siren,
  Users,
} from 'lucide-react';

import { api, unwrap } from '../../api/client.js';
import { useRecord, useMutation } from '../../hooks/useResource.js';
import { useGeolocation } from '../../hooks/useGeolocation.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  LoadingState,
  PageHeader,
  Textarea,
} from '../../components/ui/index.js';

/**
 * The emergency screen.
 *
 * Designed for someone whose hands are shaking. Six buttons, each the full
 * width of a phone and tall enough to hit without aiming; no confirmation
 * dialog; no required text. One tap sends the type and the location, and the
 * school knows.
 *
 * The description box appears *after* the alert has gone, not before. Making a
 * crew member type before anyone is told would trade the only thing that
 * matters here — speed — for detail the school can ask for in a moment.
 */
const TYPES = [
  { value: 'MEDICAL', label: 'Medical emergency', hint: 'Someone is hurt or unwell', icon: Activity },
  { value: 'ACCIDENT', label: 'Road accident', hint: 'Collision or vehicle damage', icon: CarFront },
  { value: 'STUDENT_SAFETY', label: 'Student safety', hint: 'A child is missing or at risk', icon: Users },
  { value: 'VEHICLE', label: 'Vehicle emergency', hint: 'Fire, smoke or breakdown', icon: AlertTriangle },
  { value: 'SECURITY', label: 'Security concern', hint: 'Threat or unauthorised person', icon: ShieldAlert },
  { value: 'OTHER', label: 'Something else', hint: 'Anything urgent', icon: Siren },
];

export function CrewEmergencyPage() {
  const navigate = useNavigate();
  const position = useGeolocation();

  const [raised, setRaised] = useState(null);
  const [description, setDescription] = useState('');

  const fetchTrip = useCallback(async () => {
    const trips = unwrap(await api.get('/trips/mine'));
    return trips.find((t) => !['COMPLETED', 'CANCELLED'].includes(t.status)) ?? null;
  }, []);

  const { data: trip, loading } = useRecord(fetchTrip, 'crew-emergency');

  const raise = useMutation((type) =>
    api
      .post('/emergencies', {
        type,
        // A last-known position beats none; the school needs somewhere to go.
        location: position.coords ?? { lat: 0, lng: 0 },
        locationAccuracy: position.accuracy ?? undefined,
        tripId: trip?._id,
      })
      .then(unwrap),
  );

  const addDetail = useMutation((note) =>
    api.post(`/emergencies/${raised.emergency.publicId}/updates`, { note }),
  );

  const onRaise = async (type) => {
    const result = await raise.run(type);
    if (result.ok) setRaised(result.data);
  };

  if (loading) return <LoadingState label="Loading…" />;

  /* ---------------------------------------------------------------------- */
  /* After it has gone                                                      */
  /* ---------------------------------------------------------------------- */

  if (raised) {
    return (
      <div className="space-y-4">
        <Card className="border-2 border-status-danger">
          <CardBody className="space-y-3 text-center">
            <CheckCircle2 className="mx-auto size-12 text-status-ok" aria-hidden="true" />
            <div>
              <h1 className="text-lg font-semibold text-gray-900 dark:text-gray-100">The school has been alerted</h1>
              <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                {raised.bus?.fleetNumber ?? 'Your bus'}
                {raised.studentsOnboard > 0 && ` · ${raised.studentsOnboard} student(s) on board`}
              </p>
            </div>
            <Badge tone="danger" dot>
              {raised.emergency.publicId}
            </Badge>
          </CardBody>
        </Card>

        <Alert variant="warning" title="Keep everyone safe">
          Stay with the children. The school is responding and will contact you.
        </Alert>

        {/* Asked for only now that the alert is already out. */}
        <Card>
          <CardBody className="space-y-3">
            <Textarea
              label="Anything the school should know"
              hint="Optional. Send as much or as little as you can."
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <Button
              size="crew"
              variant="secondary"
              loading={addDetail.loading}
              disabled={!description.trim()}
              onClick={async () => {
                const result = await addDetail.run(description.trim());
                if (result.ok) setDescription('');
              }}
            >
              Send to the school
            </Button>
          </CardBody>
        </Card>

        <Button size="crew" variant="secondary" onClick={() => navigate('/crew')}>
          Back to the trip
        </Button>
      </div>
    );
  }

  /* ---------------------------------------------------------------------- */
  /* Before                                                                 */
  /* ---------------------------------------------------------------------- */

  return (
    <div className="space-y-4">
      <PageHeader title="Emergency" description="Tap what is happening. The school is told at once." />

      {raise.error && (
        <Alert variant="error" title="Could not send">
          {raise.error.message} Call the school directly.
        </Alert>
      )}

      {!position.hasFix && (
        <Alert variant="warning" title="No GPS fix yet">
          You can still raise an alert — the school will know which bus, just not exactly where.
        </Alert>
      )}

      <ul className="space-y-2">
        {TYPES.map((type) => (
          <li key={type.value}>
            <button
              type="button"
              disabled={raise.loading}
              onClick={() => onRaise(type.value)}
              className="flex min-h-16 w-full items-center gap-3 rounded-card bg-status-danger px-4 py-3 text-left text-white shadow-sm transition-colors active:bg-red-800 disabled:opacity-60"
            >
              <type.icon className="size-6 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{type.label}</span>
                <span className="block text-sm text-red-100">{type.hint}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>

      {/*
        A direct line, in case the alert itself cannot get through. An
        emergency screen that only works with a connection is not an emergency
        screen.
      */}
      <Card>
        <CardBody>
          <a
            href="tel:+912382000000"
            className="flex min-h-14 items-center justify-center gap-2 rounded-lg bg-gray-900 px-4 font-medium text-white"
          >
            <Phone className="size-5" aria-hidden="true" />
            Call the school office
          </a>
        </CardBody>
      </Card>

      <Button variant="ghost" size="crew" onClick={() => navigate('/crew')}>
        Cancel
      </Button>
    </div>
  );
}

export default CrewEmergencyPage;
