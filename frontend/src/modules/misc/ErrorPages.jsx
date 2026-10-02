import { Link, useRouteError, isRouteErrorResponse } from 'react-router-dom';
import { ShieldOff, FileQuestion, AlertOctagon } from 'lucide-react';
import { Card } from '../../components/ui/index.js';
import { useAuth } from '../../hooks/useAuth.js';
import { homePathForRole } from '../../router/homePath.js';

function Shell({ icon: Icon, title, description, children }) {
  const { role, isAuthenticated } = useAuth();

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <Card className="w-full max-w-md p-8 text-center">
        <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full bg-gray-100 dark:bg-gray-700">
          <Icon className="size-6 text-gray-500 dark:text-gray-400" aria-hidden="true" />
        </div>
        <h1 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{title}</h1>
        <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">{description}</p>
        {children}
        <div className="mt-6">
          <Link
            to={isAuthenticated ? homePathForRole(role) : '/login'}
            className="inline-flex h-10 items-center justify-center rounded-lg bg-brand-700 px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-brand-800"
          >
            {isAuthenticated ? 'Back to your dashboard' : 'Go to sign in'}
          </Link>
        </div>
      </Card>
    </main>
  );
}

export const NotFoundPage = () => (
  <Shell
    icon={FileQuestion}
    title="Page not found"
    description="That page does not exist, or you no longer have access to it."
  />
);

export const ForbiddenPage = () => (
  <Shell
    icon={ShieldOff}
    title="You do not have access"
    description="Your account does not have permission for this area. If you think that is wrong, contact your school administrator."
  />
);

/**
 * Router-level error boundary.
 *
 * Shows the message only in development. In production a render error can carry
 * component internals or data from the failed response, and this page is
 * reachable by anyone — including a parent.
 */
export function RouteErrorPage() {
  const error = useRouteError();

  const description = isRouteErrorResponse(error)
    ? `The page could not be loaded (${error.status}).`
    : 'The page could not be loaded.';

  return (
    <Shell icon={AlertOctagon} title="Something went wrong" description={description}>
      {import.meta.env.DEV && error && (
        <pre className="mt-4 max-h-48 overflow-auto rounded-lg bg-gray-900 p-3 text-left text-xs text-gray-100">
          {error.stack ?? error.message ?? String(error)}
        </pre>
      )}
    </Shell>
  );
}
