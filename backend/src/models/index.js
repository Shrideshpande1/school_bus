/**
 * Model registry.
 *
 * Importing this module registers every Mongoose model exactly once. Scripts,
 * workers and tests import from here rather than reaching for individual files,
 * which keeps `ref:` strings resolvable regardless of import order.
 */
export { School } from './School.js';
export { User } from './User.js';
export { Session } from './Session.js';
export { AuditLog } from './AuditLog.js';
export { SecurityLog } from './SecurityLog.js';
export { ErrorLog } from './ErrorLog.js';
