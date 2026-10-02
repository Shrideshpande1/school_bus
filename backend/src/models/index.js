/**
 * Model registry.
 *
 * Importing this module registers every Mongoose model exactly once. Scripts,
 * workers and tests import from here rather than reaching for individual files,
 * which keeps `ref:` strings resolvable regardless of import order.
 */

/* Platform */
export { School } from './School.js';
export { User } from './User.js';
export { Session } from './Session.js';

/* Observability */
export { AuditLog } from './AuditLog.js';
export { SecurityLog } from './SecurityLog.js';
export { ErrorLog } from './ErrorLog.js';

/* Fleet */
export { Contractor } from './Contractor.js';
export { Bus } from './Bus.js';
export { BusDevice } from './BusDevice.js';

/* People */
export { Driver } from './Driver.js';
export { Caretaker } from './Caretaker.js';
export { Teacher } from './Teacher.js';

/* Academic */
export { SchoolClass } from './SchoolClass.js';
export { Student } from './Student.js';

/* Transport */
export { Route } from './Route.js';
export { RouteStop } from './RouteStop.js';
export { TransportAssignment, assignmentInForceAt } from './TransportAssignment.js';

/* Operations */
export { Counter } from './Counter.js';
export { Trip } from './Trip.js';
export { TripStudent } from './TripStudent.js';
export { AttendanceEvent } from './AttendanceEvent.js';
export { Notification } from './Notification.js';
export { LocationHistory } from './LocationHistory.js';
export { RouteDeviationEvent } from './RouteDeviationEvent.js';
export { EmergencyEvent } from './EmergencyEvent.js';
