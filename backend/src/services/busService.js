/**
 * Buses.
 *
 * CRUD comes from the factory; what is here is the domain:
 *
 *   - Ownership and contractor must agree, and the contractor must belong to
 *     this school. The schema enforces the first; only a query can check the second.
 *   - A contractor administrator sees their own fleet and nothing else. That is
 *     a relationship check, not a role check (docs/RBAC.md).
 *   - Capacity cannot be cut below the number of children already assigned.
 */
import { Bus } from '../models/Bus.js';
import { assertSeatAvailable } from './entitlementService.js';
import { Contractor } from '../models/Contractor.js';
import { busRepo } from '../repositories/index.js';
import { TenantRepository } from '../repositories/tenantRepository.js';
import { createCrudService } from './crudService.js';
import { capacityFor } from './transportAssignmentService.js';
import { AppError, notFound, conflict } from '../errors/AppError.js';
import { ERROR_CODES } from '../constants/errorCodes.js';
import { AUDIT_ACTION, BUS_OWNERSHIP, BUS_STATUS, CREW_MODE, ENTITLEMENT } from '../constants/domain.js';
import { asEnum, asString, parseFilters } from '../utils/pagination.js';

const crud = createCrudService({
  repo: busRepo,
  resourceType: 'Bus',
  createdAction: AUDIT_ACTION.BUS_CREATED,
  updatedAction: AUDIT_ACTION.BUS_UPDATED,
  label: (doc) => doc?.fleetNumber,
  auditFields: [
    'fleetNumber',
    'registrationNumber',
    'capacity',
    'status',
    'ownershipType',
    'contractorId',
    'defaultRouteId',
    'defaultDriverId',
    'defaultCaretakerId',
    /*
     * Audited because it decides who may touch the student manifest on this
     * vehicle. A change from `DRIVER_AND_CARETAKER` to `DRIVER_ONLY` hands the
     * driver attendance permissions, and a permission change that nobody can
     * find afterwards is the kind this product does not have.
     */
    'crewMode',
  ],
});

/**
 * Narrow a query to the caller's own contractor, when they have one.
 *
 * A school admin has no contractor and sees the whole fleet; a contractor
 * administrator sees only theirs. The fragment itself now comes from
 * `scopeService`, which `busRepo` already applies — this helper remains for
 * the two reads below that hold the Bus model directly, and so that the rule
 * has exactly one definition (`PL-28`). It used to have two, and the eight
 * services without one were the bug.
 */
const contractorScope = (ctx) => (ctx.scope ? ctx.scope.filterFor('Bus') : {});

/** Ownership and contractor must agree, and the contractor must be ours. */
async function validateOwnership(ctx, { ownershipType, contractorId }) {
  if (ownershipType === BUS_OWNERSHIP.CONTRACTOR) {
    if (!contractorId) {
      throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'A contractor-owned bus needs a contractor.');
    }

    // Scoped lookup: naming another school's contractor must read as "not found".
    const contractor = await Contractor.findOne({ _id: contractorId, schoolId: ctx.schoolId })
      .select('_id isActive name')
      .lean();

    if (!contractor) throw notFound('Contractor');
    if (!contractor.isActive) {
      throw conflict('That contractor is no longer active.');
    }
    return;
  }

  if (contractorId) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'A school-owned bus must not have a contractor.');
  }
}

export function listBuses(ctx, query) {
  const filters = parseFilters(query, {
    status: asEnum(Object.values(BUS_STATUS)),
    ownershipType: asEnum(Object.values(BUS_OWNERSHIP)),
    contractorId: asString,
  });

  return busRepo.list(ctx, {
    // Contractor scope last: it must win over a contractorId in the query string.
    filter: { ...filters, ...contractorScope(ctx) },
    query,
    populate: [
      { path: 'contractorId', select: 'name publicId' },
      { path: 'defaultRouteId', select: 'name code publicId' },
    ],
    defaultSort: { fleetNumber: 1 },
  });
}

/**
 * One bus, with its seat usage.
 *
 * `chassisNumber` is `select: false` on the model and stays that way here — it
 * identifies the vehicle to authorities and belongs behind an explicit,
 * permission-checked read, not in the panel every admin opens.
 */
