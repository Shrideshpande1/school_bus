import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';

import { users as usersApi, students as studentsApi } from '../../api/resources.js';
import { useMutation, useDebounced } from '../../hooks/useResource.js';
import { addToast } from '../../store/uiSlice.js';
import { ROLE_LABELS } from '../../constants/roles.js';
import {
  AddressFields,
  addressFromApi,
  addressPayload,
  Alert,
  Badge,
  Button,
  Drawer,
  Input,
  Select,
} from '../../components/ui/index.js';

/**
 * Create or edit a sign-in account.
 *
 * Note what is *not* here: a password field. The server generates a temporary
 * one and returns it once — an administrator who types the password both
 * chooses a weak one and then knows it, which for a parent account means
 * knowing how to watch somebody's child.
 *
 * A parent's children are picked here because the link is what authorization
 * reads: it decides whose bus this account may watch, so it is not a detail to
 * be filled in later and forgotten.
 */
const schema = z.object({
  role: z.string().min(1, 'Choose a role.'),
  email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
  firstName: z.string().trim().min(1, 'Required').max(80),
  lastName: z.string().trim().max(80).optional(),
  phone: z.string().trim().max(20).optional(),
});

/** Roles this form can create, in the order a school thinks about them. */
const ROLE_OPTIONS = [
  'PARENT',
  'SCHOOL_ADMIN',
  'TRANSPORT_MANAGER',
  'DRIVER',
  'CARETAKER',
  'TEACHER',
  'CONTRACTOR_ADMIN',
].map((value) => ({ value, label: ROLE_LABELS[value] ?? value }));

