/**
 * The tool catalogue — what the assistant can find out, and on whose authority.
 *
 * This file is the contract, in the way `orgChart/nodes.js` is the contract for
 * the chart. Three things depend on it and none of them should own it: the
 * resolver fills a tool's arguments from a matched phrase, the planner declares
 * a subset of these to the model, and the composer turns a result into English.
 *
 * Three rules hold for every entry, and they are what make the feature safe:
 *
 * 1. **It wraps a service that already exists.** No tool reaches a model or a
 *    collection directly. The tenant boundary, the relationship scope and the
 *    "not found" that refuses to confirm another school's records all live in
 *    `tenantRepository.scope()`, below everything here. Writing a query in this
 *    file would step over all of it, which is why none is written.
 *
 * 2. **It declares the permission it needs, beside its handler.** The planner
 *    omits a tool the asker cannot use from the declaration set entirely, so
 *    the model is never told the capability exists. Default-deny, the same
 *    shape as `scopeService.filterFor()`: a caller with no path to something
 *    sees nothing rather than everything.
 *
 * 3. **It returns a shape, not a document.** Mongo documents carry fields the
 *    model has no business reading and that cost tokens we cannot spare. Each
 *    handler projects what the question needs and drops the rest.
 *
 * Nothing here writes. There is no write tool in the catalogue and that is the
 * enforcement, not a convention — the assistant cannot create a trip because
 * there is no function that would.
 */
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { TenantRepository } from '../../repositories/tenantRepository.js';
import {
  busRepo,
  caretakerRepo,
  classRepo,
  contractorRepo,
  driverRepo,
  routeRepo,
  studentRepo,
} from '../../repositories/index.js';
import { notFound } from '../../errors/AppError.js';

import * as orgChart from '../orgChart/index.js';
import * as studentService from '../studentService.js';
import * as busService from '../busService.js';
import * as routeService from '../routeService.js';
import * as tripService from '../tripService.js';
import * as trackingService from '../trackingService.js';
import * as transportAssignmentService from '../transportAssignmentService.js';
import * as dashboardService from '../dashboardService.js';
import * as reportService from '../reportService.js';
import * as incidentService from '../incidentService.js';
import * as emergencyService from '../emergencyService.js';
import * as deviationService from '../deviationService.js';
import * as billingService from '../billingService.js';

/* -------------------------------------------------------------------------- */
/* Shaping helpers                                                            */
/* -------------------------------------------------------------------------- */

