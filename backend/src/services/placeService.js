/**
 * Places, and the distances between them.
 *
 * Three questions, all of which need a child's home as a point rather than as
 * a line of text:
 *
 *   - which stop on which route is nearest this home;
 *   - how far is the home from the stop the child was actually given;
 *   - which children are stranded — assigned to a stop nowhere near them.
 *
 * None of them could be asked before, because a child had no location at all;
 * the only geography was a stop somebody picked from a list by hand. A wrong
 * pick is invisible until a four-year-old is expected to walk a kilometre in
 * the dark, so this exists to make the mistake visible at the moment it is
 * made.
 *
 * Distances are straight-line. Road distance needs a routing API call per
 * candidate and the answer here only has to rank a handful of stops and flag
 * an obvious error — an "as the crow flies" kilometre is never a comfortable
 * walk either way.
 */
import { RouteStop } from '../models/RouteStop.js';
import { Student } from '../models/Student.js';
import { TransportAssignment, assignmentInForceAt } from '../models/TransportAssignment.js';
import { distanceMeters, fromPoint } from '../utils/geo.js';
import { notFound } from '../errors/AppError.js';

/**
 * How far a child may reasonably be from their stop before somebody should
 * look again.
 *
 * Not a rule the server enforces — a village with one road has stops a
 * kilometre apart and that is simply the truth there. It is the threshold at
 * which a screen says "check this", which is a different thing from refusing.
 */
export const FAR_FROM_STOP_METERS = 800;

const point = (doc) => (doc?.location ? fromPoint(doc.location) : null);

/**
 * The stops nearest a point, nearest first.
 *
 * @param {object} ctx
 * @param {object} params
 * @param {number} params.lat
 * @param {number} params.lng
 * @param {string} [params.routeId]  only this route's stops
 * @param {number} [params.limit]
 */
export async function nearestStops(ctx, { lat, lng, routeId, limit = 5 }) {
  const home = { lat, lng };

  const stops = await RouteStop.find({
    schoolId: ctx.schoolId,
    isActive: true,
    ...(routeId ? { routeId } : {}),
  })
    .select('name routeId sequence location isSchool landmark')
    .populate('routeId', 'name code')
    .lean();

  return stops
    .map((stop) => ({
      stopId: String(stop._id),
      name: stop.name,
      landmark: stop.landmark ?? null,
      isSchool: Boolean(stop.isSchool),
      sequence: stop.sequence,
      route: stop.routeId
        ? { id: String(stop.routeId._id), name: stop.routeId.name, code: stop.routeId.code }
        : null,
      distanceMeters: Math.round(distanceMeters(home, point(stop) ?? {})),
    }))
    .filter((s) => Number.isFinite(s.distanceMeters))
    .sort((a, b) => a.distanceMeters - b.distanceMeters)
    .slice(0, limit);
}

/**
 * The same question, asked about a child the school already has.
 *
 * Returns `null` when the child has no located home — which is not a failure,
 * only the state every child is in until somebody fills the address in.
 */
export async function nearestStopsForStudent(ctx, studentId, { routeId, limit = 5 } = {}) {
  const student = await Student.findOne({ _id: studentId, schoolId: ctx.schoolId })
    .select('+homeAddress')
    .lean();

  if (!student) throw notFound('Student');

  const home = point(student.homeAddress);
  if (!home) return { home: null, stops: [] };

  return { home, stops: await nearestStops(ctx, { ...home, routeId, limit }) };
}

/**
 * How far each child is from the stop they are actually assigned to.
 *
 * The whole school in one pass, for a screen that answers "did we put anybody
 * somewhere silly". Children with no located home are reported as
 * `unlocated` rather than skipped: an address nobody has filled in is the
 * thing to fix, and leaving it out of the count would hide it.
 */
export async function stopDistanceReport(ctx, { farMeters = FAR_FROM_STOP_METERS } = {}) {
  const assignments = await TransportAssignment.find({
    schoolId: ctx.schoolId,
    ...assignmentInForceAt(new Date()),
  })
    .select('studentId busId pickupStopId dropStopId')
    .populate('pickupStopId', 'name location')
    .lean();

  if (assignments.length === 0) {
    return { far: [], unlocated: [], checked: 0, farMeters };
  }

  const students = await Student.find({
    schoolId: ctx.schoolId,
    _id: { $in: assignments.map((a) => a.studentId) },
  })
    .select('+homeAddress firstName lastName admissionNumber')
    .lean();

  const byId = new Map(students.map((s) => [String(s._id), s]));
  const far = [];
  const unlocated = [];

  for (const assignment of assignments) {
    const student = byId.get(String(assignment.studentId));
    if (!student) continue;

    const name = `${student.firstName ?? ''} ${student.lastName ?? ''}`.trim();
    const row = {
      studentId: String(student._id),
      name,
      admissionNumber: student.admissionNumber,
      stop: assignment.pickupStopId
        ? { id: String(assignment.pickupStopId._id), name: assignment.pickupStopId.name }
        : null,
    };

    const home = point(student.homeAddress);
    const stop = point(assignment.pickupStopId);

    if (!home) {
      unlocated.push(row);
      continue;
    }

    if (!stop) continue;

    const metres = Math.round(distanceMeters(home, stop));
    if (metres > farMeters) far.push({ ...row, distanceMeters: metres });
  }

  return {
    far: far.sort((a, b) => b.distanceMeters - a.distanceMeters),
    unlocated,
    checked: assignments.length,
    farMeters,
  };
}

export default { nearestStops, nearestStopsForStudent, stopDistanceReport, FAR_FROM_STOP_METERS };
