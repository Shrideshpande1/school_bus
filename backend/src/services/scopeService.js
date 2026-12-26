/**
 * Relationship scoping — the boundary *below* the tenant.
 *
 * `resolveTenant` and `TenantRepository.scope` answer "which school?". They do
 * not answer "which contractor?", and for a contractor administrator that is
 * the question that matters: two haulage firms working for the same school are
 * commercial rivals inside one tenant.
 *
 * Before this module the answer was copied by hand. `busService` had its own
 * `contractorScope()`, `trackingService` had a second one, and the other eight
 * services had none — so a contractor could list every rival's drivers,
 * caretakers, devices, routes, stops and trips (`CO-02`, `CO-03`). A guard that
 * has to be remembered in each service is a guard that will be forgotten in the
 * next one.
 *
 * So it is resolved once per request, in `resolveTenant`, and applied in the
 * repository where `schoolId` already is. Two properties make it hold:
 *
 *   - **Default-deny.** A collection with no declared path to the principal
 *     returns nothing, rather than everything. Adding a collection without
 *     thinking about contractors fails closed.
 *   - **Declared in one table.** `CONTRACTOR_REACH` below is the whole policy,
 *     and `scope.test.js` asserts every repository is either in it or
 *     unreachable by the permissions a contractor actually holds.
 *
 * Nothing here applies to a school administrator or a transport manager: they
 * have no `contractorId`, `resolveFor` returns null, and the repository behaves
 * exactly as it did.
 */
import mongoose from 'mongoose';
import { Bus, Trip } from '../models/index.js';
import { BUS_OWNERSHIP } from '../constants/domain.js';

/**
 * How far back a trip still counts as evidence that a contractor serves a
 * route.
 *
 * A contractor's routes are the ones their buses are assigned to. That misses
 * a bus sent down somebody else's route for a fortnight's cover, which is
 * common enough to matter and would otherwise leave the crew's own trip
 * pointing at a route the office cannot open. Thirty days of trips closes it
 * without turning the lookup into a scan of the year.
 */
const ROUTE_WINDOW_DAYS = 30;

const oid = (value) => new mongoose.Types.ObjectId(String(value));

/** A filter that matches nothing, for a collection this principal cannot reach. */
const MATCHES_NOTHING = Object.freeze({ _id: { $in: [] } });

/**
 * The policy, keyed by `TenantRepository.resourceName`.
 *
 * `filter` narrows reads. `stamp` is forced onto every write, so a contractor
 * can neither create a driver belonging to a rival nor hand one of their own
 * away. `creatable` says whether the collection may be created in at all —
 * separate from `stamp`, because a contractor may *update* a bus and must
 * never *create* one.
 */
const CONTRACTOR_REACH = Object.freeze({
  Contractor: { filter: ({ contractorId }) => ({ _id: contractorId }) },
  Bus: {
    filter: ({ contractorId }) => ({ contractorId }),
    stamp: ({ contractorId }) => ({ contractorId }),
  },
  Driver: {
    filter: ({ contractorId }) => ({ contractorId }),
    stamp: ({ contractorId }) => ({ contractorId, employmentType: BUS_OWNERSHIP.CONTRACTOR }),
    creatable: true,
  },
  Caretaker: {
    filter: ({ contractorId }) => ({ contractorId }),
    stamp: ({ contractorId }) => ({ contractorId, employmentType: BUS_OWNERSHIP.CONTRACTOR }),
    creatable: true,
  },
  /*
   * A device is stamped by the bus it is registered against, which is not a
   * constant, so `deviceService` resolves that bus through the scoped bus
   * repository instead. There is nothing to force here.
   */
  Device: { filter: ({ busIds }) => ({ busId: { $in: busIds } }), creatable: true },
  Route: { filter: ({ routeIds }) => ({ _id: { $in: routeIds } }) },
  Stop: { filter: ({ routeIds }) => ({ routeId: { $in: routeIds } }) },
  /*
   * Trips have no repository — `tripService` holds the Trip model directly —
   * so this entry is read by that service rather than by the repository. It
   * lives here anyway: the policy should be in one table even where its
   * enforcement is not.
   */
  Trip: { filter: ({ busIds }) => ({ busId: { $in: busIds } }) },
  /*
   * A contractor sees incidents on their own vehicles and may report one —
   * it is their bus and often their driver standing next to it. They cannot
   * resolve one: `incident.resolve` is not in their bundle, so the write is
   * refused a layer above this, and what they create is narrowed to their own
   * buses by the filter rather than by trusting the `busId` they sent.
   */
  VehicleIncident: {
    filter: ({ busIds }) => ({ busId: { $in: busIds } }),
    creatable: true,
  },
});

/** The collections a contractor administrator may reach at all. */
export const CONTRACTOR_REACHABLE = Object.freeze(Object.keys(CONTRACTOR_REACH));

/**
 * A resolved scope: the ids this principal reaches, and the filter each
 * collection is narrowed by.
 */
export class RelationshipScope {
  constructor({ contractorId, busIds, routeIds }) {
    this.contractorId = contractorId;
    this.busIds = Object.freeze(busIds);
    this.routeIds = Object.freeze(routeIds);
  }

  /** Default-deny. An undeclared collection returns nothing. */
  filterFor(resourceName) {
    const entry = CONTRACTOR_REACH[resourceName];
    return entry ? entry.filter(this) : MATCHES_NOTHING;
  }

  /** Fields forced onto a write, or null where there is nothing to force. */
  stampFor(resourceName) {
    const entry = CONTRACTOR_REACH[resourceName];
    return entry?.stamp ? entry.stamp(this) : null;
  }

  /** Whether this principal may create in the collection at all. */
  mayCreate(resourceName) {
    return CONTRACTOR_REACH[resourceName]?.creatable === true;
  }
}

/**
 * Resolve the scope for a principal, or null when they are not narrowed by a
 * relationship.
 *
 * Two indexed queries, and only for a contractor: `{schoolId, contractorId}`
 * exists on `buses`, and the trip lookup rides the `{schoolId, busId,
 * serviceDate, …}` index. Worth a cache keyed on the contractor if contractor
 * traffic ever grows; it is two queries against small result sets today, and a
 * stale cache here would be a correctness bug rather than a slow page.
 */
export async function resolveFor({ schoolId, principal }) {
  const contractorId = principal?.contractorId;
  if (!schoolId || !contractorId) return null;

  const buses = await Bus.find({ schoolId, contractorId }).select('_id defaultRouteId').lean();
  const busIds = buses.map((bus) => bus._id);

  const since = new Date(Date.now() - ROUTE_WINDOW_DAYS * 86_400_000);
  const servedRouteIds = busIds.length
    ? await Trip.distinct('routeId', {
        schoolId,
        busId: { $in: busIds },
        serviceDate: { $gte: since },
      })
    : [];

  const routeIds = [
    ...new Map(
      [...buses.map((bus) => bus.defaultRouteId), ...servedRouteIds]
        .filter(Boolean)
        .map((id) => [String(id), oid(id)]),
    ).values(),
  ];

  return new RelationshipScope({ contractorId: oid(contractorId), busIds, routeIds });
}

export default { resolveFor, RelationshipScope, CONTRACTOR_REACHABLE };
