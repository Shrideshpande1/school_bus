import { useCallback, useEffect, useState } from 'react';
import { useDispatch } from 'react-redux';
import { Save } from 'lucide-react';

import { school as schoolApi } from '../../api/resources.js';
import { useRecord, useMutation } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { addToast } from '../../store/uiSlice.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  ErrorState,
  Input,
  LoadingState,
  PageHeader,
} from '../../components/ui/index.js';

/**
 * The school's own settings.
 *
 * Six of these change real behaviour — whether a vehicle check gates the start
 * of a trip, how long before a stop a parent is told, whether an override needs
 * an administrator, how long location history is kept. They have existed on the
 * model since M3 and were reachable only through the platform plane, which
 * needs `platform.cross_tenant`. So a school administrator held `school.update`
 * and had to ask a system admin to change their own checklist policy.
 *
 * Each one says what it does in plain terms, because "reconciliation override
 * requires admin" is a field name, not an explanation, and the person changing
 * it is deciding who may complete a trip with a child unaccounted for.
 *
 * `features` is absent: the flags are what a plan sells, and a school switching
 * on `advancedReports` for itself would be helping itself to it. The server
 * ignores them here too.
 */
export function SettingsPage() {
  const dispatch = useDispatch();
  const { can } = usePermission();
  const editable = can(P.SCHOOL_UPDATE);

  const fetcher = useCallback(() => schoolApi.get(), []);
  const { data, loading, error, reload } = useRecord(fetcher, 'school');

  const [form, setForm] = useState(null);

  useEffect(() => {
    if (data) {
      setForm({
        name: data.name ?? '',
        city: data.address?.city ?? '',
        timezone: data.timezone ?? '',
        primaryContactName: data.primaryContact?.name ?? '',
        primaryContactPhone: data.primaryContact?.phone ?? '',
        emergencyContactName: data.emergencyContact?.name ?? '',
        emergencyContactPhone: data.emergencyContact?.phone ?? '',
        ...data.settings,
      });
    }
  }, [data]);

  const save = useMutation(() =>
    schoolApi.update({
      name: form.name,
      timezone: form.timezone,
      address: { city: form.city },
      primaryContact: { name: form.primaryContactName, phone: form.primaryContactPhone },
      emergencyContact: { name: form.emergencyContactName, phone: form.emergencyContactPhone },
      settings: {
        requireVehicleChecklist: form.requireVehicleChecklist,
        notifyOnStopApproach: form.notifyOnStopApproach,
        stopApproachMinutes: Number(form.stopApproachMinutes),
        notifyParentsOnDeviation: form.notifyParentsOnDeviation,
        reconciliationOverrideRequiresAdmin: form.reconciliationOverrideRequiresAdmin,
        locationRetentionDays: Number(form.locationRetentionDays),
      },
    }),
  );

  const submit = async (event) => {
    event.preventDefault();
    const result = await save.run();
    if (result.ok) {
      dispatch(addToast({ message: 'Settings saved.', variant: 'success' }));
      reload();
    }
  };

  if (loading || !form) return <LoadingState label="Loading settings…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const set = (key) => (e) =>
    setForm((f) => ({
      ...f,
      [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value,
    }));

  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <PageHeader
        title="School settings"
        description={data.publicId}
        action={
          editable && (
            <Button type="submit" icon={Save} loading={save.loading}>
              Save changes
            </Button>
          )
        }
      />

      {save.error && (
        <Alert variant="error" correlationId={save.error.correlationId}>
          {save.error.message}
        </Alert>
      )}

      {!editable && (
        <Alert variant="info" title="You can read these but not change them">
          Changing a school's settings needs `school.update`. A transport manager runs
          operations; the configuration belongs to an administrator.
        </Alert>
      )}

      <div className="grid gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader title="School" />
          <CardBody className="space-y-4">
            <Input label="Name" value={form.name} onChange={set('name')} disabled={!editable} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="City" value={form.city} onChange={set('city')} disabled={!editable} />
              <Input
                label="Time zone"
                hint="Service dates and trip times are read in this zone."
                value={form.timezone}
                onChange={set('timezone')}
                disabled={!editable}
              />
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Contacts" description="Who the office and an emergency reach" />
          <CardBody className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Primary contact"
                value={form.primaryContactName}
                onChange={set('primaryContactName')}
                disabled={!editable}
              />
              <Input
                label="Phone"
                type="tel"
                value={form.primaryContactPhone}
                onChange={set('primaryContactPhone')}
                disabled={!editable}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Emergency contact"
                value={form.emergencyContactName}
                onChange={set('emergencyContactName')}
                disabled={!editable}
              />
              <Input
                label="Phone"
                type="tel"
                value={form.emergencyContactPhone}
                onChange={set('emergencyContactPhone')}
                disabled={!editable}
              />
            </div>
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Operations"
          description="These change what the product does, not how it looks"
        />
        <CardBody className="space-y-4">
          <Checkbox
            label="Require a vehicle check before a trip can start"
            hint="A driver cannot start a run until the checklist is submitted. Turning this off removes the gate."
            checked={form.requireVehicleChecklist}
            onChange={set('requireVehicleChecklist')}
            disabled={!editable}
          />

          <Checkbox
            label="An override needs an administrator"
            hint="A trip cannot be completed with a child still on board without one. This decides whether a transport manager may sign that off, or only an administrator."
            checked={form.reconciliationOverrideRequiresAdmin}
            onChange={set('reconciliationOverrideRequiresAdmin')}
            disabled={!editable}
          />

          <Checkbox
            label="Tell parents when the bus is approaching their stop"
            checked={form.notifyOnStopApproach}
            onChange={set('notifyOnStopApproach')}
            disabled={!editable}
          />

          <Checkbox
            label="Tell parents when a bus leaves its route"
            hint="Factual only — where the bus is, not why. The reason goes to the school."
            checked={form.notifyParentsOnDeviation}
            onChange={set('notifyParentsOnDeviation')}
            disabled={!editable}
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              type="number"
              label="Stop warning (minutes)"
              min={1}
              max={30}
              hint="How far ahead a parent is told. Between 1 and 30."
              value={form.stopApproachMinutes}
              onChange={set('stopApproachMinutes')}
              disabled={!editable}
            />
            <Input
              type="number"
              label="Keep location history (days)"
              min={1}
              max={365}
              hint="How long a bus's recorded positions are kept. Shorter is better for the children's privacy; longer helps investigate an old complaint."
              value={form.locationRetentionDays}
              onChange={set('locationRetentionDays')}
              disabled={!editable}
            />
          </div>
        </CardBody>
      </Card>
    </form>
  );
}

export default SettingsPage;
