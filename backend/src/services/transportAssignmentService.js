/**
 * Transport assignments (ADR-005, docs/WORKFLOWS.md §7).
 *
 * The rule this service exists to enforce: an assignment is never edited in
 * place. Moving a child to another bus closes the current record with an
 * `effectiveTo` and opens a new one. "Which bus was this child on last Tuesday"
 * stays answerable, which is the question asked when something has gone wrong.
 *
 * Capacity is enforced here too. A forty-seat bus with forty-one children
 * assigned is a safety problem, not a data problem, so the check runs inside the
 * same transaction as the write — two administrators assigning the last seat
 * simultaneously must not both succeed.
 */
import mongoose from 'mongoose';
import {
  TransportAssignment,
  assignmentInForceAt,
  assignmentInForceOnDay,
} from '../models/TransportAssignment.js';
import { Bus } from '../models/Bus.js';
import { Student } from '../models/Student.js';
import { RouteStop } from '../models/RouteStop.js';
import { assignmentRepo } from '../repositories/index.js';
import { recordAudit } from './auditService.js';
import { AppError, notFound, capacityExceeded, conflict } from '../errors/AppError.js';
import { ERROR_CODES } from '../constants/errorCodes.js';
import { ASSIGNMENT_STATUS, ASSIGNMENT_KIND, AUDIT_ACTION } from '../constants/domain.js';
import { supportsTransactions } from '../config/db.js';
import { logger } from '../config/logger.js';

const log = logger.child({ module: 'assignments' });

/**
 * Run `fn` in a transaction when the deployment supports one.
 *
 * Capacity checks and assignment swaps must be atomic. On a replica set they
 * are. On a standalone mongod they cannot be, so the work still happens and the
 * degradation is logged rather than silently accepted — `server.js` warns about
 * this at boot for the same reason.
 */
