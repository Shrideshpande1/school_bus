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
import { Contractor } from '../models/Contractor.js';
import { busRepo } from '../repositories/index.js';
import { TenantRepository } from '../repositories/tenantRepository.js';
import { createCrudService } from './crudService.js';
import { capacityFor } from './transportAssignmentService.js';
import { AppError, notFound, conflict } from '../errors/AppError.js';
import { ERROR_CODES } from '../constants/errorCodes.js';
import { AUDIT_ACTION, BUS_OWNERSHIP, BUS_STATUS } from '../constants/domain.js';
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
  ],
});

/**
 * Narrow a query to the caller's own contractor, when they have one.
 *
 * A school admin has no `contractorId` and sees the whole fleet; a contractor
 * administrator sees only theirs. Applied to every list and read below, so
 * there is no path that forgets it.
 */
const contractorScope = (ctx) => (ctx.actor?.contractorId ? { contractorId: ctx.actor.contractorId } : {});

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

  // Ownership is only re-validated when one of the two fields is being changed.
  if (data.ownershipType !== undefined || data.contractorId !== undefined) {
    await validateOwnership(ctx, {
      ownershipType: data.ownershipType ?? existing.ownershipType,
      contractorId: data.contractorId ?? existing.contractorId,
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
