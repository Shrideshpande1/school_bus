import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';
import { KeyRound, LogOut } from 'lucide-react';

import { api, unwrap, normalizeError } from '../../api/client.js';
import { useAuth } from '../../hooks/useAuth.js';
import { logout } from '../../store/authSlice.js';
import { addToast } from '../../store/uiSlice.js';
import { Alert, Button, Card, CardBody, Input } from '../../components/ui/index.js';

/**
 * The gate for an account still on the password its administrator typed.
 *
 * Shown instead of the whole application, not alongside it. The server enforces
 * the same thing — every route but a handful of auth ones answers
 * `PASSWORD_CHANGE_REQUIRED` — so this screen is what stops the user meeting
 * that as a wall of errors, rather than being the protection itself.
 *
 * There is no "skip". With email delivery deferred the temporary password was
 * read aloud or written down, and possibly by more than one person; the whole
 * point is that it stops working the first time the account is used.
 */
const schema = z
  .object({
    currentPassword: z.string().min(1, 'Enter the password you were given.'),
    newPassword: z
      .string()
      .min(12, 'Use at least 12 characters.')
      .refine((v) => new Set(v).size >= 5, { message: 'Use a greater variety of characters.' }),
    confirmPassword: z.string().min(1, 'Confirm your new password.'),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'The passwords do not match.',
    path: ['confirmPassword'],
  })
  .refine((d) => d.newPassword !== d.currentPassword, {
    message: 'Choose a password you have not used here before.',
    path: ['newPassword'],
  });

export function ChangePasswordRequired() {
  const dispatch = useDispatch();
  const { user } = useAuth();
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  const {
    register,
    handleSubmit,
    setError: setFieldError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });

  const onSubmit = async (values) => {
    setSaving(true);
    setError(null);

    try {
      unwrap(await api.post('/auth/change-password', values));

      /*
       * Changing a password ends every session, including this one — the rule
       * is the same here as on the profile screen, and somebody who changes a
       * password because they think it is known expects exactly that. So this
       * signs out cleanly and asks them to sign in with what they just chose,
       * rather than trying to keep a session the server has already retired.
       */
      dispatch(
        addToast({
          message: 'Password saved. Sign in with your new password.',
          variant: 'success',
        }),
      );
      await dispatch(logout());
    } catch (err) {
      const normalized = normalizeError(err);
      if (normalized.fieldErrors) {
        for (const [field, message] of Object.entries(normalized.fieldErrors)) {
          setFieldError(field, { message });
        }
      } else {
        setError(normalized);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 dark:bg-gray-800 px-4 py-10">
      <Card className="w-full max-w-md">
        <CardBody className="space-y-5">
          <div className="space-y-2">
            <span className="inline-flex size-10 items-center justify-center rounded-full bg-brand-50 text-brand-700">
              <KeyRound className="size-5" aria-hidden="true" />
            </span>
            <h1 className="text-xl font-semibold text-gray-900 dark:text-gray-100">Choose your password</h1>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {user?.firstName ? `Welcome, ${user.firstName}. ` : ''}
              Your account was set up with a temporary password. Pick your own before you continue —
              nobody else should know it.
            </p>
          </div>

          {error && (
            <Alert variant="error" correlationId={error.correlationId}>
              {error.message}
            </Alert>
          )}

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <Input
              label="Temporary password"
              type="password"
              autoComplete="current-password"
              required
              error={errors.currentPassword?.message}
              {...register('currentPassword')}
            />
            <Input
              label="New password"
              type="password"
              autoComplete="new-password"
              required
              hint="At least 12 characters."
              error={errors.newPassword?.message}
              {...register('newPassword')}
            />
            <Input
              label="Confirm new password"
              type="password"
              autoComplete="new-password"
              required
              error={errors.confirmPassword?.message}
              {...register('confirmPassword')}
            />

            <Button type="submit" className="w-full" loading={saving}>
              Save and continue
            </Button>
          </form>

          {/* Signing out is the only way past this screen, and it changes nothing. */}
          <Button
            variant="ghost"
            size="sm"
            icon={LogOut}
            className="w-full"
            onClick={() => dispatch(logout())}
          >
            Sign out instead
          </Button>
        </CardBody>
      </Card>
    </div>
  );
}

export default ChangePasswordRequired;
