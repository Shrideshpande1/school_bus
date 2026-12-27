import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';

import {
  parents as parentsApi,
  students as studentsApi,
  users as usersApi,
} from '../../api/resources.js';
import { useMutation } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import {
  AddressFields,
  addressFromApi,
  addressPayload,
  Alert,
  Button,
  Checkbox,
  Drawer,
  Input,
  LoadingState,
  Select,
} from '../../components/ui/index.js';
import { AccountFormModal } from '../accounts/AccountFormModal.jsx';
import { ROLES } from '../../constants/roles.js';

const fullName = (person) =>
  `${person?.firstName ?? ''} ${person?.lastName ?? ''}`.trim() || person?.email || 'Unknown';

/**
 * Create or edit a child.
 *
 * Lifted out of `StudentsPage` unchanged so the organisation chart can open the
 * same form from a class node. The caller supplies `classOptions`, because the
 * class list is the parent screen's to fetch — from the chart it is the class
 * the node already names.
 */
const studentSchema = z.object({
  admissionNumber: z.string().trim().min(1, 'Required').max(40),
  firstName: z.string().trim().min(1, 'Required').max(80),
  lastName: z.string().trim().max(80).optional(),
  classId: z.string().min(1, 'Choose a class'),
  sectionId: z.string().optional(),
  transportInstructions: z.string().max(500).optional(),
  medicalNotes: z.string().max(1000).optional(),
  usesTransport: z.boolean().default(true),
});