async function inTransaction(fn) {
  if (!(await supportsTransactions())) {
    log.warn('Running without a transaction: MongoDB is not a replica set.');
    return fn(null);
  }

  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                      */
/* -------------------------------------------------------------------------- */

/** The assignment in force for a student right now, if any. */
export function currentAssignmentFor(ctx, studentId, { at = new Date(), session } = {}) {
  return TransportAssignment.findOne({
    schoolId: ctx.schoolId,
    studentId,
    ...assignmentInForceAt(at),
  })
    .sort({ kind: 1 }) // PERMANENT before TEMPORARY alphabetically; both returned by callers that need them
    .session(session ?? null)
    .lean();
}

/**
 * Every assignment in force for a student, permanent and temporary.
 *
 * The *effective* one is the temporary if present — that is the whole point of a
 * replacement bus — so callers take the first element.
 */
export async function effectiveAssignmentsFor(ctx, studentId, { at = new Date(), detailed = false } = {}) {
  let query = TransportAssignment.find({
    schoolId: ctx.schoolId,
    studentId,
    ...assignmentInForceAt(at),
  });

  /*
   * Opt-in, because most callers want ids and comparing a populated document
   * to an id silently fails. Screens facing a person ask for `detailed`: a
   * parent should read "Latur Market", not "your assigned stop".
   *
   * The selected fields are deliberately narrow — a parent has no business
   * receiving a bus's chassis number alongside its fleet number.
   */
  if (detailed) {
    query = query
      .populate('busId', 'fleetNumber registrationNumber publicId')
      .populate('routeId', 'name code publicId')
      .populate('pickupStopId', 'name sequence publicId')
      .populate('dropStopId', 'name sequence publicId');
  }

  const assignments = await query.lean();

  return assignments.sort((a, b) =>
    a.kind === ASSIGNMENT_KIND.TEMPORARY ? -1 : b.kind === ASSIGNMENT_KIND.TEMPORARY ? 1 : 0,
  );
}

/** Full history for a student, newest first. Never pruned. */
export function assignmentHistoryFor(ctx, studentId) {
  return TransportAssignment.find({ schoolId: ctx.schoolId, studentId })
    .sort({ effectiveFrom: -1 })
    .populate('busId', 'fleetNumber registrationNumber publicId')
    .populate('routeId', 'name code publicId')
    .lean();
}

/**
 * Students assigned to a bus — the basis of a trip manifest.
 *
 * One row per child, always. `assignmentInForceOnDay` matches by overlap, which
 * is deliberate — a bus changed at nine o'clock still counts for that morning's
 * trip — but it means a child reassigned twice in one day matches two or three
 * records that all overlap the same day. Returned as-is, those became two or
 * three manifest rows for one child, and `{tripId, studentId}` is unique, so
 * creating the trip died on a duplicate key with nothing on screen to explain
 * it. A manifest is a list of children, not a list of paperwork.
 *
 * Where a child has several, the one that wins is the one that would be in
 * force now: a temporary reassignment over a permanent one — that is the whole
 * point of a replacement bus — and otherwise the most recently effective.
 *
 * @param {object} [options]
 * @param {Date}   [options.at]        a moment in time
 * @param {Date}   [options.onDay]     a whole calendar day; use this when
 *   building a manifest, because a service date is stored at UTC midnight and
 *   an instant query would exclude any assignment made later that morning
 * @param {'MORNING'|'AFTERNOON'} [options.tripType] narrows to that leg
 */
export async function studentsOnBus(ctx, busId, { at = new Date(), onDay, tripType } = {}) {
  const filter = {
    schoolId: ctx.schoolId,
    busId,
    ...(onDay ? assignmentInForceOnDay(onDay) : assignmentInForceAt(at)),
  };

  if (tripType === 'MORNING') filter.morningTrip = true;
  if (tripType === 'AFTERNOON') filter.afternoonTrip = true;

  const assignments = await TransportAssignment.find(filter)
    .populate('studentId', 'firstName lastName admissionNumber publicId classId sectionId transportInstructions')
    .populate('pickupStopId', 'name sequence publicId')
    .populate('dropStopId', 'name sequence publicId')
    .lean();

  return dedupeByStudent(assignments);
}

/**
 * The assignment governing each of a set of children right now.
 *
 * One query for the lot. The organisation chart draws a page of children at a
 * time and needs each one's current bus beside their name; asking per child
 * would make a class of thirty into thirty round trips.
 *
 * Reuses `dedupeByStudent` rather than restating which assignment wins. A child
 * can hold a PERMANENT and a TEMPORARY at once — a breakdown puts them on a
 * replacement bus without touching the permanent record (ADR-008) — and the
 * temporary one governs. Two copies of that rule is how they come to disagree.
 *
 * @param {object} ctx tenant context
 * @param {Array} studentIds bounded by the caller's page
 * @returns {Promise<Map<string, object>>} studentId (as a string) -> assignment
 */
export async function assignmentsInForceForStudents(ctx, studentIds, { at = new Date() } = {}) {
  if (!studentIds?.length) return new Map();

  const assignments = await TransportAssignment.find({
    schoolId: ctx.schoolId,
    studentId: { $in: studentIds },
    ...assignmentInForceAt(at),
  })
    .select('studentId busId routeId pickupStopId dropStopId kind morningTrip afternoonTrip effectiveFrom')
    // A child may hold a permanent and a temporary assignment at once, so the
    // ceiling is two rows each rather than one.
    .limit(studentIds.length * 2)
    .lean();

  return new Map(
    dedupeByStudent(assignments).map((a) => [String(a.studentId?._id ?? a.studentId), a]),
  );
}

/** Keep the assignment that should govern the trip, one per child. */
function dedupeByStudent(assignments) {
  const best = new Map();

  for (const assignment of assignments) {
    const key = String(assignment.studentId?._id ?? assignment.studentId);
    const held = best.get(key);
    if (!held || supersedes(assignment, held)) best.set(key, assignment);
  }

  return [...best.values()];
}

const supersedes = (candidate, held) => {
  const candidateTemporary = candidate.kind === ASSIGNMENT_KIND.TEMPORARY;
  const heldTemporary = held.kind === ASSIGNMENT_KIND.TEMPORARY;

  if (candidateTemporary !== heldTemporary) return candidateTemporary;

  return new Date(candidate.effectiveFrom).getTime() > new Date(held.effectiveFrom).getTime();
};

/* -------------------------------------------------------------------------- */
/* Capacity                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Seats taken and seats remaining on a bus.
 *
 * Counts assignments in force, not boarding events: capacity is about who is
 * entitled to a seat, not who happens to be aboard today.
 */
export async function capacityFor(ctx, busId, { at = new Date(), session, excludeAssignmentId } = {}) {
  const bus = await Bus.findOne({ _id: busId, schoolId: ctx.schoolId })
    .select('capacity fleetNumber')
    .session(session ?? null)
    .lean();

  if (!bus) throw notFound('Bus');

  const filter = { schoolId: ctx.schoolId, busId, ...assignmentInForceAt(at) };
  if (excludeAssignmentId) filter._id = { $ne: excludeAssignmentId };

  const assigned = await TransportAssignment.countDocuments(filter).session(session ?? null);

  return {
    busId: String(busId),
    fleetNumber: bus.fleetNumber,
    capacity: bus.capacity,
    assigned,
    available: Math.max(0, bus.capacity - assigned),
    isFull: assigned >= bus.capacity,
  };
}

/* -------------------------------------------------------------------------- */
/* Writes                                                                     */
/* -------------------------------------------------------------------------- */

/** Both stops must belong to the route the child is being assigned to. */
async function assertStopsOnRoute(ctx, { routeId, pickupStopId, dropStopId }, session) {
  const stops = await RouteStop.find({
    schoolId: ctx.schoolId,
    routeId,
    _id: { $in: [pickupStopId, dropStopId] },
  })
    .session(session ?? null)
    .lean();

  const found = new Set(stops.map((s) => String(s._id)));

  if (!found.has(String(pickupStopId))) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'The pickup stop is not on that route.');
  }
  if (!found.has(String(dropStopId))) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'The drop-off stop is not on that route.');
  }
}

