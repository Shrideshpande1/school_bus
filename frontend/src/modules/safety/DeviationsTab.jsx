import { useCallback, useState } from 'react';
import { useDispatch } from 'react-redux';
import { format, formatDistanceToNow } from 'date-fns';
import { Check, Navigation, Route as RouteIcon } from 'lucide-react';

import { deviations as deviationsApi } from '../../api/resources.js';
import { useList, useMutation } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { addToast } from '../../store/uiSlice.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  Alert,
  Badge,
  ActionIcon,
  Button,
  DataTable,
  Drawer,
  NameCell,
  Textarea,
} from '../../components/ui/index.js';

/**
 * Route deviations — listed, explained and signed off.
 *
 * Detection has worked since M5 and this is the other half of
 * `docs/WORKFLOWS.md §4`: the operations dashboard could say "two buses off
 * route with no reason given" and clicking through led nowhere, because the
 * model had no route at all.
 *
 * The distinction the screen has to carry is between a deviation that is
 * *explained* and one that is *dealt with*. A caretaker saying "road closed"
 * does not close the matter — somebody in the office still has to agree, which
 * is why resolving is a separate permission and why an explained deviation is
 * still shown as open.
 */
const REASONS = [
  { value: 'TRAFFIC', label: 'Traffic' },
  { value: 'ROAD_CLOSED', label: 'Road closed' },
  { value: 'ACCIDENT', label: 'Accident ahead' },
  { value: 'POLICE_DIVERSION', label: 'Police diversion' },
  { value: 'WEATHER', label: 'Weather' },
  { value: 'VEHICLE_BREAKDOWN', label: 'Vehicle breakdown' },
  { value: 'STUDENT_EMERGENCY', label: 'Student emergency' },
  { value: 'MEDICAL_EMERGENCY', label: 'Medical emergency' },
  { value: 'WRONG_ROUTE', label: 'Wrong route taken' },
  { value: 'OTHER', label: 'Something else' },
];

const reasonLabel = (value) => REASONS.find((r) => r.value === value)?.label ?? value;

const STATUS_TONE = {
  DETECTED: 'danger',
  ACKNOWLEDGED: 'warn',
  AUTHORIZED: 'info',
  RESOLVED: 'ok',
};

const STATUS_LABEL = {
  DETECTED: 'No reason given',
  ACKNOWLEDGED: 'Seen',
  AUTHORIZED: 'Explained',
  RESOLVED: 'Resolved',
};

