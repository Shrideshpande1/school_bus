import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';
import { formatDistanceToNow } from 'date-fns';
import { Laptop, LogOut, ShieldCheck, Trash2 } from 'lucide-react';

import { api, unwrap, normalizeError } from '../../api/client.js';
import { useAuth } from '../../hooks/useAuth.js';
import { logout } from '../../store/authSlice.js';
import { addToast } from '../../store/uiSlice.js';
import { roleLabel } from '../../constants/roles.js';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  DescriptionItem,
  ErrorState,
  Input,
  LoadingState,
  PageHeader,
  Badge,
  ConfirmDialog,
} from '../../components/ui/index.js';

/**
 * Profile and device management.
 *
 * The device list matters operationally, not just as a security nicety: a
 * caretaker who loses a phone mid-route needs that device cut off without
 * disturbing the rest of the fleet, and the office needs to see which devices
 * are currently signed in to answer "why is Bus 3 not reporting".
 */
const passwordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password.'),
    newPassword: z.string().min(12, 'Use at least 12 characters.'),
    confirmPassword: z.string().min(1, 'Confirm your new password.'),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'The passwords do not match.',
    path: ['confirmPassword'],
  });

export function ProfilePage() {
  const dispatch = useDispatch();
  const { user } = useAuth();

  const [sessions, setSessions] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [revoking, setRevoking] = useState(null);
  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false);

  const loadSessions = useCallback(async () => {
    setLoadError(null);
    try {
      setSessions(unwrap(await api.get('/auth/sessions')));
    } catch (err) {
      setLoadError(normalizeError(err));
    }
  }, []);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  const revokeSession = async (id) => {
    setRevoking(id);
    try {
      await api.delete(`/auth/sessions/${id}`);
      dispatch(addToast({ message: 'That device has been signed out.', variant: 'success' }));
      await loadSessions();
    } catch (err) {
      dispatch(addToast({ message: normalizeError(err).message, variant: 'error' }));
    } finally {
      setRevoking(null);
    }
  };

  const signOutEverywhere = async () => {
    try {
      await api.post('/auth/logout-all', {});
    } catch {
      // The local sign-out below still has to happen.
    }
    dispatch(logout());
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Your account" description="Profile, devices and password" />

      <Card>
        <CardHeader title="Profile" />
        <CardBody>
          <dl className="grid gap-4 sm:grid-cols-2">
            <DescriptionItem label="Name">{user?.fullName}</DescriptionItem>
            <DescriptionItem label="Email">{user?.email}</DescriptionItem>
            <DescriptionItem label="Role">{roleLabel(user?.role)}</DescriptionItem>
            <DescriptionItem label="School">{user?.school?.name}</DescriptionItem>
          </dl>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Signed-in devices"
          description="Sign out a device you no longer use, or one you have lost."
          action={
            <Button variant="secondary" size="sm" icon={LogOut} onClick={() => setConfirmLogoutAll(true)}>
              Sign out everywhere
            </Button>
          }
        />
        <CardBody className="p-0">
          {loadError && <ErrorState error={loadError} onRetry={loadSessions} className="m-5" />}

          {!loadError && sessions === null && <LoadingState label="Loading devices…" />}

          {sessions?.length > 0 && (
            <ul className="divide-y divide-gray-200 dark:divide-gray-700">
              {sessions.map((session) => (
                <li key={session.id} className="flex items-start gap-3 px-5 py-4">
                  <Laptop className="mt-0.5 size-5 shrink-0 text-gray-400 dark:text-gray-500" aria-hidden="true" />

                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-medium text-gray-900 dark:text-gray-100">{session.device}</p>
                      {session.current && (
                        <Badge tone="ok" dot>
                          This device
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {session.ip ? `${session.ip} · ` : ''}
                      last used {formatDistanceToNow(new Date(session.lastUsedAt), { addSuffix: true })}
                    </p>
                  </div>

                  {!session.current && (
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={Trash2}
                      loading={revoking === session.id}
                      onClick={() => revokeSession(session.id)}
                    >
                      Sign out
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      <ChangePasswordCard />

      <ConfirmDialog
        open={confirmLogoutAll}
        onClose={() => setConfirmLogoutAll(false)}
        onConfirm={signOutEverywhere}
        title="Sign out everywhere?"
        message="Every device, including this one, will be signed out immediately. You will need to sign in again."
        confirmLabel="Sign out everywhere"
      />
    </div>
  );
}

function ChangePasswordCard() {
  const dispatch = useDispatch();
  const [submitting, setSubmitting] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm({ resolver: zodResolver(passwordSchema) });

  const onSubmit = async (values) => {
    setSubmitting(true);
    try {
      await api.post('/auth/change-password', values);
      reset();
      dispatch(
        addToast({
          message: 'Password changed. Signing you out of every device…',
          variant: 'success',
        }),
      );
      // The server revokes every session, including this one.
      setTimeout(() => dispatch(logout()), 1500);
    } catch (err) {
      const normalized = normalizeError(err);

      // Map server-side field errors back onto the form.
      if (normalized.fieldErrors) {
        for (const [field, message] of Object.entries(normalized.fieldErrors)) {
          setError(field, { message });
        }
      } else {
        setError('currentPassword', { message: normalized.message });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card>
      <CardHeader
        title="Change password"
        description="Changing your password signs out every other device."
      />
      <CardBody>
        <form onSubmit={handleSubmit(onSubmit)} className="max-w-sm space-y-4" noValidate>
          <Input
            label="Current password"
            type="password"
            autoComplete="current-password"
            error={errors.currentPassword?.message}
            {...register('currentPassword')}
          />
          <Input
            label="New password"
            type="password"
            autoComplete="new-password"
            hint="At least 12 characters. A short phrase works well."
            error={errors.newPassword?.message}
            {...register('newPassword')}
          />
          <Input
            label="Confirm new password"
            type="password"
            autoComplete="new-password"
            error={errors.confirmPassword?.message}
            {...register('confirmPassword')}
          />
          <Button type="submit" icon={ShieldCheck} loading={submitting}>
            Change password
          </Button>
        </form>
      </CardBody>
    </Card>
  );
}

export default ProfilePage;
