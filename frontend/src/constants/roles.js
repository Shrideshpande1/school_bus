/**
 * Role names.
 *
 * Mirrors `backend/src/constants/roles.js`. The frontend needs these only to
 * choose a landing route and a layout — it never decides access from a role.
 * That is `usePermission`, which mirrors the backend permission matrix.
 *
 * `npm run check:constants` in the repo root fails if the two files drift.
 */
export const ROLES = Object.freeze({
  SYSTEM_ADMIN: 'SYSTEM_ADMIN',
  SCHOOL_ADMIN: 'SCHOOL_ADMIN',
  TRANSPORT_MANAGER: 'TRANSPORT_MANAGER',
  CONTRACTOR_ADMIN: 'CONTRACTOR_ADMIN',
  DRIVER: 'DRIVER',
  CARETAKER: 'CARETAKER',
  TEACHER: 'TEACHER',
  PARENT: 'PARENT',
});

/** Human labels. The enum name is never shown to a user. */
export const ROLE_LABELS = Object.freeze({
  SYSTEM_ADMIN: 'Platform administrator',
  SCHOOL_ADMIN: 'School administrator',
  TRANSPORT_MANAGER: 'Transport manager',
  CONTRACTOR_ADMIN: 'Contractor',
  DRIVER: 'Driver',
  CARETAKER: 'Caretaker',
  TEACHER: 'Teacher',
  PARENT: 'Parent',
});

/** Roles that use the crew interface, which is built for one-handed use. */
export const CREW_ROLES = Object.freeze([ROLES.DRIVER, ROLES.CARETAKER]);

export const roleLabel = (role) => ROLE_LABELS[role] ?? role;

export default ROLES;
