import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDispatch } from 'react-redux';
import { useLocation, useNavigate } from 'react-router-dom';
import { Bus, LogIn } from 'lucide-react';

import { useAuth } from '../../hooks/useAuth.js';
import { login, clearError } from '../../store/authSlice.js';
import { homePathForRole } from '../../router/homePath.js';
import { Button, Input, PasswordInput, Alert, Card } from '../../components/ui/index.js';
import { GoogleSignInButton } from './GoogleSignInButton.jsx';

/**
 * Sign-in.
 *
 * The password field has no format rule here on purpose. An existing password
 * predates whatever the current policy says, and rejecting it client-side would
 * lock someone out of their own account with a message about a rule they never
 * agreed to. The policy applies when a password is *set*, not when it is typed.
 *
 * An email address is not case-sensitive, so the form lower-cases it rather
 * than treating `Shri@` and `shri@` as different people. A phone keyboard
 * capitalises the first letter by default, which is how most of these arrive.
 * The server lower-cases it too; doing it here as well is what keeps the typed
 * text and the account that is looked up the same thing.
 */
const schema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, 'Enter your email address.')
    .email('Enter a valid email address.'),
  password: z.string().min(1, 'Enter your password.'),
  schoolSlug: z.string().trim().optional(),
});

export function LoginPage() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const { error, isSigningIn, config } = useAuth();

  /**
   * Shown only after the server says this address exists at more than one
   * school. Asking everyone up front would be a worse first impression for the
   * overwhelming majority who belong to one.
   */
  const [needsSchool, setNeedsSchool] = useState(false);

  const {
    register,
    handleSubmit,
    setFocus,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: { email: '', password: '', schoolSlug: '' },
  });

  useEffect(() => {
    setFocus('email');
    return () => {
      dispatch(clearError());
    };
  }, [setFocus, dispatch]);

  useEffect(() => {
    if (error?.details?.requiresSchoolSelection) {
      setNeedsSchool(true);
      setFocus('schoolSlug');
    }
  }, [error, setFocus]);

  const onSubmit = async (values) => {
    const payload = {
      email: values.email,
      password: values.password,
      ...(values.schoolSlug ? { schoolSlug: values.schoolSlug } : {}),
    };

    const result = await dispatch(login(payload));
    if (login.fulfilled.match(result)) {
      // Return the user to wherever the guard intercepted them.
      const from = location.state?.from?.pathname;
      navigate(from ?? homePathForRole(result.payload.user?.role), { replace: true });
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-50 dark:bg-gray-800 px-4 py-10">
      <div className="w-full max-w-sm space-y-4">
        <div className="space-y-2 text-center">
          <div className="mx-auto flex size-12 items-center justify-center rounded-xl bg-brand-700">
            <Bus className="size-6 text-white" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-semibold text-gray-900 dark:text-gray-100">School Transport Manager</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">Sign in to continue</p>
        </div>

        <Card className="p-6">
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
            {error && !error.details?.requiresSchoolSelection && (
              <Alert variant="error" correlationId={error.correlationId}>
                {error.message}
              </Alert>
            )}

            {needsSchool && (
              <Alert variant="warning">
                This email is registered at more than one school. Enter the school code to continue.
              </Alert>
            )}

            <Input
              label="Email address"
              type="email"
              autoComplete="username"
              inputMode="email"
              // Phone keyboards capitalise and autocorrect by default; an
              // address is neither a sentence nor a word in the dictionary.
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              error={errors.email?.message}
              {...register('email')}
            />

            <PasswordInput
              label="Password"
              autoComplete="current-password"
              required
              error={errors.password?.message}
              {...register('password')}
            />

            {needsSchool && (
              <Input
                label="School code"
                hint="For example: alpha-school"
                autoComplete="organization"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                error={errors.schoolSlug?.message}
                {...register('schoolSlug')}
              />
            )}

            <Button type="submit" size="lg" className="w-full" loading={isSigningIn} icon={LogIn}>
              Sign in
            </Button>
          </form>

          {/* Rendered only when the server reports Google sign-in is configured. */}
          {config.googleEnabled && (
            <>
              <div className="my-5 flex items-center gap-3">
                <span className="h-px flex-1 bg-gray-200 dark:bg-gray-600" />
                <span className="text-xs font-medium uppercase tracking-wide text-gray-400 dark:text-gray-500">or</span>
                <span className="h-px flex-1 bg-gray-200 dark:bg-gray-600" />
              </div>
              <GoogleSignInButton
                clientId={config.googleClientId}
                schoolSlug={needsSchool ? undefined : null}
              />
            </>
          )}
        </Card>

        <p className="text-center text-xs text-gray-500 dark:text-gray-400">
          Trouble signing in? Contact your school office.
        </p>
      </div>
    </main>
  );
}

export default LoginPage;
