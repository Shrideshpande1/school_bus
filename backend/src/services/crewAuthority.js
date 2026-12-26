/**
 * Who, on a given trip, is allowed to work the student manifest.
 *
 * The permission system answers "may this role ever do this"; it cannot answer
 * "may this person do this *on this run*", because a permission set is built at
 * sign-in and a trip is not known until the request names one. The driver's
 * manifest permissions are the case that needs both: a driver holds them so
 * that a one-person minivan can record boarding at all, and must not be able to
 * use them on a bus where a caretaker is sitting behind them holding the same
 * list.
 *
 * This file is that second half, kept in one place so the rule is stated once
 * and every path that records or reads attendance asks the same question.
 *
 * The decision is made from the trip's own frozen `crewMode`, never from the
 * bus as it stands now. An attendance event is permanent; the authority behind
 * it has to be too.
 */
import { CREW_MODE } from '../constants/domain.js';
import { ROLES } from '../constants/roles.js';
import { forbidden } from '../errors/AppError.js';

/** The staff record (Driver or Caretaker) behind the signed-in user, as a string. */
const staffIdOf = (ctx) => (ctx?.actor?.staffId ? String(ctx.actor.staffId) : null);

const idOf = (value) => (value ? String(value._id ?? value) : null);

/**
 * May this caller mark children on and off *this* trip?
 *
 * @param {object} ctx   request context — `ctx.actor` carries role and staffId
 * @param {object} trip  a trip document or lean object with `crewMode`, `driverId`
 * @returns {boolean}
 */
export function mayWorkManifest(ctx, trip) {
  if (!trip) return false;
  if (ctx?.actor?.role !== ROLES.DRIVER) return true;

  /*
   * A driver, on a vehicle the school has declared one-person. Both halves are
   * required: the mode says the manifest has no other owner, and the identity
   * says this is the person driving it. A driver signed in from the depot
   * cannot mark a child onto somebody else's van.
   */
  return trip.crewMode === CREW_MODE.DRIVER_ONLY && Boolean(staffIdOf(ctx)) && idOf(trip.driverId) === staffIdOf(ctx);
}

/**
 * The same question, as a guard.
 *
 * The message deliberately names the caretaker rather than the permission. A
 * driver who taps a name on a two-crew bus has not hit a configuration error;
 * they have done the caretaker's job, and that is what they need to be told.
 */
export function assertMayWorkManifest(ctx, trip) {
  if (mayWorkManifest(ctx, trip)) return;

  if (trip?.crewMode === CREW_MODE.DRIVER_ONLY) {
    throw forbidden('You are not the driver of this trip.');
  }

  throw forbidden('The caretaker records attendance on this bus.');
}

export default { mayWorkManifest, assertMayWorkManifest };
