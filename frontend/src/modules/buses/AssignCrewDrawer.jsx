import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useDispatch } from 'react-redux';

import {
  buses as busesApi,
  drivers as driversApi,
  caretakers as caretakersApi,
} from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import { Alert, Button, Drawer, Select } from '../../components/ui/index.js';

/**
 * Who usually drives this bus, and who usually rides with the children.
 *
 * These two fields existed on the model and in the API from the beginning, and
 * until now no screen in the product could set them — so the organisation chart
 * reported "No driver assigned" on a bus with no way to answer it.
 *
 * It is a crew drawer rather than two more fields on `BusFormModal` because
 * swapping a driver is a weekly job and editing a vehicle's chassis number is
 * not. Making someone open a nine-field form to change one select is how that
 * form comes to be edited by accident.
 *
 * This sets the bus's *usual* crew, not who ran a particular trip — a trip
 * carries its own `driverId` and `caretakerId`, so changing the default here
 * never rewrites what happened yesterday.
 */

/**
 * Crew, with their employer named and this bus's own firm first.
 *
 * Nothing is hidden: the API accepts any of the school's crew on any bus
 * (`fleetValidators.js:64`), and a school covering a contractor's route with
 * its own driver is ordinary. But a list of forty names where the dozen that
 * belong to this contractor are scattered through it is a list nobody can use,
 * so they are sorted to the top and every name says who employs it.
 */
const crewOptions = (people, contractorId, contractorName) => {
  const ownEmployer = (person) =>
    contractorId && String(person.contractorId ?? '') === String(contractorId);

  const employer = (person) => {
    if (ownEmployer(person)) return contractorName ?? 'This contractor';
    if (person.contractorId) return 'Another contractor';
    return 'School';
  };

  return [...people]
    .sort((a, b) => Number(ownEmployer(b)) - Number(ownEmployer(a)))
    .map((person) => ({
      value: person._id,
      label: `${`${person.firstName ?? ''} ${person.lastName ?? ''}`.trim()} · ${employer(person)}`,
    }));
};

export function AssignCrewDrawer({ bus, onClose, onSaved }) {
  const dispatch = useDispatch();
  const [driverOptions, setDriverOptions] = useState([]);
  const [caretakerOptions, setCaretakerOptions] = useState([]);

  /*
   * The bus may arrive with these populated (`GET /buses/:id` populates them)
   * or as bare ids from a list. Read both shapes, the way `BusFormModal` does.
   */
  const idOf = (value) => value?._id ?? value ?? '';

  const { register, handleSubmit, setError, watch, formState: { errors } } = useForm({
    defaultValues: {
      crewMode: bus?.crewMode ?? 'DRIVER_AND_CARETAKER',
      defaultDriverId: idOf(bus?.defaultDriverId),
      defaultCaretakerId: idOf(bus?.defaultCaretakerId),
    },
  });

  const driverOnly = watch('crewMode') === 'DRIVER_ONLY';

  const contractorId = idOf(bus?.contractorId);
  const contractorName = bus?.contractorId?.name;

  useEffect(() => {
    // Both rosters are small, and only active crew can be given a bus.
    driversApi
      .list({ limit: 100, isActive: 'true' })
      .then(({ data }) => setDriverOptions(crewOptions(data, contractorId, contractorName)))
      .catch(() => setDriverOptions([]));

    caretakersApi
      .list({ limit: 100, isActive: 'true' })
      .then(({ data }) => setCaretakerOptions(crewOptions(data, contractorId, contractorName)))
      .catch(() => setCaretakerOptions([]));
  }, [contractorId, contractorName]);

  const save = useMutation((values) =>
    busesApi.update(bus._id, {
      crewMode: values.crewMode,
      // Explicit null clears the field; an empty string would fail as an id.
      defaultDriverId: values.defaultDriverId || null,
      /*
       * Cleared in the same request when the bus becomes a one-person vehicle.
       * The server refuses a driver-only bus that still names a caretaker, and
       * it is this form that put the caretaker there — making the user go and
       * clear it themselves first would be asking them to undo something they
       * cannot see.
       */
      defaultCaretakerId: values.crewMode === 'DRIVER_ONLY' ? null : values.defaultCaretakerId || null,
    }),
  );

  const onSubmit = async (values) => {
    const result = await save.run(values);

    if (result.ok) {
      dispatch(addToast({ message: `Crew updated for ${bus.fleetNumber}.`, variant: 'success' }));
      onSaved();
      return;
    }

    for (const [field, message] of Object.entries(result.error.fieldErrors ?? {})) {
      setError(field, { message });
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Crew for ${bus.fleetNumber}`}
      description="Who usually runs this bus. A trip records its own crew."
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={handleSubmit(onSubmit)} loading={save.loading}>
            Save crew
          </Button>
        </>
      }
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {save.error && !save.error.fieldErrors && (
          <Alert variant="error" correlationId={save.error.correlationId}>
            {save.error.message}
          </Alert>
        )}

        <Select
          label="Crew on this vehicle"
          hint={
            driverOnly
              ? 'A minivan or small bus with no second crew member. The driver records attendance on this bus.'
              : 'The caretaker owns the student manifest; the driver cannot record attendance.'
          }
          options={[
            { value: 'DRIVER_AND_CARETAKER', label: 'Driver and caretaker' },
            { value: 'DRIVER_ONLY', label: 'Driver only — no caretaker' },
          ]}
          error={errors.crewMode?.message}
          {...register('crewMode')}
        />

        <Select
          label="Driver"
          placeholder="No driver assigned"
          hint={driverOnly ? 'Required: nobody else can record attendance on this bus.' : undefined}
          options={driverOptions}
          error={errors.defaultDriverId?.message}
          {...register('defaultDriverId')}
        />

        {/*
          * Hidden rather than disabled on a driver-only bus. A greyed-out
          * select still reads as "a caretaker belongs here and you may not set
          * one", which is the opposite of what the mode means.
          */}
        {!driverOnly && (
          <Select
            label="Caretaker"
            hint="The caretaker owns the student manifest; the driver cannot record attendance."
            placeholder="No caretaker assigned"
            options={caretakerOptions}
            error={errors.defaultCaretakerId?.message}
            {...register('defaultCaretakerId')}
          />
        )}
      </form>
    </Drawer>
  );
}

export default AssignCrewDrawer;