const name = (p) => (p ? `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() || null : null);
const sid = (v) => (v ? String(v) : null);

/**
 * A link back to the screen that owns the record.
 *
 * Every answer carries these. It is the difference between a chatbot that
 * replaces the product and one that is a way into it — and it is the honest
 * response to the fact that a generated sentence can be wrong: the record
 * itself is one click away, and the record is the truth.
 */
const link = (label, to) => ({ label, to });

const busRef = (bus) =>
  bus
    ? {
        id: sid(bus._id),
        publicId: bus.publicId,
        fleetNumber: bus.fleetNumber,
        registration: bus.registrationNumber,
        link: link(bus.fleetNumber ?? 'Bus', `/buses/${bus.publicId ?? sid(bus._id)}`),
      }
    : null;

const personRef = (p, prefix) =>
  p
    ? {
        id: sid(p._id),
        publicId: p.publicId,
        name: name(p),
        phone: p.phone ?? null,
        email: p.email ?? null,
        link: link(name(p) ?? 'Person', `/${prefix}/${p.publicId ?? sid(p._id)}`),
      }
    : null;

/** Resolve a bus by publicId, fleet number, registration or ObjectId. */
async function resolveBus(ctx, ref) {
  const term = String(ref ?? '').trim();
  if (!term) throw notFound('Bus');

  const direct = await busRepo.findOne(ctx, TenantRepository.identify(term));
  if (direct) return direct;

  /*
   * Fall back to how a person actually refers to a bus. "Bus 7" is a fleet
   * number, not an identifier, and an office that has to type `BUS-7F3K9Q`
   * to ask a question has not been given anything.
   */
  const { items } = await busRepo.list(ctx, { query: { q: term, limit: 2 } });
  if (items.length === 1) return items[0];
  if (items.length > 1) {
    const exact = items.find(
      (b) => String(b.fleetNumber ?? '').toLowerCase() === term.toLowerCase(),
    );
    if (exact) return exact;
  }
  throw notFound('Bus');
}

/** Resolve a student by publicId, admission number, ObjectId or exact name. */
async function resolveStudent(ctx, ref) {
  const term = String(ref ?? '').trim();
  if (!term) throw notFound('Student');

  const direct = await studentRepo.findOne(ctx, TenantRepository.identify(term));
  if (direct) return direct;

  const { items } = await studentRepo.list(ctx, { query: { q: term, limit: 5 } });
  if (items.length === 1) return items[0];
  if (items.length > 1) {
    /*
     * Several children match. Returning the first would be a guess, and a
     * guess about which child is on which bus is the one guess this product
     * must never make. The caller turns this into "which did you mean?".
     */
    const err = notFound('Student');
    err.details = {
      ambiguous: items.map((s) => ({
        publicId: s.publicId,
        name: name(s),
        admissionNumber: s.admissionNumber,
      })),
    };
    throw err;
  }
  throw notFound('Student');
}

/* -------------------------------------------------------------------------- */
/* The catalogue                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Each entry:
 *   permission  what the asker must hold; the planner hides the tool otherwise
 *   describe    the function declaration handed to the model
 *   run         (ctx, args) -> a shaped result
 *
 * `describe.parameters` follows the OpenAPI subset Gemini accepts. Keep them
 * small: every declaration is tokens spent on every call, and the free tier
 * charges for the menu whether or not anything is ordered from it.
 */
export const TOOLS = Object.freeze({
  /* --- finding things ---------------------------------------------------- */

  search_anything: {
    permission: P.ORG_CHART_VIEW,
    describe: {
      name: 'search_anything',
      description:
        'Find any record in the school by name or identifier — student, bus, driver, caretaker, teacher, route, stop, class, contractor or device. Use this when the question names something but it is not clear what kind of thing it is.',
      parameters: {
        type: 'object',
        properties: {
          q: { type: 'string', description: 'The name or identifier to look for.' },
          kinds: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Optional. Narrow to these kinds: STUDENT, BUS, DRIVER, CARETAKER, TEACHER, ROUTE, STOP, CLASS, CONTRACTOR, DEVICE.',
          },
        },
        required: ['q'],
      },
    },
    run: async (ctx, { q, kinds = [] }) => {
      const { matches } = await orgChart.searchChart(ctx, { q, kinds, limit: 10 });
      return {
        matches: matches.map((m) => ({
          kind: m.kind,
          label: m.label,
          publicId: m.publicId ?? null,
          detail: m.detail ?? null,
        })),
      };
    },
  },

  /* --- students ---------------------------------------------------------- */

  get_student: {
    permission: P.STUDENT_VIEW,
    describe: {
      name: 'get_student',
      description:
        'One student with their class and their transport: which bus they are on, which route, and their pickup and drop stops. Use this for "which bus is X on".',
      parameters: {
        type: 'object',
        properties: {
          student: {
            type: 'string',
            description: 'Student name, admission number or public id (STU-…).',
          },
        },
        required: ['student'],
      },
    },
    run: async (ctx, { student }) => {
      const found = await resolveStudent(ctx, student);
      const [full, assignments] = await Promise.all([
        studentService.getStudent(ctx, found._id),
        transportAssignmentService.effectiveAssignmentsFor(ctx, found._id, { detailed: true }),
      ]);

      return {
        student: {
          name: name(full),
          publicId: full.publicId,
          admissionNumber: full.admissionNumber ?? null,
          class: full.classId?.name ?? null,
          section: full.sectionName ?? null,
          link: link(name(full) ?? 'Student', `/students/${full.publicId}`),
        },
        transport: (Array.isArray(assignments) ? assignments : [assignments])
          .filter(Boolean)
          .map((a) => ({
            kind: a.assignmentType ?? null,
            bus: busRef(a.busId),
            route: a.routeId?.name ?? null,
            pickupStop: a.pickupStopId?.name ?? null,
            dropStop: a.dropStopId?.name ?? null,
            morning: a.morningTrip ?? null,
            afternoon: a.afternoonTrip ?? null,
            until: a.effectiveTo ?? null,
          })),
      };
    },
  },

  students_on_bus: {
    permission: P.STUDENT_VIEW,
    describe: {
      name: 'students_on_bus',
      description:
        'Every student currently assigned to a bus, with their stops. Use this for "who is on bus 7".',
      parameters: {
        type: 'object',
        properties: {
          bus: { type: 'string', description: 'Fleet number, registration or public id.' },
          tripType: { type: 'string', description: 'Optional: MORNING or AFTERNOON.' },
        },
        required: ['bus'],
      },
    },
    run: async (ctx, { bus, tripType }) => {
      const found = await resolveBus(ctx, bus);
      const rows = await transportAssignmentService.studentsOnBus(ctx, found._id, { tripType });

      return {
        bus: busRef(found),
        count: rows.length,
        students: rows.map((a) => ({
          name: name(a.studentId),
          publicId: a.studentId?.publicId ?? null,
          admissionNumber: a.studentId?.admissionNumber ?? null,
          pickupStop: a.pickupStopId?.name ?? null,
          dropStop: a.dropStopId?.name ?? null,
        })),
      };
    },
  },

  /* --- fleet ------------------------------------------------------------- */

  get_bus: {
    permission: P.BUS_VIEW,
    describe: {
      name: 'get_bus',
      description:
        'One bus with its driver, caretaker, route, owner and seat usage. Use this for "who drives bus 7" and "how full is bus 7".',
      parameters: {
        type: 'object',
        properties: {
          bus: { type: 'string', description: 'Fleet number, registration or public id.' },
        },
        required: ['bus'],
      },
    },
    run: async (ctx, { bus }) => {
      const found = await resolveBus(ctx, bus);
      const full = await busService.getBus(ctx, found._id);

      return {
        bus: busRef(full),
        status: full.status,
        crewMode: full.crewMode ?? null,
        capacity: full.capacity ?? null,
        seats: full.seats ?? null,
        driver: personRef(full.defaultDriverId, 'drivers'),
        caretaker: personRef(full.defaultCaretakerId, 'caretakers'),
        route: full.defaultRouteId
          ? {
              name: full.defaultRouteId.name,
              code: full.defaultRouteId.code,
              link: link(full.defaultRouteId.name, `/routes/${full.defaultRouteId.publicId}`),
            }
          : null,
        operator: full.contractorId
          ? { name: full.contractorId.name, phone: full.contractorId.phone ?? null }
          : 'Owned by the school',
      };
    },
  },

  list_buses: {
    permission: P.BUS_VIEW,
    describe: {
      name: 'list_buses',
      description: 'The fleet, with each bus’s status and crew. Use for "how many buses" or "list the buses".',
      parameters: {
        type: 'object',
        properties: {
          status: { type: 'string', description: 'Optional: ACTIVE, MAINTENANCE, RETIRED.' },
        },
      },
    },
    run: async (ctx, { status } = {}) => {
      const { items, total } = await busRepo.list(ctx, {
        filter: status ? { status } : {},
        query: { limit: 60 },
        populate: [
          { path: 'defaultDriverId', select: 'firstName lastName publicId' },
          { path: 'defaultRouteId', select: 'name publicId' },
        ],
        defaultSort: { fleetNumber: 1 },
      });

      return {
        total,
        buses: items.map((b) => ({
          fleetNumber: b.fleetNumber,
          publicId: b.publicId,
          registration: b.registrationNumber,
          status: b.status,
          capacity: b.capacity ?? null,
          driver: name(b.defaultDriverId),
          route: b.defaultRouteId?.name ?? null,
          link: link(b.fleetNumber ?? 'Bus', `/buses/${b.publicId}`),
        })),
      };
    },
  },

  crew_contact: {
    permission: P.DRIVER_VIEW,
    describe: {
      name: 'crew_contact',
      description:
        'Contact details and licence status for a driver or caretaker, and the bus they are on. Use for "what is the driver’s number".',
      parameters: {
        type: 'object',
        properties: {
          person: { type: 'string', description: 'Their name or public id.' },
          role: { type: 'string', description: 'Optional: DRIVER or CARETAKER.' },
        },
        required: ['person'],
      },
    },
    run: async (ctx, { person, role }) => {
      const term = String(person ?? '').trim();
      const wantCaretaker = String(role ?? '').toUpperCase() === 'CARETAKER';

      const repos = wantCaretaker
        ? [['CARETAKER', caretakerRepo, 'caretakers']]
        : role
          ? [['DRIVER', driverRepo, 'drivers']]
          : [
              ['DRIVER', driverRepo, 'drivers'],
              ['CARETAKER', caretakerRepo, 'caretakers'],
            ];

      for (const [kind, repo, path] of repos) {
        const direct = await repo.findOne(ctx, TenantRepository.identify(term));
        const hit = direct ?? (await repo.list(ctx, { query: { q: term, limit: 2 } })).items[0];
        if (!hit) continue;

        const buses = await busRepo.list(ctx, {
          filter: kind === 'DRIVER' ? { defaultDriverId: hit._id } : { defaultCaretakerId: hit._id },
          query: { limit: 5 },
        });

        return {
          role: kind,
          person: personRef(hit, path),
          licenceNumber: hit.licenceNumber ?? null,
          licenceExpiry: hit.licenceExpiry ?? null,
          employedBy: hit.contractorId ? 'Contractor' : 'The school',
          buses: buses.items.map(busRef),
        };
      }

      throw notFound('Crew member');
    },
  },

  /* --- routes ------------------------------------------------------------ */

  get_route: {
    permission: P.ROUTE_VIEW,
    describe: {
      name: 'get_route',
      description: 'One route with its stops in order and their scheduled times.',
      parameters: {
        type: 'object',
        properties: {
          route: { type: 'string', description: 'Route name, code or public id.' },
        },
        required: ['route'],
      },
    },
    run: async (ctx, { route }) => {
      const term = String(route ?? '').trim();
      const direct = await routeRepo.findOne(ctx, TenantRepository.identify(term));
      const found = direct ?? (await routeRepo.list(ctx, { query: { q: term, limit: 2 } })).items[0];
      if (!found) throw notFound('Route');

      const [full, stops] = await Promise.all([
        routeService.getRoute(ctx, found._id),
        routeService.listStops(ctx, found._id),
      ]);

      return {
        route: {
          name: full.name,
          code: full.code ?? null,
          publicId: full.publicId,
          link: link(full.name, `/routes/${full.publicId}`),
        },
        stopCount: stops.length,
        stops: stops.map((s) => ({
          sequence: s.sequence,
          name: s.name,
          pickupTime: s.pickupTime ?? null,
          dropTime: s.dropTime ?? null,
        })),
      };
    },
  },

  /* --- trips and attendance ---------------------------------------------- */

  trips_today: {
    permission: P.TRIP_VIEW,
    describe: {
      name: 'trips_today',
      description:
        'Today’s trips with their status, bus and crew. Use for "what is running", "which trips are late", "has the morning run finished".',
      parameters: {
        type: 'object',
        properties: {
          status: {
            type: 'string',
            description: 'Optional: SCHEDULED, IN_PROGRESS, COMPLETED, CANCELLED, BREAKDOWN.',
          },
          tripType: { type: 'string', description: 'Optional: MORNING or AFTERNOON.' },
        },
      },
    },
    run: async (ctx, { status, tripType } = {}) => {
      const { items } = await tripService.listTrips(ctx, { status, tripType, limit: 60 });
      return {
        count: items?.length ?? 0,
        trips: (items ?? []).map((t) => ({
          publicId: t.publicId,
          type: t.tripType,
          status: t.status,
          bus: t.busId?.fleetNumber ?? null,
          route: t.routeId?.name ?? null,
          driver: name(t.driverId),
          caretaker: name(t.caretakerId),
          startedAt: t.startedAt ?? null,
          endedAt: t.endedAt ?? null,
          delayMinutes: t.delayMinutes ?? null,
          link: link(`Trip ${t.publicId}`, `/trips/${t.publicId}`),
        })),
      };
    },
  },

  get_trip: {
    permission: P.TRIP_VIEW,
    describe: {
      name: 'get_trip',
      description:
        'One trip with its manifest: who boarded, who is still expected and who was marked absent.',
      parameters: {
        type: 'object',
        properties: { trip: { type: 'string', description: 'Trip public id (TRP-…).' } },
        required: ['trip'],
      },
    },
    run: async (ctx, { trip }) => {
      const full = await tripService.getTrip(ctx, trip, { withManifest: true });
      const manifest = full.manifest ?? full.students ?? [];

      return {
        trip: {
          publicId: full.publicId,
          type: full.tripType,
          status: full.status,
          bus: full.busId?.fleetNumber ?? null,
          route: full.routeId?.name ?? null,
          link: link(`Trip ${full.publicId}`, `/trips/${full.publicId}`),
        },
        counts: {
          expected: manifest.length,
          boarded: manifest.filter((m) => m.status === 'BOARDED').length,
          absent: manifest.filter((m) => m.status === 'ABSENT').length,
        },
        students: manifest.slice(0, 60).map((m) => ({
          name: name(m.studentId) ?? m.studentName ?? null,
          status: m.status,
          stop: m.pickupStopId?.name ?? null,
        })),
      };
    },
  },

  /* --- live -------------------------------------------------------------- */

  where_is_bus: {
    permission: P.LIVE_LOCATION_VIEW,
    describe: {
      name: 'where_is_bus',
      description:
        'The live position of one bus or the whole fleet, with how fresh the fix is. Use for "where is bus 7".',
      parameters: {
        type: 'object',
        properties: {
          bus: { type: 'string', description: 'Optional. Omit for the whole fleet.' },
        },
      },
    },
    run: async (ctx, { bus } = {}) => {
      const busIds = bus ? [(await resolveBus(ctx, bus))._id] : undefined;
      const positions = await trackingService.fleetPositions(ctx, { busIds });

      return {
        count: positions.length,
        buses: positions.map((p) => ({
          fleetNumber: p.fleetNumber,
          status: p.status,
          health: p.health,
          /*
           * Age, not a timestamp. "Last seen 4 minutes ago" is the thing a
           * person needs in order to know whether to trust the dot; an ISO
           * string makes them do the subtraction, and they will do it wrong.
           */
          lastFixSecondsAgo: p.ageSeconds,
          position: p.position,
          link: link(p.fleetNumber ?? 'Bus', `/tracking?bus=${p.publicId}`),
        })),
      };
    },
  },

  bus_capacity: {
    permission: P.ASSIGNMENT_VIEW,
    describe: {
      name: 'bus_capacity',
      description: 'Seats taken and seats free on a bus.',
      parameters: {
        type: 'object',
        properties: { bus: { type: 'string', description: 'Fleet number or public id.' } },
        required: ['bus'],
      },
    },
    run: async (ctx, { bus }) => {
      const found = await resolveBus(ctx, bus);
      return { bus: busRef(found), seats: await transportAssignmentService.capacityFor(ctx, found._id) };
    },
  },

  /* --- the day ----------------------------------------------------------- */

  operations_today: {
    permission: P.TRIP_VIEW,
    describe: {
      name: 'operations_today',
      description:
        'The whole day at a glance: trips running, students carried, open safety records, buses off the road. Use for "how is today going".',
      parameters: { type: 'object', properties: {} },
    },
    run: (ctx) => dashboardService.operationsSummary(ctx, ctx.actor),
  },

  open_safety: {
    permission: P.INCIDENT_VIEW,
    describe: {
      name: 'open_safety',
      description:
        'Everything open on the safety side: vehicle incidents, emergencies and unresolved route deviations.',
      parameters: { type: 'object', properties: {} },
    },
    run: async (ctx) => {
      /*
       * Three collections, and a failure in one must not hide the other two.
       * A caller holding `incident.view` but not `emergency.view` is a real
       * configuration, and "the safety summary is unavailable" would be a
       * worse answer than a partial one that says which part is missing.
       */
      const [incidents, emergencies, deviations] = await Promise.allSettled([
        incidentService.list(ctx, { open: true, limit: 25 }),
        emergencyService.openEmergencies(ctx),
        deviationService.listDeviations(ctx, { resolved: false, limit: 25 }),
      ]);

      const value = (r, fallback) => (r.status === 'fulfilled' ? (r.value ?? fallback) : null);
      const list = (r) => {
        const v = value(r, []);
        if (v === null) return null;
        return Array.isArray(v) ? v : (v.items ?? []);
      };

      const incidentList = list(incidents);
      const emergencyList = list(emergencies);
      const deviationList = list(deviations);

      return {
        incidents: incidentList && {
          count: incidentList.length,
          items: incidentList.slice(0, 10).map((i) => ({
            publicId: i.publicId,
            kind: i.kind ?? i.type ?? null,
            status: i.status,
            bus: i.busId?.fleetNumber ?? null,
            reportedAt: i.createdAt ?? null,
            link: link(`Incident ${i.publicId}`, `/safety/incidents/${i.publicId}`),
          })),
        },
        emergencies: emergencyList && {
          count: emergencyList.length,
          items: emergencyList.slice(0, 10).map((e) => ({
            publicId: e.publicId,
            type: e.type ?? null,
            status: e.status,
            raisedAt: e.createdAt ?? null,
            link: link(`Emergency ${e.publicId}`, `/safety/emergencies/${e.publicId}`),
          })),
        },
        deviations: deviationList && {
          count: deviationList.length,
          items: deviationList.slice(0, 10).map((d) => ({
            publicId: d.publicId,
            status: d.status,
            bus: d.busId?.fleetNumber ?? null,
            link: link(`Deviation ${d.publicId}`, `/safety/deviations/${d.publicId}`),
          })),
        },
        unavailable: [
          incidentList === null ? 'incidents' : null,
          emergencyList === null ? 'emergencies' : null,
          deviationList === null ? 'deviations' : null,
        ].filter(Boolean),
      };
    },
  },

  /* --- reports ----------------------------------------------------------- */

  attendance_report: {
    permission: P.REPORTS_VIEW,
    describe: {
      name: 'attendance_report',
      description: 'Boarding and absence figures over a date range.',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string', description: 'ISO date, e.g. 2026-12-01.' },
          to: { type: 'string', description: 'ISO date.' },
        },
      },
    },
    run: (ctx, { from, to } = {}) => reportService.attendance(ctx, { from, to }),
  },

  punctuality_report: {
    permission: P.REPORTS_VIEW,
    describe: {
      name: 'punctuality_report',
      description: 'On-time performance over a date range: delays, early departures.',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string', description: 'ISO date.' },
          to: { type: 'string', description: 'ISO date.' },
        },
      },
    },
    run: (ctx, { from, to } = {}) => reportService.punctuality(ctx, { from, to }),
  },

  utilisation_report: {
    permission: P.REPORTS_VIEW,
    describe: {
      name: 'utilisation_report',
      description: 'How full the fleet runs: seats used against seats frozen at the trip.',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string', description: 'ISO date.' },
          to: { type: 'string', description: 'ISO date.' },
        },
      },
    },
    run: (ctx, { from, to } = {}) => reportService.utilisation(ctx, { from, to }),
  },

  /* --- directory --------------------------------------------------------- */

  list_classes: {
    permission: P.CLASS_VIEW,
    describe: {
      name: 'list_classes',
      description: 'The school’s classes and sections, with how many children are in each.',
      parameters: { type: 'object', properties: {} },
    },
    run: async (ctx) => {
      const { items, total } = await classRepo.list(ctx, {
        query: { limit: 80 },
        defaultSort: { level: 1, name: 1 },
      });
      return {
        total,
        classes: items.map((c) => ({
          name: c.name,
          level: c.level ?? null,
          publicId: c.publicId,
          sections: (c.sections ?? []).map((s) => s.name),
        })),
      };
    },
  },

  list_contractors: {
    permission: P.CONTRACTOR_VIEW,
    describe: {
      name: 'list_contractors',
      description: 'The transport firms the school uses, and how many buses each runs.',
      parameters: { type: 'object', properties: {} },
    },
    run: async (ctx) => {
      const { items, total } = await contractorRepo.list(ctx, { query: { limit: 50 } });
      return {
        total,
        contractors: items.map((c) => ({
          name: c.name,
          publicId: c.publicId,
          contactPerson: c.contactPerson ?? null,
          phone: c.phone ?? null,
          status: c.status ?? null,
        })),
      };
    },
  },

  billing_status: {
    permission: P.SUBSCRIPTION_VIEW,
    describe: {
      name: 'billing_status',
      description: 'The school’s current package, term dates and whether the subscription is active.',
      parameters: { type: 'object', properties: {} },
    },
    run: async (ctx) => {
      /*
       * `{ current, history }`, not a subscription. Reading it as the record
       * itself produced "On a package, undefined" against real seeded data —
       * every field was a property of a wrapper.
       */
      const { current } = await billingService.subscriptionFor(ctx.schoolId);
      if (!current) return { subscription: null, note: 'This school is not on a package.' };

      return {
        subscription: {
          package: current.packageName ?? null,
          status: current.status,
          isTrial: current.isTrial ?? false,
          startsOn: current.startsOn ?? null,
          endsOn: current.endsOn ?? null,
          link: link('Billing', '/billing'),
        },
      };
    },
  },
});

export const TOOL_NAMES = Object.freeze(Object.keys(TOOLS));

/**
 * The tools this caller may use.
 *
 * The filter happens here, once, and both the planner and the executor go
 * through it. A tool the caller cannot use is not declared to the model and is
 * refused if a call for it arrives anyway — belt and braces, because the
 * second of those is the one that holds if the model is ever given a
 * declaration set it was not supposed to have.
 */
export function toolsFor(principal) {
  const held = principal?.permissions;
  const has = (p) => Boolean(held?.has ? held.has(p) : held?.includes?.(p));
  return TOOL_NAMES.filter((n) => has(TOOLS[n].permission));
}

/** The declarations to hand the model, for a caller. */
export const declarationsFor = (principal) => toolsFor(principal).map((n) => TOOLS[n].describe);

export default TOOLS;