export function StudentFormModal({ student, classOptions, onClose, onSaved }) {
  const dispatch = useDispatch();
  const isEdit = Boolean(student?._id);

  /*
   * The parents, attached here rather than afterwards.
   *
   * A child with nobody linked is a child nobody can be told about — no live
   * location, no boarding notification, nothing. Making that a second job on a
   * different screen is how it gets forgotten, so the question is asked while
   * somebody is already thinking about the child.
   */
  const [parentIds, setParentIds] = useState(
    () => (student?.parents ?? []).map((p) => String(p._id)),
  );
  const [parentOptions, setParentOptions] = useState(null);
  const [creatingParent, setCreatingParent] = useState(false);
  const [linkFailures, setLinkFailures] = useState([]);

  /*
   * Where the child lives.
   *
   * It is held apart from the form fields because it is an object, and
   * because it is not read by the list this drawer was opened from — a home
   * address is not something to hand out a hundred at a time. On edit the
   * single read fetches it, and until that returns nothing is sent for the
   * address, so a slow network cannot blank one that is already recorded.
   */
  const [homeAddress, setHomeAddress] = useState({});
  const [loadedAddress, setLoadedAddress] = useState(!isEdit);
  const [copying, setCopying] = useState(false);

  useEffect(() => {
    if (!isEdit) return;
    let live = true;

    studentsApi
      .getDetailed(student._id)
      .then((full) => {
        if (!live) return;
        setHomeAddress(addressFromApi(full?.homeAddress));
        setLoadedAddress(true);
      })
      .catch(() => live && setLoadedAddress(false));

    return () => {
      live = false;
    };
  }, [isEdit, student?._id]);

  /**
   * Take the address from a linked parent.
   *
   * The server already does this for a child saved with no address of their
   * own, but only on the way in and only once. A school that is looking at
   * the form wants to see the address before it saves, and wants to change a
   * flat number afterwards — so the copy is offered here as well, filled in
   * and still editable rather than inherited invisibly.
   */
  const copyFromParent = async () => {
    const [firstParentId] = parentIds;
    if (!firstParentId) return;

    setCopying(true);
    try {
      const parent = await usersApi.get(firstParentId);
      if (parent?.address) setHomeAddress(addressFromApi(parent.address));
    } catch {
      dispatch(
        addToast({ message: 'That parent’s address could not be read.', variant: 'warning' }),
      );
    } finally {
      setCopying(false);
    }
  };

  const loadParents = useCallback(
    () =>
      parentsApi
        .list({ limit: 100 })
        .then(({ data }) => setParentOptions(data))
        .catch(() => setParentOptions([])),
    [],
  );

  useEffect(() => {
    loadParents();
  }, [loadParents]);

  const {
    register,
    handleSubmit,
    watch,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(studentSchema),
    defaultValues: {
      admissionNumber: student?.admissionNumber ?? '',
      firstName: student?.firstName ?? '',
      lastName: student?.lastName ?? '',
      classId: student?.classId?._id ?? student?.classId ?? '',
      sectionId: student?.sectionId ?? '',
      transportInstructions: student?.transportInstructions ?? '',
      // Never returned by a list; left blank on edit rather than wrongly cleared.
      medicalNotes: '',
      usesTransport: student?.usesTransport ?? true,
    },
  });

  const selectedClassId = watch('classId');
  const sections = classOptions.find((c) => c.value === selectedClassId)?.sections ?? [];

  const save = useMutation((values) => {
    const payload = {
      ...Object.fromEntries(Object.entries(values).filter(([, v]) => v !== '')),
      ...(loadedAddress ? { homeAddress: addressPayload(homeAddress) } : {}),
    };
    return isEdit ? studentsApi.update(student._id, payload) : studentsApi.create(payload);
  });

  const onSubmit = async (values) => {
    const result = await save.run(values);

    if (!result.ok) {
      for (const [field, message] of Object.entries(result.error.fieldErrors ?? {})) {
        setError(field, { message });
      }
      return;
    }

    /*
     * Then the links, one call each.
     *
     * There is no bulk endpoint and `linkParent` is the only thing that writes
     * both ends of the link in a transaction, so this is several calls — and
     * one that fails must not lose the others or the child, who is already
     * saved. The failures are named rather than collapsed into "something went
     * wrong", because which parent did not attach is the whole question.
     */
    const saved = result.data;
    const already = new Set((student?.parents ?? []).map((p) => String(p._id)));
    const failures = [];

    for (const id of parentIds) {
      if (already.has(id)) continue;

      try {
        await studentsApi.linkParent(saved._id ?? student._id, id);
      } catch (failure) {
        const named = parentOptions?.find((p) => String(p._id) === id);
        failures.push(`${fullName(named)} (${failure?.message ?? 'could not be linked'})`);
      }
    }

    for (const parent of student?.parents ?? []) {
      if (parentIds.includes(String(parent._id))) continue;

      try {
        await studentsApi.unlinkParent(student._id, parent._id);
      } catch {
        failures.push(`${fullName(parent)} could not be unlinked`);
      }
    }

    if (failures.length) {
      setLinkFailures(failures);
      dispatch(
        addToast({
          message: `${values.firstName} was saved, but not every parent was linked.`,
          variant: 'warning',
        }),
      );
      return;
    }

    dispatch(addToast({ message: `${values.firstName} saved.`, variant: 'success' }));
    onSaved();
  };

  const toggleParent = (id) =>
    setParentIds((held) => (held.includes(id) ? held.filter((p) => p !== id) : [...held, id]));

  return (
    <Drawer
      open
      onClose={onClose}
      title={isEdit ? `Edit ${student.firstName}` : 'Add a student'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={handleSubmit(onSubmit)} loading={save.loading}>
            {isEdit ? 'Save changes' : 'Add student'}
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

        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="First name" required error={errors.firstName?.message} {...register('firstName')} />
          <Input label="Last name" error={errors.lastName?.message} {...register('lastName')} />
        </div>

        <Input
          label="Admission number"
          required
          className="font-mono"
          error={errors.admissionNumber?.message}
          {...register('admissionNumber')}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Class"
            required
            placeholder="Choose a class"
            options={classOptions.map(({ value, label }) => ({ value, label }))}
            error={errors.classId?.message}
            {...register('classId')}
          />
          <Select
            label="Section"
            placeholder={sections.length ? 'Choose a section' : 'No sections'}
            options={sections.map((s) => ({ value: s._id, label: s.name }))}
            disabled={sections.length === 0}
            error={errors.sectionId?.message}
            {...register('sectionId')}
          />
        </div>

        <Input
          label="Transport instructions"
          hint='Shown to the caretaker, e.g. "Must be handed to an adult".'
          error={errors.transportInstructions?.message}
          {...register('transportInstructions')}
        />

        <Input
          label="Medical notes"
          hint={
            isEdit
              ? 'Leave blank to keep what is already recorded. Only shown to staff who need it, and access is logged.'
              : 'Allergies or conditions a caretaker would need in an emergency. Access is logged.'
          }
          error={errors.medicalNotes?.message}
          {...register('medicalNotes')}
        />

        <Checkbox
          label="Uses school transport"
          hint="Clear this for a child who makes their own way to school."
          {...register('usesTransport')}
        />

        {/*
          The home address, and the point on the map that goes with it. It is
          what a pick-up stop is chosen against: without it nobody can say
          whether this child's stop is the nearest one or half a mile away.
        */}
        <AddressFields
          label="Home address"
          hint="Where the child is collected from. Left blank, a linked parent’s address is used."
          value={homeAddress}
          onChange={setHomeAddress}
          disabled={isEdit && !loadedAddress}
          action={
            parentIds.length > 0 ? (
              <Button size="sm" variant="secondary" onClick={copyFromParent} loading={copying}>
                Copy from parent
              </Button>
            ) : null
          }
        />

        {/* ------------------------------------------------------- parents */}
        <fieldset className="rounded-lg border border-gray-200 p-3 dark:border-gray-700">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
            Parents
          </legend>

          <p className="mb-2 text-xs text-gray-500 dark:text-gray-400">
            Who can be telephoned, and who sees this child in the parent app. A child with
            nobody linked is a child nobody can be notified about.
          </p>

          {linkFailures.length > 0 && (
            <Alert variant="warning" title="Saved, but not every parent was linked">
              <ul className="list-disc pl-4">
                {linkFailures.map((failure) => (
                  <li key={failure}>{failure}</li>
                ))}
              </ul>
            </Alert>
          )}

          {parentOptions === null ? (
            <LoadingState label="Loading parents…" />
          ) : parentOptions.length === 0 ? (
            <Alert variant="info">
              No parent accounts yet. Create one below and it will be linked when you save.
            </Alert>
          ) : (
            <ul className="max-h-44 space-y-1 overflow-y-auto">
              {parentOptions.map((parent) => (
                <li key={parent._id}>
                  <Checkbox
                    label={fullName(parent)}
                    hint={parent.email}
                    checked={parentIds.includes(String(parent._id))}
                    onChange={() => toggleParent(String(parent._id))}
                  />
                </li>
              ))}
            </ul>
          )}

          <Button
            size="sm"
            variant="secondary"
            className="mt-2"
            onClick={() => setCreatingParent(true)}
          >
            Create a parent account
          </Button>
        </fieldset>

      </form>

      {creatingParent && (
        <AccountFormModal
          account={null}
          lockedRole={ROLES.PARENT}
          onClose={() => setCreatingParent(false)}
          onCreated={async (created) => {
            setCreatingParent(false);
            await loadParents();
            // Ticked already: somebody who just made this account for this
            // child did not mean to make it and walk away.
            if (created?._id) setParentIds((held) => [...held, String(created._id)]);
          }}
          onSaved={() => setCreatingParent(false)}
        />
      )}
    </Drawer>
  );
}

/* -------------------------------------------------------------------------- */
/* Transport assignment                                                       */
/* -------------------------------------------------------------------------- */

export default StudentFormModal;