export function DeviationsTab({ tabBar }) {
  const { can } = usePermission();
  const [showResolved, setShowResolved] = useState('false');
  const [resolving, setResolving] = useState(null);

  const fetcher = useCallback(
    (query) =>
      deviationsApi.list({
        ...query,
        open: showResolved === 'false' ? 'true' : undefined,
      }),
    [showResolved],
  );

  const { items, meta, loading, error, isEmpty, setPage, reload } = useList(fetcher);

  const summary = meta?.total
    ? [
        {
          label: 'No reason given',
          value: items.filter((d) => d.status === 'DETECTED').length,
          tone: 'danger',
          icon: Navigation,
        },
        {
          label: 'Explained',
          value: items.filter((d) => d.status === 'AUTHORIZED').length,
          tone: 'info',
          icon: RouteIcon,
        },
        {
          label: 'Resolved',
          value: items.filter((d) => d.status === 'RESOLVED').length,
          tone: 'ok',
          icon: Check,
        },
      ]
    : undefined;

  const columns = [
    {
      key: 'bus',
      header: 'Bus',
      render: (d) => (
        <NameCell title={d.busId?.fleetNumber ?? 'Bus'} subtitle={d.routeId?.name} />
      ),
    },
    {
      key: 'when',
      header: 'Detected',
      render: (d) => (
        <span
          className="whitespace-nowrap text-sm text-gray-600 dark:text-gray-300"
          title={format(new Date(d.detectedAt), 'd MMM yyyy, HH:mm:ss')}
        >
          {formatDistanceToNow(new Date(d.detectedAt), { addSuffix: true })}
        </span>
      ),
    },
    {
      key: 'distance',
      header: 'Off route',
      align: 'right',
      render: (d) => (
        <span className="tabular-nums text-gray-800 dark:text-gray-200">
          {d.distanceFromRouteMeters} m
          <span className="ml-2 text-xs text-gray-500 dark:text-gray-400">
            for {Math.round((d.durationSeconds ?? 0) / 60)} min
          </span>
        </span>
      ),
    },
    {
      key: 'reason',
      header: 'Reason',
      render: (d) =>
        d.reason ? (
          <div className="min-w-0">
            <p className="truncate text-sm text-gray-900 dark:text-gray-100">
              {reasonLabel(d.reason)}
            </p>
            {d.reasonNote && (
              <p className="truncate text-xs text-gray-500 dark:text-gray-400" title={d.reasonNote}>
                {d.reasonNote}
              </p>
            )}
          </div>
        ) : (
          <span className="text-sm text-status-warn dark:text-status-warn-dk">
            Crew has not said
          </span>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (d) => <Badge tone={STATUS_TONE[d.status]}>{STATUS_LABEL[d.status]}</Badge>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      hideOnMobile: true,
      render: (d) =>
        can(P.ROUTE_DEVIATION_RESOLVE) &&
        d.status !== 'RESOLVED' && (
          <ActionIcon
            intent="approve"
            icon={Check}
            label={`Resolve the deviation on ${d.busId?.fleetNumber ?? 'this bus'}`}
            onClick={() => setResolving(d)}
          />
        ),
    },
  ];

  return (
    <div className="space-y-3">
      <DataTable
        {...tabBar}
        columns={columns}
        items={items}
        meta={meta}
        loading={loading}
        error={error}
        isEmpty={isEmpty}
        onPage={setPage}
        onRetry={reload}
        onRefresh={reload}
        refreshing={loading}
        summary={summary}
        emptyTitle={
          showResolved === 'false' ? 'No open deviations' : 'No deviations recorded'
        }
        emptyDescription="A deviation is raised when a bus is off its route far enough, long enough, with a GPS fix accurate enough to believe. One missed sample never raises one."
        filters={[
          {
            key: 'showResolved',
            label: 'Which deviations to show',
            value: showResolved,
            // Open-only is the working view; clearing returns to it rather
            // than to a list padded with everything already dealt with.
            defaultValue: 'false',
            onChange: setShowResolved,
            options: [
              { value: 'false', label: 'Open only' },
              { value: 'true', label: 'Including resolved' },
            ],
          },
        ]}
      />

      {resolving && (
        <ResolveDrawer
          deviation={resolving}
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

/**
 * Signing one off.
 *
 * The note is required by the server and by the form. "Resolved" with no
 * account of why is the same as an open event nobody will look at again, and
 * this is a safety record — `CLAUDE.md` keeps these rather than discarding
 * them, which is only worth doing if they say something.
 */
function ResolveDrawer({ deviation, onClose, onResolved }) {
  const dispatch = useDispatch();
  const [note, setNote] = useState('');

  const resolve = useMutation(() => deviationsApi.resolve(deviation._id, note));

  const submit = async () => {
    const result = await resolve.run();
    if (result.ok) {
      dispatch(addToast({ message: 'Deviation resolved.', variant: 'success' }));
      onResolved();
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Resolve — ${deviation.busId?.fleetNumber ?? 'bus'}`}
      description={deviation.routeId?.name}
      size="sm"
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={resolve.loading}>
            Cancel
          </Button>
          <Button onClick={submit} loading={resolve.loading} disabled={note.trim().length === 0}>
            Resolve
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {resolve.error && (
          <Alert variant="error" correlationId={resolve.error.correlationId}>
            {resolve.error.message}
          </Alert>
        )}

        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-gray-500 dark:text-gray-400">
              Detected
            </dt>
            <dd className="text-gray-900 dark:text-gray-100">
              {format(new Date(deviation.detectedAt), 'd MMM, HH:mm')}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-gray-500 dark:text-gray-400">
              Distance
            </dt>
            <dd className="tabular-nums text-gray-900 dark:text-gray-100">
              {deviation.distanceFromRouteMeters} m for{' '}
              {Math.round((deviation.durationSeconds ?? 0) / 60)} min
            </dd>
          </div>
        </dl>

        {deviation.reason ? (
          <Alert variant="info" title={`The crew said: ${reasonLabel(deviation.reason)}`}>
            {deviation.reasonNote ?? 'No further detail given.'}
          </Alert>
        ) : (
          <Alert variant="warning" title="The crew has given no reason">
            Resolving without one is recorded as such. If the bus is still out, ask them first.
          </Alert>
        )}

        <Textarea
          label="How it was dealt with"
          required
          rows={3}
          hint="Kept on the record and in the audit trail."
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
    </Drawer>
  );
}

export default DeviationsTab;
