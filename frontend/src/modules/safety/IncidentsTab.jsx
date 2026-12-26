import { useCallback, useState } from 'react';
import { useDispatch } from 'react-redux';
import { format, formatDistanceToNow } from 'date-fns';
import { Bus as BusIcon, Check, MessageSquare, TriangleAlert, Wrench } from 'lucide-react';

import { incidents as incidentsApi, buses as busesApi } from '../../api/resources.js';
import { useRecord, useMutation } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { addToast } from '../../store/uiSlice.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  Alert,
  Badge,
  ActionIcon,
  Button,
  Checkbox,
  DataTable,
  Drawer,
  Input,
  NameCell,
  Select,
  Textarea,
} from '../../components/ui/index.js';

/**
 * Vehicle incidents — the office's half of `WORKFLOWS.md §3`.
 *
 * The crew report; this is where somebody does something about it. Two
 * actions carry the screen and they are deliberately different weights:
 *
 *   **Send another bus** is the urgent one, and it is on the row rather than
 *   behind a detail view — a bus full of children on a hard shoulder is not
 *   a record to read, it is a thing to fix. It goes through the incident so
 *   the transfer carries the `incidentId` that explains it.
 *
 *   **Resolve** is the slow one, needs a note, and is a separate permission
 *   from reporting for the same reason a route deviation's sign-off is: an
 *   incident closed by whoever caused it is self-certifying.
 *
 * `Return to service` is a deliberate tick rather than a consequence of
 * resolving. An incident can be closed on paper while the bus is still in
 * the workshop, and a resolution that quietly re-enlists a broken vehicle is
 * how a trip gets scheduled onto it the next morning.
 */
const TYPE_LABEL = {
  VEHICLE_BREAKDOWN: 'Breakdown',
  ACCIDENT: 'Accident',
  MEDICAL: 'Medical',
  STUDENT_SAFETY: 'Student safety',
  SECURITY: 'Security',
  DELAY: 'Delay',
  OTHER: 'Other',
};

const STATUS_TONE = {
  OPEN: 'danger',
  ACKNOWLEDGED: 'warn',
  INVESTIGATING: 'info',
  RESOLVED: 'ok',
  CLOSED: 'idle',
};

const STATUS_LABEL = {
  OPEN: 'Open',
  ACKNOWLEDGED: 'Seen',
  INVESTIGATING: 'Being handled',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed',
};