export async function getBus(ctx, id) {
  const bus = await busRepo.findOne(ctx, {
    ...contractorScope(ctx),
    // Accepts either a publicId or an ObjectId in the URL (ADR-017).
    ...TenantRepository.identify(id),
  }, {
    populate: [
      { path: 'contractorId', select: 'name publicId contactPerson phone' },
      { path: 'defaultRouteId', select: 'name code publicId' },
      { path: 'defaultDriverId', select: 'firstName lastName publicId phone' },
      { path: 'defaultCaretakerId', select: 'firstName lastName publicId phone' },
    ],
  });

  if (!bus) throw notFound('Bus');

  return { ...bus, seats: await capacityFor(ctx, bus._id) };
}

export async function createBus(ctx, data, { req } = {}) {
  await assertSeatAvailable(ctx.schoolId, ENTITLEMENT.BUSES);
  await validateOwnership(ctx, data);

  /*
   * A contractor administrator can only add buses to their own fleet. Without
   * this they could create one under another contractor and then, because list
   * queries are contractor-scoped, lose sight of it entirely.
   */
  if (ctx.actor?.contractorId && String(data.contractorId) !== String(ctx.actor.contractorId)) {
    throw new AppError(ERROR_CODES.FORBIDDEN, 'You can only add buses to your own fleet.');
  }

  return crud.create(ctx, data, { req });
}

export async function updateBus(ctx, id, data, { req } = {}) {
  const existing = await busRepo.findByIdOrFail(ctx, id);

  if (ctx.actor?.contractorId && String(existing.contractorId) !== String(ctx.actor.contractorId)) {
    throw new AppError(ERROR_CODES.FORBIDDEN, 'That bus belongs to another contractor.');
  }

  /*
   * Ownership is only re-validated when one of the two fields is being changed.
   *
   * Read each field with `in` rather than `??`: moving a bus back from a
   * contractor to the school sends `contractorId: null`, and `??` treated that
   * null as "not supplied" and fell back to the contractor already on the
   * record — so the change validated against the old owner and was refused as
   * "a school-owned bus must not have a contractor". An absent key still means
   * unchanged; an explicit null now means cleared.
   */
  if (data.ownershipType !== undefined || data.contractorId !== undefined) {
    await validateOwnership(ctx, {
      ownershipType: 'ownershipType' in data ? data.ownershipType : existing.ownershipType,
      contractorId: 'contractorId' in data ? data.contractorId : existing.contractorId,
    });
  }

  /*
   * Shrinking a bus below the number of children already assigned would create
   * an over-capacity state silently. Refuse, and let the office move children
   * off first.
   */
  if (data.capacity !== undefined && data.capacity < existing.capacity) {
    const seats = await capacityFor(ctx, existing._id);
    if (data.capacity < seats.assigned) {
      throw conflict(
        `${seats.assigned} students are assigned to this bus. Reassign them before reducing capacity to ${data.capacity}.`,
        ERROR_CODES.CAPACITY_EXCEEDED,
        { assigned: seats.assigned, requestedCapacity: data.capacity },
      );
    }
  }

  /*
   * Crew mode and caretaker have to agree after the update, not before it.
   *
   * Both arrive in the same form, so a school converting a forty-seater into a
   * one-person van sends `crewMode: DRIVER_ONLY` and `defaultCaretakerId: null`
   * together and must be allowed through. Only the combination that would
   * leave a caretaker attached to a driver-only vehicle is refused — the model
   * refuses it too, but a `findOneAndUpdate` does not run document validators,
   * so the check that the user actually sees has to be here.
   */
  const nextCrewMode = 'crewMode' in data ? data.crewMode : existing.crewMode;
  const nextCaretakerId =
    'defaultCaretakerId' in data ? data.defaultCaretakerId : existing.defaultCaretakerId;

  if (nextCrewMode === CREW_MODE.DRIVER_ONLY && nextCaretakerId) {
    throw conflict(
      'A driver-only bus cannot have a caretaker. Clear the caretaker in the same change, or leave the crew mode alone.',
    );
  }

  return crud.update(ctx, id, data, { req });
}

/** Seat usage across the fleet — the "can this route take another child" view. */
export async function fleetCapacity(ctx) {
  const buses = await Bus.find({ schoolId: ctx.schoolId, ...contractorScope(ctx) })
    .select('_id fleetNumber capacity status')
    .sort({ fleetNumber: 1 })
    .lean();

  return Promise.all(
    buses.map(async (bus) => ({
      ...(await capacityFor(ctx, bus._id)),
      status: bus.status,
    })),
  );
}

export { crud as busCrud };
export default { listBuses, getBus, createBus, updateBus, fleetCapacity };
