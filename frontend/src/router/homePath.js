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
  /*
   * The chart, not the dashboard. A school administrator's day starts with the
   * structure — who the firms are, which bus has no driver, which class has
   * nobody attached to a child — and the chart is the only screen that shows
   * all of it and lets them fix it in place.
   *
   * A transport manager stays on the dashboard deliberately: they hold almost
   * none of the create permissions, so the tree would be a read-only picture
   * to them, and today's trips are what they actually open the product for.
   */
  [ROLES.SCHOOL_ADMIN]: '/org-chart',
  [ROLES.TRANSPORT_MANAGER]: '/dashboard',
  [ROLES.CONTRACTOR_ADMIN]: '/dashboard',
  [ROLES.DRIVER]: '/crew',
  [ROLES.CARETAKER]: '/crew',
  [ROLES.TEACHER]: '/my-classes',
  [ROLES.PARENT]: '/family',
});

export const homePathForRole = (role) => HOME_BY_ROLE[role] ?? '/dashboard';

export default homePathForRole;
