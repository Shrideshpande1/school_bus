/**
 * Where each role lands after signing in.
 *
 * Kept out of `guards.jsx` so that file exports only components — React Fast
 * Refresh cannot hot-reload a module that mixes the two.
 *
 * Each role has one place that is actually useful to it: a caretaker wants
 * today's trip, a parent wants their children, an admin wants the fleet.
 * Sending everyone to a shared dashboard would mean most people immediately
 * navigating away from it.
 */
import { ROLES } from '../constants/roles.js';

const HOME_BY_ROLE = Object.freeze({
  [ROLES.SYSTEM_ADMIN]: '/platform',
  [ROLES.SCHOOL_ADMIN]: '/dashboard',
  [ROLES.TRANSPORT_MANAGER]: '/dashboard',
  [ROLES.CONTRACTOR_ADMIN]: '/dashboard',
  [ROLES.DRIVER]: '/crew',
  [ROLES.CARETAKER]: '/crew',
  [ROLES.TEACHER]: '/my-classes',
  [ROLES.PARENT]: '/family',
});

export const homePathForRole = (role) => HOME_BY_ROLE[role] ?? '/dashboard';

export default homePathForRole;