export function IncidentsTab({ tabBar }) {
  const { can } = usePermission();
  const dispatch = useDispatch();

  const [showClosed, setShowClosed] = useState('false');
  const [resolving, setResolving] = useState(null);
  const [replacing, setReplacing] = useState(null);

  const fetcher = useCallback(
    () => incidentsApi.list(showClosed === 'false' ? { open: true } : {}),
    [showClosed],
  );

  const { data, loading, error, reload } = useRecord(fetcher, `incidents-${showClosed}`);

  const items = data ?? [];

  const acknowledge = useMutation((id) =>
    incidentsApi.setStatus(id, { status: 'ACKNOWLEDGED' }),
  );

  const run = async (mutation, id, message) => {
    const result = await mutation(id);
    dispatch(
      addToast(
        result.ok
          ? { message, variant: 'success' }
          : { message: result.error.message, variant: 'error' },
      ),
    );
    if (result.ok) reload();
  };

  const offRoad = items.filter((i) => i.vehicleOutOfService && i.isOpen !== false);

  const summary = items.length
    ? [
        {
          label: 'Open',
          value: items.filter((i) => i.status === 'OPEN').length,
          tone: 'danger',
          icon: TriangleAlert,
        },
        {
          label: 'Off the road',
          value: offRoad.length,
          tone: 'warn',
          icon: Wrench,
        },
        {
          label: 'Being handled',
          value: items.filter((i) => i.status === 'INVESTIGATING').length,
          tone: 'info',
          icon: BusIcon,
        },
      ]
    : undefined;

  const columns = [
    {
      key: 'bus',
      header: 'Bus',
      render: (i) => (
        <NameCell
          title={i.busId?.fleetNumber ?? 'Bus'}
          subtitle={TYPE_LABEL[i.type] ?? i.type}
        />
      ),
    },
    {
      key: 'what',
      header: 'What happened',
      render: (i) => (
        <div className="min-w-0">
          <p className="truncate text-sm text-gray-900 dark:text-gray-100" title={i.description}>
            {i.description}
          </p>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {i.reportedBy
              ? `${i.reportedBy.firstName ?? ''} ${i.reportedBy.lastName ?? ''}`.trim()
              : 'Reported'}
            {i.studentsOnboard > 0 &&
              ` · ${i.studentsOnboard} child${i.studentsOnboard === 1 ? '' : 'ren'} aboard`}
          </p>
        </div>
      ),
    },
    {
      key: 'when',
      header: 'Reported',
      render: (i) => (
        <span
          className="whitespace-nowrap text-sm text-gray-600 dark:text-gray-300"
          title={format(new Date(i.reportedAt), 'd MMM yyyy, HH:mm')}
        >
          {formatDistanceToNow(new Date(i.reportedAt), { addSuffix: true })}
        </span>
      ),
    },
    {
      key: 'replacement',
      header: 'Replacement',
      render: (i) =>
        i.replacementBusId ? (
          <span className="text-sm text-gray-800 dark:text-gray-200">
            {i.replacementBusId.fleetNumber ?? 'Sent'}
            {i.studentsTransferred > 0 && (
              <span className="ml-1 text-xs text-gray-500 dark:text-gray-400">
                · {i.studentsTransferred} moved
              </span>
            )}
          </span>
        ) : i.vehicleOutOfService ? (
          <span className="text-sm text-status-warn dark:text-status-warn-dk">None sent</span>
        ) : (
          <span className="text-sm text-gray-400">—</span>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (i) => <Badge tone={STATUS_TONE[i.status]}>{STATUS_LABEL[i.status]}</Badge>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      hideOnMobile: true,
      render: (i) => {
        const open = i.status !== 'RESOLVED' && i.status !== 'CLOSED';
        if (!open) return null;

        return (
          <span className="flex items-center justify-end gap-0.5">
            {can(P.INCIDENT_UPDATE) && i.status === 'OPEN' && (
              <ActionIcon
                intent="view"
                icon={MessageSquare}
                label={`Acknowledge the incident on ${i.busId?.fleetNumber ?? 'this bus'}`}
                onClick={() =>
                  run(acknowledge.run, i.publicId, `${i.publicId} acknowledged.`)
                }
              />
            )}

            {can(P.INCIDENT_UPDATE) && !i.replacementBusId && (
              <ActionIcon
                intent="edit"
                icon={BusIcon}
                label={`Send a replacement for ${i.busId?.fleetNumber ?? 'this bus'}`}
                onClick={() => setReplacing(i)}
              />
            )}

            {can(P.INCIDENT_RESOLVE) && (
              <ActionIcon
                intent="approve"
                icon={Check}
                label={`Resolve the incident on ${i.busId?.fleetNumber ?? 'this bus'}`}
                onClick={() => setResolving(i)}
              />
            )}
          </span>
        );
      },
    },
  ];

  return (
    <div className="space-y-3">
      {/*
        The one thing worth interrupting for: a vehicle off the road that
        nobody has replaced. A count is something you read; this is something
        you act on.
      */}
      {offRoad.filter((i) => !i.replacementBusId).length > 0 && (
        <Alert
          variant="error"
          title={`${offRoad.filter((i) => !i.replacementBusId).length} vehicle(s) off the road with no replacement sent`}
        >
          Send another bus from the row. The children keep their permanent seats — the
          replacement is temporary and expires.
        </Alert>
      )}

      <DataTable
        {...tabBar}
        columns={columns}
        items={items}
        loading={loading}
        error={error}
        isEmpty={!loading && items.length === 0}
        onRetry={reload}
        onRefresh={reload}
        refreshing={loading}
        summary={summary}
        emptyTitle={showClosed === 'false' ? 'No open incidents' : 'No incidents recorded'}
        emptyDescription="A crew member reports one from the bus. A breakdown also stops the trip and takes the vehicle out of service."
        filters={[
          {
            key: 'showClosed',
            label: 'Which incidents to show',
            value: showClosed,
            defaultValue: 'false',
            onChange: setShowClosed,
            options: [
              { value: 'false', label: 'Open only' },
              { value: 'true', label: 'Including resolved' },
            ],
          },
        ]}
      />

      {replacing && (
        <ReplacementDrawer
          incident={replacing}
          onClose={() => setReplacing(null)}
          onSent={() => {
            setReplacing(null);
            reload();
          }}
        />
      )}

      {resolving && (
        <ResolveDrawer
          incident={resolving}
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

/* -------------------------------------------------------------------------- */

/**
 * `WORKFLOWS.md §3` steps 4 and 5, from the incident rather than from a
 * transport screen that would not know why the bus was being swapped.
 */
function ReplacementDrawer({ incident, onClose, onSent }) {
  const dispatch = useDispatch();

  const [toBusId, setToBusId] = useState('');
  const [until, setUntil] = useState('');
  const [reason, setReason] = useState('');

  // 100 is the cap `paginationQuery` enforces; asking for more is a 422, and
  // a select that silently has no options is how that reads on screen.
  const fetchBuses = useCallback(() => busesApi.list({ limit: 100 }), []);
  const { data: busData } = useRecord(fetchBuses, 'buses-for-replacement');

  /*
   * `collection().list` unwraps to `{ data, meta }`, not to an array and not
   * to `{ items }` — the latter is what `useList` exposes, which is the easy
   * thing to assume here and is wrong.
   */
  const available = (busData?.data ?? []).filter(
    (b) =>
      String(b._id) !== String(incident.busId?._id ?? incident.busId) && b.status !== 'RETIRED',
  );

  const send = useMutation(() =>
    incidentsApi.sendReplacement(incident.publicId, {
      toBusId,
      until: until || undefined,
      reason: reason || undefined,
    }),
  );

  const submit = async () => {
    const result = await send.run();

    dispatch(
      addToast(
        result.ok
          ? {
              message: `Replacement sent. ${result.data.incident.studentsTransferred} child(ren) moved.`,
              variant: 'success',
            }
          : { message: result.error.message, variant: 'error' },
      ),
    );

    if (result.ok) onSent();
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Send a replacement for ${incident.busId?.fleetNumber ?? 'this bus'}`}
      description={incident.description}
    >
      <div className="space-y-4">
        <Alert variant="info">
          The children keep their permanent seats. This creates a temporary assignment
          alongside them, which expires — so when the original bus returns, nothing has to be
          put back.
        </Alert>

        <Select
          label="Replacement bus"
          required
          placeholder="Choose a vehicle"
          options={available.map((b) => ({
            value: String(b._id),
            label: `${b.fleetNumber}${b.capacity ? ` · ${b.capacity} seats` : ''}${
              b.status && b.status !== 'AVAILABLE' ? ` · ${b.status.toLowerCase()}` : ''
            }`,
          }))}
          value={toBusId}
          onChange={(e) => setToBusId(e.target.value)}
        />

        <Input
          label="Until"
          type="date"
          value={until}
          onChange={(e) => setUntil(e.target.value)}
          hint="Leave empty for the rest of today. The temporary assignment lapses by itself."
        />

        <Textarea
          label="Note"
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Anything the crew or the parents should be told"
        />

        <Button icon={BusIcon} onClick={submit} loading={send.loading} disabled={!toBusId}>
          Send it
        </Button>
      </div>
    </Drawer>
  );
}

/**
 * Signing one off.
 *
 * The note is required by the server and by the form, like a route
 * deviation's. "Resolved" with no account of what was done is a row that
 * answers nothing the next time the same bus does the same thing.
 */
function ResolveDrawer({ incident, onClose, onResolved }) {
  const dispatch = useDispatch();
  const [note, setNote] = useState('');
  const [returnToService, setReturnToService] = useState(false);

  const resolve = useMutation(() =>
    incidentsApi.resolve(incident.publicId, { note, returnToService }),
  );

  const submit = async () => {
    const result = await resolve.run();

    dispatch(
      addToast(
        result.ok
          ? { message: 'Incident resolved.', variant: 'success' }
          : { message: result.error.message, variant: 'error' },
      ),
    );

    if (result.ok) onResolved();
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Resolve the incident on ${incident.busId?.fleetNumber ?? 'this bus'}`}
      description={incident.description}
    >
      <div className="space-y-4">
        <Textarea
          label="What was done"
          required
          rows={4}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Recovered to the depot; fuel pump replaced and road-tested."
        />

        {incident.vehicleOutOfService && (
          <Checkbox
            label="Put the bus back into service"
            hint="Leave this off while it is still in the workshop. An incident can be closed on paper before the vehicle is ready, and a bus marked available is a bus a trip can be scheduled onto tomorrow."
            checked={returnToService}
            onChange={(e) => setReturnToService(e.target.checked)}
          />
        )}

        <Button icon={Check} onClick={submit} loading={resolve.loading} disabled={!note.trim()}>
          Resolve it
        </Button>
      </div>
    </Drawer>
  );
}

export default IncidentsTab;