/**
 * Assign a student to a bus.
 *
 * If the student already has an active permanent assignment it is closed first,
 * in the same transaction — which is how a bus change preserves history instead
 * of overwriting it.
 *
 * @param {object} params
 * @param {boolean} [params.allowOverCapacity] requires an explicit, audited override
 */
export function assignStudent(ctx, params, { req } = {}) {
  const {
    studentId,
    busId,
    routeId,
    pickupStopId,
    dropStopId,
    effectiveFrom = new Date(),
    morningTrip = true,
    afternoonTrip = true,
    kind = ASSIGNMENT_KIND.PERMANENT,
    notes,
    allowOverCapacity = false,
  } = params;

  return inTransaction(async (session) => {
    const student = await Student.findOne({ _id: studentId, schoolId: ctx.schoolId })
      .select('firstName lastName publicId usesTransport isActive')
      .session(session)
      .lean();

    if (!student) throw notFound('Student');
    if (!student.isActive) {
      throw conflict('That student is no longer enrolled.');
    }

    await assertStopsOnRoute(ctx, { routeId, pickupStopId, dropStopId }, session);

    /*
     * Capacity, inside the transaction. Checking outside it would let two
     * administrators assign the last seat at the same moment and both succeed.
     */
    const capacity = await capacityFor(ctx, busId, { session });
    if (capacity.isFull && !allowOverCapacity) {
      throw capacityExceeded(capacity.capacity);
    }

    /* Close the existing permanent assignment rather than editing it. */
    let previous = null;
    if (kind === ASSIGNMENT_KIND.PERMANENT) {
      previous = await TransportAssignment.findOneAndUpdate(
        {
          schoolId: ctx.schoolId,
          studentId,
          kind: ASSIGNMENT_KIND.PERMANENT,
          status: ASSIGNMENT_STATUS.ACTIVE,
          effectiveTo: null,
        },
        {
          $set: {
            effectiveTo: effectiveFrom,
            status: ASSIGNMENT_STATUS.ENDED,
            endedBy: req?.user?.id,
            endedReason: 'Replaced by a new assignment',
          },
        },
        { new: false, session },
      ).lean();
    }

    const [assignment] = await TransportAssignment.create(
      [
        {
          schoolId: ctx.schoolId,
          studentId,
          busId,
          routeId,
          pickupStopId,
          dropStopId,
          kind,
          effectiveFrom,
          morningTrip,
          afternoonTrip,
          notes,
          createdBy: req?.user?.id,
          status: ASSIGNMENT_STATUS.ACTIVE,
        },
      ],
      session ? { session } : {},
    );

    await recordAudit({
      action: AUDIT_ACTION.ASSIGNMENT_CREATED,
      req,
      schoolId: ctx.schoolId,
      target: { type: 'TransportAssignment', id: assignment._id, publicId: assignment.publicId },
      context: {
        student: student.publicId,
        busId: String(busId),
        kind,
        replacedAssignment: previous ? String(previous._id) : null,
        overCapacity: capacity.isFull && allowOverCapacity,
      },
      session,
    });

    /*
     * Recomputed after the write. `capacity` above is the pre-check snapshot,
     * and returning it would tell the UI the bus still has the seat this call
     * just took.
     */
    const seats = await capacityFor(ctx, busId, { session });

    return { assignment, previous, capacity: seats };
  });
}

