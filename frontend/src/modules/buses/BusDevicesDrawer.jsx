import { useCallback, useState } from 'react';
import { useDispatch } from 'react-redux';
import { formatDistanceToNow } from 'date-fns';
import { Plus, Smartphone, ShieldOff } from 'lucide-react';

import { devices as devicesApi } from '../../api/resources.js';
import { useRecord, useMutation } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { addToast } from '../../store/uiSlice.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  Drawer,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Select,
  StatusBadge,
} from '../../components/ui/index.js';

/**
 * The devices that may report a position for one bus.
 *
 * `POST /devices` and `/devices/:id/revoke` have existed since M3 and nothing
 * called them: a school could see which devices had gone quiet, on the Safety
 * screen, but could not enrol a new phone or cut off a lost one. A lost crew
 * phone is a device that can still publish GPS for a bus full of children, so
 * revoking it needed to be possible from the product rather than from curl.
 *
 * Scoped to a bus rather than a global list because that is the question being
 * asked — *what can speak for this vehicle* — and because `tracking/ping`
 * checks the device is registered **to that bus** before accepting a fix.
 */
export function BusDevicesDrawer({ bus, onClose }) {
  const dispatch = useDispatch();
  const { can } = usePermission();

  const [adding, setAdding] = useState(false);
  const [revoking, setRevoking] = useState(null);

  const fetcher = useCallback(() => devicesApi.list({ busId: bus._id, limit: 50 }), [bus._id]);
  const { data, loading, error, reload } = useRecord(fetcher, bus._id);

  const items = data?.data ?? data ?? [];

  const revoke = useMutation((reason) => devicesApi.revoke(revoking._id, reason));

  const confirmRevoke = async () => {
    const result = await revoke.run('Revoked from the bus record');
    if (result.ok) {
      dispatch(addToast({ message: `${revoking.label ?? 'Device'} revoked.`, variant: 'success' }));
      setRevoking(null);
      reload();
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Devices — ${bus.fleetNumber}`}
      description="What may report this bus's position"
      size="md"
      headerActions={
        can(P.DEVICE_REGISTER) &&
        !adding && (
          <Button size="sm" icon={Plus} onClick={() => setAdding(true)}>
            Register
          </Button>
        )
      }
    >
      {adding ? (
        <RegisterForm
          bus={bus}
          onCancel={() => setAdding(false)}
          onRegistered={() => {
            setAdding(false);
            reload();
          }}
        />
      ) : (
        <div className="space-y-3">
          {loading && <LoadingState label="Loading devices…" />}
          {error && <ErrorState error={error} onRetry={reload} />}

          {!loading && !error && items.length === 0 && (
            <EmptyState
              icon={Smartphone}
              title="No device registered"
              description="Until a phone or tracker is registered to this bus, nothing can report where it is — the bus will not appear on the live map."
              action={
                can(P.DEVICE_REGISTER) && (
                  <Button icon={Plus} onClick={() => setAdding(true)}>
                    Register a device
                  </Button>
                )
              }
            />
          )}

          {items.length > 0 && (
            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {items.map((device) => (
                <li key={device._id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-gray-900 dark:text-gray-100">
                      {device.label ?? 'Unnamed device'}
                    </p>
                    <p className="truncate font-mono text-xs text-gray-500 dark:text-gray-400">
                      {device.deviceId}
                    </p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {device.lastSeenAt
                        ? `Last reported ${formatDistanceToNow(new Date(device.lastSeenAt), { addSuffix: true })}`
                        : 'Has never reported'}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <Badge tone="idle">{device.deviceType ?? 'PHONE'}</Badge>
                    <StatusBadge status={device.status} />
                    {can(P.DEVICE_REVOKE) && device.status !== 'REVOKED' && (
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={ShieldOff}
                        aria-label={`Revoke ${device.label ?? device.deviceId}`}
                        onClick={() => setRevoking(device)}
                      >
                        Revoke
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {revoking && (
        <ConfirmDialog
          open
          title={`Revoke ${revoking.label ?? 'this device'}?`}
          confirmLabel="Revoke device"
          variant="danger"
          loading={revoke.loading}
          onClose={() => setRevoking(null)}
          onConfirm={confirmRevoke}
        >
          It will stop being able to report a position for {bus.fleetNumber} immediately. The
          record is kept — the positions it already reported are part of those trips' history.
        </ConfirmDialog>
      )}
    </Drawer>
  );
}

function RegisterForm({ bus, onCancel, onRegistered }) {
  const dispatch = useDispatch();
  const [form, setForm] = useState({ deviceId: '', label: '', deviceType: 'PHONE' });

  const save = useMutation(() => devicesApi.register({ busId: bus._id, ...form }));

  const submit = async (event) => {
    event.preventDefault();
    const result = await save.run();
    if (result.ok) {
      dispatch(addToast({ message: 'Device registered.', variant: 'success' }));
      onRegistered();
    }
  };

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {save.error && (
        <Alert variant="error" correlationId={save.error.correlationId}>
          {save.error.message}
        </Alert>
      )}

      <Input
        label="Device identifier"
        required
        hint="The installation id the crew app shows on its profile screen. At least 8 characters."
        value={form.deviceId}
        onChange={set('deviceId')}
        error={save.error?.fieldErrors?.deviceId}
      />

      <Input
        label="Label"
        hint="How the office refers to it — “Rahul's phone”, “Dash tracker”."
        value={form.label}
        onChange={set('label')}
      />

      <Select
        label="Type"
        value={form.deviceType}
        onChange={set('deviceType')}
        options={[
          { value: 'PHONE', label: 'Phone' },
          { value: 'TABLET', label: 'Tablet' },
          { value: 'GPS_TRACKER', label: 'Fitted GPS tracker' },
        ]}
      />

      <Alert variant="info" title="Registering does not grant access on its own">
        A fix is accepted only from a crew member who is on that bus's active trip. The device
        identifies the hardware; the person still has to be rostered.
      </Alert>

      <div className="flex justify-end gap-2">
        <Button variant="cancel" onClick={onCancel} disabled={save.loading}>
          Cancel
        </Button>
        <Button type="submit" loading={save.loading} disabled={form.deviceId.trim().length < 8}>
          Register device
        </Button>
      </div>
    </form>
  );
}

export default BusDevicesDrawer;
