import { useCallback, useState } from 'react';
import { formatDistanceToNow, format } from 'date-fns';
import {
  Activity,
  AlertTriangle,
  CarFront,
  CheckCircle2,
  Clock,
  MapPin,
  ShieldAlert,
  ShieldCheck,
  Siren,
  Users,
} from 'lucide-react';

import { api, unwrap } from '../../api/client.js';
import { useRecord, useMutation } from '../../hooks/useResource.js';
import { useLiveNotifications } from '../../hooks/useLiveNotifications.js';
import { usePermission } from '../../hooks/useAuth.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { DeviationsTab } from './DeviationsTab.jsx';
import { IncidentsTab } from './IncidentsTab.jsx';

/** Three faces of the same question: what needs somebody's attention. */
const TABS = [
  { value: 'emergencies', label: 'Emergencies' },
  { value: 'incidents', label: 'Incidents' },
  { value: 'deviations', label: 'Route deviations' },
];
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  ErrorState,
  LoadingState,
  Drawer,
  ListCard,
  ListSummary,
  ListToolbar,
  Textarea,
} from '../../components/ui/index.js';

/**
 * Safety.
 *
 * The screen an operations desk turns to when something has gone wrong, so it
 * is ordered by urgency rather than by time: open emergencies first and
 * unmissable, then unexplained route deviations, then everything settled.
 *
 * A quiet day shows almost nothing. That is deliberate — a safety dashboard
 * that always has items on it stops being read.
 */
const TYPE_META = {
  MEDICAL: { label: 'Medical emergency', icon: Activity },
  ACCIDENT: { label: 'Road accident', icon: CarFront },
  STUDENT_SAFETY: { label: 'Student safety', icon: Users },
  VEHICLE: { label: 'Vehicle emergency', icon: AlertTriangle },
  SECURITY: { label: 'Security concern', icon: ShieldAlert },
  OTHER: { label: 'Emergency', icon: Siren },
};