/**
 * End an assignment.
 *
 * Closes it with an `effectiveTo`; the record itself is never removed. A child
 * who left the school still has a transport history, and that history is what a
 * school produces when asked about an incident months later.
 */
export async function endAssignment(ctx, assignmentId, { reason, effectiveTo = new Date(), req } = {}) {
  const assignment = await assignmentRepo.findByIdOrFail(ctx, assignmentId, { lean: false });

  if (assignment.effectiveTo) {
    throw conflict('That assignment has already ended.');
  }
  if (effectiveTo < assignment.effectiveFrom) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'An assignment cannot end before it begins.');
  }

  assignment.effectiveTo = effectiveTo;
  assignment.status = ASSIGNMENT_STATUS.ENDED;
  assignment.endedBy = req?.user?.id;
  assignment.endedReason = reason;
  await assignment.save();

  await recordAudit({
    action: AUDIT_ACTION.ASSIGNMENT_ENDED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'TransportAssignment', id: assignment._id, publicId: assignment.publicId },
    context: { reason, effectiveTo },
  });

  return assignment.toObject();
}

/**
 * Move every student from one bus to another temporarily — the breakdown
 * workflow (docs/WORKFLOWS.md §3).
 *
 * Creates TEMPORARY assignments and leaves the permanent ones untouched, so
 * when the temporary records lapse the normal arrangement is simply in force
 * again. There is no restore step anyone could forget to run.
 */
export function transferBusTemporarily(ctx, { fromBusId, toBusId, until, incidentId, reason, req }) {
  return inTransaction(async (session) => {
    const [fromBus, toBus] = await Promise.all([
      Bus.findOne({ _id: fromBusId, schoolId: ctx.schoolId }).select('fleetNumber').session(session).lean(),
      Bus.findOne({ _id: toBusId, schoolId: ctx.schoolId }).select('fleetNumber capacity').session(session).lean(),
    ]);

    if (!fromBus) throw notFound('Original bus');
    if (!toBus) throw notFound('Replacement bus');
    if (String(fromBusId) === String(toBusId)) {
      throw conflict('The replacement bus must be a different vehicle.');
    }

    const affected = await TransportAssignment.find({
      schoolId: ctx.schoolId,
      busId: fromBusId,
      ...assignmentInForceAt(),
    })
      .session(session)
      .lean();

    if (affected.length === 0) {
      return { transferred: [], affectedCount: 0, fromBus, toBus };
    }

    /*
     * The replacement must have room for everyone. Half a bus-load transferred
     * and half left behind is worse than refusing and letting the office choose
     * a different vehicle.
     */
    const capacity = await capacityFor(ctx, toBusId, { session });
    if (affected.length > capacity.available) {
      throw capacityExceeded(capacity.capacity);
    }

    const temporaries = affected.map((a) => ({
      schoolId: ctx.schoolId,
      studentId: a.studentId,
      busId: toBusId,
      // The replacement bus runs the same route and stops.
      routeId: a.routeId,
      pickupStopId: a.pickupStopId,
      dropStopId: a.dropStopId,
      kind: ASSIGNMENT_KIND.TEMPORARY,
      replacesAssignmentId: a._id,
      incidentId,
      effectiveFrom: new Date(),
      effectiveTo: until ?? null,
      morningTrip: a.morningTrip,
      afternoonTrip: a.afternoonTrip,
      status: ASSIGNMENT_STATUS.ACTIVE,
      createdBy: req?.user?.id,
      notes: reason,
    }));

    // `ordered: true` is required by Mongoose for a multi-document create in a session.
    const created = await TransportAssignment.create(temporaries, session ? { session, ordered: true } : {});

    await recordAudit({
      action: AUDIT_ACTION.ASSIGNMENT_CREATED,
      req,
      schoolId: ctx.schoolId,
      target: { type: 'Bus', id: toBusId, label: toBus.fleetNumber },
      context: {
        kind: 'TEMPORARY_TRANSFER',
        fromBus: fromBus.fleetNumber,
        toBus: toBus.fleetNumber,
        studentCount: created.length,
        incidentId: incidentId ? String(incidentId) : null,
        reason,
      },
      session,
    });

    return { transferred: created, affectedCount: created.length, fromBus, toBus };
  });
}

export default {
  currentAssignmentFor,
  effectiveAssignmentsFor,
  assignmentHistoryFor,
  studentsOnBus,
  capacityFor,
  assignStudent,
  endAssignment,
  transferBusTemporarily,
};
