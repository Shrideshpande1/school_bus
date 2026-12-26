/**
 * Session and permission hooks.
 *
 * `usePermission` is the single way a component asks whether to render
 * something. It mirrors the backend's permission model exactly, so a reviewer
 * comparing a screen to `docs/RBAC.md` sees the same vocabulary on both sides.
 *
 * Hiding a control is a usability decision, never a security one: the server
 * checks the same permission on every request (ADR-009).
 */
import { useSelector, useDispatch } from 'react-redux';
import { useMemo, useCallback } from 'react';
import {
  selectUser,
  selectPermissions,
  selectAuthStatus,
  selectAuthError,
  selectAuthConfig,
  selectIsAuthenticated,
  selectIsResolvingSession,
  selectIsUnreachable,
} from '../store/authSlice.js';

export function useAuth() {
  const user = useSelector(selectUser);
  const status = useSelector(selectAuthStatus);
  const error = useSelector(selectAuthError);
  const config = useSelector(selectAuthConfig);
  const isAuthenticated = useSelector(selectIsAuthenticated);
  const isResolvingSession = useSelector(selectIsResolvingSession);
  const isUnreachable = useSelector(selectIsUnreachable);

  return {
    user,
    status,
    error,
    config,
    isAuthenticated,
    isResolvingSession,
    isUnreachable,
    isSigningIn: status === 'signing-in',
    role: user?.role ?? null,
  };
}

/**
 * Permission checks.
 *
 * ```jsx
 * const { can } = usePermission();
 * {can('bus.create') && <Button>Add bus</Button>}
 * ```
 */
export function usePermission() {
  const permissions = useSelector(selectPermissions);

  // A Set, because a dashboard can run dozens of these per render.
  const held = useMemo(() => new Set(permissions), [permissions]);

  const can = useCallback((permission) => held.has(permission), [held]);
  const canAny = useCallback((...list) => list.some((p) => held.has(p)), [held]);
  const canAll = useCallback((...list) => list.every((p) => held.has(p)), [held]);

  return { can, canAny, canAll, permissions };
}

export const useAppDispatch = () => useDispatch();

export default useAuth;