export function SafetyPage() {
  const { can } = usePermission();
  const [resolving, setResolving] = useState(null);
  const [tab, setTab] = useState('emergencies');

  const fetchSafety = useCallback(async () => {
    const [emergencies, offlineDevices] = await Promise.all([
      api.get('/emergencies', { params: { limit: 50 } }).then(unwrap),
      api.get('/tracking/devices/offline').then(unwrap).catch(() => []),
    ]);
    return { emergencies, offlineDevices };
  }, []);

  const { data, loading, error, reload } = useRecord(fetchSafety, 'safety');

  /** A new emergency arrives as a notification; refresh rather than wait. */
  useLiveNotifications({ onNotification: reload });

  const acknowledge = useMutation((id) => api.post(`/emergencies/${id}/acknowledge`, {}));

  if (loading) return <LoadingState label="Loading safety status…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const emergencies = data?.emergencies ?? [];
  const open = emergencies.filter((e) => !['RESOLVED', 'CLOSED'].includes(e.status));
  const settled = emergencies.filter((e) => ['RESOLVED', 'CLOSED'].includes(e.status));
  const offline = data?.offlineDevices ?? [];

  /** Handed to whichever list is showing, so the strip sits on its own box. */
  const tabBar = {
    tabs: TABS,
    activeTab: tab,
    onTabChange: setTab,
    tabsLabel: 'Safety',
    panelId: 'safety-panel',
  };

  if (tab === 'deviations' || tab === 'incidents') {
    return (
      <div className="space-y-3">
        <div id="safety-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={-1}>
          {tab === 'deviations' ? (
            <DeviationsTab tabBar={tabBar} />
          ) : (
            <IncidentsTab tabBar={tabBar} />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/*
        The one thing this page exists for. Above the list, because a count is
        something you read and an open emergency is something you act on.
      */}
      {open.length > 0 && (
        <Alert variant="error" title={`${open.length} open emergency${open.length === 1 ? '' : ' events'}`}>
          Acknowledge each one so the crew knows the school has seen it.
        </Alert>
      )}

      {/*
        Not a `DataTable` — these rows carry their own controls and do not
        paginate — but the same box, so it reads as the other lists do.
      */}
      <div id="safety-panel" role="tabpanel" aria-labelledby="tab-emergencies" tabIndex={-1}>
        <ListCard>
          <ListToolbar {...tabBar} onRefresh={reload} refreshing={loading} />
          <ListSummary
            summary={[
              { label: 'Open', value: open.length, tone: 'danger', icon: Siren },
              { label: 'Devices offline', value: offline.length, tone: 'warn', icon: Activity },
              { label: 'Resolved today', value: resolvedToday(settled), tone: 'ok', icon: CheckCircle2 },
              { label: 'Recorded', value: emergencies.length, tone: 'idle' },
            ]}
          />

          {emergencies.length === 0 ? (
            <EmptyState
              icon={ShieldCheck}
              title="Nothing has been raised"
              description="Emergencies raised by a driver or caretaker appear here the moment they happen."
            />
          ) : (
            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {[...open, ...settled].map((emergency) => (
                <EmergencyRow
                  key={emergency.publicId}
                  emergency={emergency}
                  canResolve={can(P.EMERGENCY_RESOLVE)}
                  acknowledging={acknowledge.loading}
                  onAcknowledge={async () => {
                    await acknowledge.run(emergency.publicId);
                    reload();
                  }}
                  onResolve={() => setResolving(emergency)}
                />
              ))}
            </ul>
          )}
        </ListCard>
      </div>

      {offline.length > 0 && (
        <Card>
          <CardHeader
            title="Devices not reporting"
            description="A bus with no device is a bus the school cannot see."
          />
          <CardBody className="p-0">
            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {offline.map((device) => (
                <li key={device._id} className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-gray-900 dark:text-gray-100">
                      {device.busId?.fleetNumber ?? 'Unassigned'}
                    </p>
                    <p className="truncate text-xs text-gray-500 dark:text-gray-400">{device.label ?? device.deviceId}</p>
                  </div>
                  <Badge tone="warn">
                    {device.lastSeenAt
                      ? `Last seen ${formatDistanceToNow(new Date(device.lastSeenAt), { addSuffix: true })}`
                      : 'Never reported'}
                  </Badge>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}

      {resolving && (
        <ResolveModal
          emergency={resolving}
          onClose={() => setResolving(null)}
          onResolved={() => {
            setResolving(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

function EmergencyRow({ emergency, canResolve, acknowledging, onAcknowledge, onResolve }) {
  const meta = TYPE_META[emergency.type] ?? TYPE_META.OTHER;
  const isOpen = !['RESOLVED', 'CLOSED'].includes(emergency.status);

  return (
    <li className={`px-4 py-4 ${isOpen ? 'bg-status-danger-bg/40' : ''}`}>
      <div className="flex items-start gap-3">
        <span
          className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full ${
            isOpen ? 'bg-status-danger text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400'
          }`}
        >
          <meta.icon className="size-5" aria-hidden="true" />
        </span>

        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold text-gray-900 dark:text-gray-100">{meta.label}</p>
            <Badge tone={isOpen ? 'danger' : 'idle'} dot>
              {emergency.status.toLowerCase()}
            </Badge>
            <span className="font-mono text-xs text-gray-400 dark:text-gray-500">{emergency.publicId}</span>
          </div>

          <p className="text-sm text-gray-700 dark:text-gray-300">
            {emergency.busId?.fleetNumber ?? 'Unknown bus'}
            {emergency.studentsOnboard > 0 && (
              <>
                {' · '}
                <strong>{emergency.studentsOnboard}</strong> student
                {emergency.studentsOnboard === 1 ? '' : 's'} on board
              </>
            )}
          </p>

          {emergency.description && <p className="text-sm text-gray-600 dark:text-gray-300">{emergency.description}</p>}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
            <span className="inline-flex items-center gap-1">
              <Clock className="size-3" aria-hidden="true" />
              {formatDistanceToNow(new Date(emergency.raisedAt), { addSuffix: true })}
            </span>
            <span>
              Raised by{' '}
              {emergency.triggeredBy
                ? `${emergency.triggeredBy.firstName} ${emergency.triggeredBy.lastName ?? ''}`.trim()
                : 'crew'}
            </span>
            {emergency.location?.coordinates && (
              <a
                href={`https://www.openstreetmap.org/?mlat=${emergency.location.coordinates[1]}&mlon=${emergency.location.coordinates[0]}#map=17/${emergency.location.coordinates[1]}/${emergency.location.coordinates[0]}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 underline"
              >
                <MapPin className="size-3" aria-hidden="true" />
                Where it happened
              </a>
            )}
          </div>

          {emergency.resolutionNote && (
            <p className="mt-1 rounded-lg bg-gray-50 dark:bg-gray-800 px-3 py-2 text-sm text-gray-600 dark:text-gray-300">
              <CheckCircle2 className="mr-1 inline size-3.5 text-status-ok" aria-hidden="true" />
              {emergency.resolutionNote}
            </p>
          )}
        </div>

        {isOpen && (
          <div className="flex shrink-0 flex-col gap-2">
            {emergency.status === 'OPEN' && (
              <Button size="sm" variant="secondary" loading={acknowledging} onClick={onAcknowledge}>
                Acknowledge
              </Button>
            )}
            {canResolve && (
              <Button size="sm" onClick={onResolve}>
                Resolve
              </Button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

/**
 * Resolving requires a note.
 *
 * The server enforces it too. An emergency closed without anybody recording how
 * is indistinguishable, months later, from one that was simply dismissed.
 */
function ResolveModal({ emergency, onClose, onResolved }) {
  const [note, setNote] = useState('');

  const resolve = useMutation(() =>
    api.post(`/emergencies/${emergency.publicId}/resolve`, { note: note.trim() }),
  );

  return (
    <Drawer
      open
      onClose={onClose}
      title="Resolve this emergency"
      description="What happened, and how was it handled? This is kept permanently."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={resolve.loading}>
            Cancel
          </Button>
          <Button
            loading={resolve.loading}
            disabled={!note.trim()}
            onClick={async () => {
              const result = await resolve.run();
              if (result.ok) onResolved();
            }}
          >
            Resolve
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {resolve.error && <Alert variant="error">{resolve.error.message}</Alert>}

        <Textarea
          label="What happened"
          required
          rows={4}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. Child felt unwell, parent collected them at Latur Market, trip continued."
        />
      </div>
    </Drawer>
  );
}

const resolvedToday = (settled) => {
  const today = format(new Date(), 'yyyy-MM-dd');
  return settled.filter((e) => e.resolvedAt && format(new Date(e.resolvedAt), 'yyyy-MM-dd') === today)
    .length;
};

export default SafetyPage;