export function AccountFormModal({
  account,
  /** Fixes the role and hides the picker — used by "create login" on a staff row. */
  lockedRole,
  /** Pre-links the account to a Driver / Caretaker / Teacher record. */
  staffId,
  staffName,
  onClose,
  onCreated,
  onSaved,
}) {
  const dispatch = useDispatch();
  const isEdit = Boolean(account?._id);

  const [childIds, setChildIds] = useState(
    () => account?.childStudentIds?.map(String) ?? [],
  );

  /*
   * The home address, which the list this form was opened from does not
   * carry — a hundred rows have no business holding a hundred addresses, so
   * the single read fetches it. Until it arrives the field stays empty, and
   * `loadedAddress` is what stops an empty field being saved over a real
   * address: nothing is sent for the address at all until it has been read.
   */
  const [address, setAddress] = useState({});
  const [loadedAddress, setLoadedAddress] = useState(!isEdit);

  useEffect(() => {
    if (!isEdit) return;
    let live = true;

    usersApi
      .get(account._id)
      .then((full) => {
        if (!live) return;
        setAddress(addressFromApi(full?.address));
        setLoadedAddress(true);
      })
      .catch(() => live && setLoadedAddress(false));

    return () => {
      live = false;
    };
  }, [isEdit, account?._id]);

  const {
    register,
    handleSubmit,
    watch,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      role: lockedRole ?? account?.role ?? 'PARENT',
      email: account?.email ?? '',
      firstName: account?.firstName ?? staffName?.split(' ')[0] ?? '',
      lastName: account?.lastName ?? staffName?.split(' ').slice(1).join(' ') ?? '',
      phone: account?.phone ?? '',
    },
  });

  const role = lockedRole ?? watch('role');

  const save = useMutation((values) => {
    const payload = {
      ...Object.fromEntries(Object.entries(values).filter(([, v]) => v !== '')),
      ...(staffId ? { staffId } : {}),
      ...(role === 'PARENT' ? { childStudentIds: childIds } : {}),
      ...(loadedAddress ? { address: addressPayload(address) } : {}),
    };

    // The role is fixed once an account exists; changing it is a separate,
    // session-ending action rather than something to do by accident here.
    if (isEdit) delete payload.role;
    if (isEdit) delete payload.email;

    return isEdit ? usersApi.update(account._id, payload) : usersApi.create(payload);
  });

  const onSubmit = async (values) => {
    const result = await save.run(values);

    if (result.ok) {
      if (isEdit) {
        dispatch(addToast({ message: `${values.firstName} saved.`, variant: 'success' }));
        onSaved?.();
      } else {
        // The caller shows the one-time password; no toast, it would compete.
        onCreated?.(result.data);
      }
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
      title={
        isEdit
          ? `Edit ${account.firstName} ${account.lastName ?? ''}`.trim()
          : lockedRole
            ? `Create a login for ${staffName}`
            : 'Create an account'
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button onClick={handleSubmit(onSubmit)} loading={save.loading}>
            {isEdit ? 'Save changes' : 'Create account'}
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

        {!isEdit && !lockedRole && (
          <Select
            label="Role"
            required
            options={ROLE_OPTIONS}
            error={errors.role?.message}
            {...register('role')}
          />
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="First name" required error={errors.firstName?.message} {...register('firstName')} />
          <Input label="Last name" error={errors.lastName?.message} {...register('lastName')} />
        </div>

        <Input
          label="Email"
          type="email"
          required
          disabled={isEdit}
          hint={isEdit ? 'The sign-in address cannot be changed.' : 'This is what they sign in with.'}
          error={errors.email?.message}
          {...register('email')}
        />

        <Input label="Phone" type="tel" error={errors.phone?.message} {...register('phone')} />

        {/*
          Where they live. For a parent this is the child's home too: a child
          with no address of their own inherits this one, which is what lets
          the office see which stop is actually nearest to them.
        */}
        <AddressFields
          label="Address"
          hint={
            role === 'PARENT'
              ? 'Used as the home address of any linked child who has none of their own.'
              : 'Optional. Kept for contact and for working out who is near which route.'
          }
          value={address}
          onChange={setAddress}
          disabled={isEdit && !loadedAddress}
        />

        {role === 'PARENT' && <ChildPicker value={childIds} onChange={setChildIds} />}

        {!isEdit && (
          <Alert variant="info" title="A temporary password will be generated">
            It is shown to you once, on the next screen. They choose their own the first time they
            sign in.
          </Alert>
        )}
      </form>
    </Drawer>
  );
}

/**
 * Pick the children an account may watch.
 *
 * Searchable rather than a long select, because a school has hundreds of
 * students and three of them belong to this parent. Chosen children stay
 * visible as chips so a mistake is obvious before saving — this link is what
 * decides whose live location the account can see.
 */
function ChildPicker({ value, onChange }) {
  const [search, setSearch] = useState('');
  const [results, setResults] = useState([]);
  const [chosen, setChosen] = useState([]);
  const debounced = useDebounced(search);

  // Resolve the ids an edited account already holds, so the chips have names.
  useEffect(() => {
    const missing = value.filter((id) => !chosen.some((c) => String(c._id) === id));
    if (missing.length === 0) return;

    Promise.all(missing.map((id) => studentsApi.get(id).catch(() => null)))
      .then((found) => setChosen((prev) => [...prev, ...found.filter(Boolean)]))
      .catch(() => {});
  }, [value, chosen]);

  useEffect(() => {
    if (debounced.trim().length < 2) {
      setResults([]);
      return;
    }
    studentsApi
      .list({ q: debounced, limit: 8 })
      .then(({ data }) => setResults(data))
      .catch(() => setResults([]));
  }, [debounced]);

  const add = (student) => {
    if (value.includes(String(student._id))) return;
    setChosen((prev) => [...prev, student]);
    onChange([...value, String(student._id)]);
    setSearch('');
    setResults([]);
  };

  const remove = (id) => {
    setChosen((prev) => prev.filter((c) => String(c._id) !== id));
    onChange(value.filter((v) => v !== id));
  };

  return (
    <fieldset className="space-y-3 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
      <legend className="px-1 text-sm font-medium text-gray-700 dark:text-gray-300">Children</legend>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        This is what decides whose bus they can watch. A parent with none linked sees nothing and
        receives no boarding notification.
      </p>

      {chosen.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {chosen.map((child) => (
            <li key={child._id}>
              <Badge tone="info">
                {`${child.firstName} ${child.lastName ?? ''}`.trim()}
                <button
                  type="button"
                  onClick={() => remove(String(child._id))}
                  className="ml-1 rounded-full px-1 text-brand-800 hover:bg-brand-100"
                  aria-label={`Remove ${child.firstName}`}
                >
                  ×
                </button>
              </Badge>
            </li>
          ))}
        </ul>
      )}

      <Input
        label="Add a child"
        placeholder="Search by name or admission number"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />

      {results.length > 0 && (
        <ul className="divide-y divide-gray-100 dark:divide-gray-700 rounded-lg border border-gray-200 dark:border-gray-700">
          {results.map((student) => (
            <li key={student._id}>
              <button
                type="button"
                onClick={() => add(student)}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-gray-50 dark:bg-gray-800"
              >
                <span className="font-medium text-gray-900 dark:text-gray-100">
                  {`${student.firstName} ${student.lastName ?? ''}`.trim()}
                </span>
                <span className="font-mono text-xs text-gray-500 dark:text-gray-400">{student.admissionNumber}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}

export default AccountFormModal;
