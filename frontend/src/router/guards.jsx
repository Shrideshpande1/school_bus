/**
 * Route guards.
 *
 * These decide what a signed-in user *sees*. They are not security — the server
 * enforces the same permission on every request (ADR-009). Their job is to keep
 * a parent from landing on an admin screen that would only render a wall of 403s.
 */
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth, usePermission } from '../hooks/useAuth.js';
import { LoadingState } from '../components/ui/index.js';
import { homePathForRole } from './homePath.js';
import { ChangePasswordRequired } from '../modules/auth/ChangePasswordRequired.jsx';

/**
 * Requires a session.
 *
 * While the first session probe is still running we render a loading state
 * rather than redirecting. Without that, every page refresh would flash the
 * login screen before the refresh cookie had a chance to restore the session.
 */
export function RequireAuth() {
  const { isAuthenticated, isResolvingSession, user } = useAuth();
  const location = useLocation();

  if (isResolvingSession) {
    return <LoadingState label="Restoring your session…" className="min-h-screen" />;
  }

  if (!isAuthenticated) {
    // `from` lets the login screen return the user to where they were headed.
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  /*
   * An account still on its administrator-issued password gets this instead of
   * the application, whatever it asked for. Rendered rather than redirected, so
   * there is no route to bookmark around it — and the server refuses every
   * other endpoint for such a session anyway, so a user who got past this would
   * only meet a wall of 403s.
   */
  if (user?.mustChangePassword) return <ChangePasswordRequired />;

  return <Outlet />;
}

/** Keeps a signed-in user off the login screen. */
export function RequireGuest() {
  const { isAuthenticated, isResolvingSession } = useAuth();

  if (isResolvingSession) {
    return <LoadingState label="Loading…" className="min-h-screen" />;
  }

  return isAuthenticated ? <Navigate to="/" replace /> : <Outlet />;
}

/**
 * Requires one or more permissions.
 *
 * @param {string[]} permissions
 * @param {boolean}  requireAll  all of them (default) or any one
 */
export function RequirePermission({ permissions = [], requireAll = true, children }) {
  const { canAll, canAny } = usePermission();
  const allowed = requireAll ? canAll(...permissions) : canAny(...permissions);

  if (!allowed) return <Navigate to="/forbidden" replace />;

  return children ?? <Outlet />;
}

export function RoleHome() {
  const { role, isResolvingSession } = useAuth();

  if (isResolvingSession) return <LoadingState label="Loading…" className="min-h-screen" />;

  return <Navigate to={homePathForRole(role)} replace />;
}

export default RequireAuth;
