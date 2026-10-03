/**
 * API resources.
 *
 * One module per domain area, each a thin wrapper over the axios client. They
 * exist so a screen imports `buses.list()` rather than building a URL, which
 * keeps the endpoint shapes in one place when they change.
 *
 * Everything here unwraps the `{ success, data, meta }` envelope, so components
 * never see it.
 */
import { api, unwrap, unwrapWithMeta } from './client.js';

/** Drop empty values so the query string carries only what was actually set. */
const params = (query = {}) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

/** Standard list/get/create/update surface for a collection. */
const collection = (base) => ({
  list: (query) => api.get(base, { params: params(query) }).then(unwrapWithMeta),
  get: (id, query) => api.get(`${base}/${id}`, { params: params(query) }).then(unwrap),
  create: (body) => api.post(base, body).then(unwrap),
  update: (id, body) => api.patch(`${base}/${id}`, body).then(unwrap),
  deactivate: (id, reason) => api.patch(`${base}/${id}`, { isActive: false, reason }).then(unwrap),
});

/* -------------------------------------------------------------------------- */

export const contractors = collection('/contractors');

export const buses = {
  ...collection('/buses'),
  /** Seat usage across the fleet. */
  capacity: () => api.get('/buses/capacity').then(unwrap),
  manifest: (busId, tripType) =>
    api.get(`/buses/${busId}/manifest`, { params: params({ tripType }) }).then(unwrap),
};

export const devices = {
  ...collection('/devices'),
  register: (body) => api.post('/devices', body).then(unwrap),
  revoke: (id, reason) => api.post(`/devices/${id}/revoke`, { reason }).then(unwrap),
};

export const routes = {
  ...collection('/routes'),
  stops: (routeId) => api.get(`/routes/${routeId}/stops`).then(unwrap),
  addStop: (routeId, body) => api.post(`/routes/${routeId}/stops`, body).then(unwrap),
  updateStop: (stopId, body) => api.patch(`/stops/${stopId}`, body).then(unwrap),
  removeStop: (stopId) => api.delete(`/stops/${stopId}`).then(unwrap),
  /** Takes the complete ordered list, not a delta — see the service. */
  reorderStops: (routeId, stopIds) =>
    api.put(`/routes/${routeId}/stops/order`, { stopIds }).then(unwrap),
};

export const students = {
  ...collection('/students'),
  /** `includeSensitive` is permission-checked and audited server-side. */
  getDetailed: (id) => api.get(`/students/${id}`, { params: { includeSensitive: 'true' } }).then(unwrap),
  transportHistory: (id) => api.get(`/students/${id}/transport-history`).then(unwrap),
  linkParent: (id, parentUserId) => api.post(`/students/${id}/parents`, { parentUserId }).then(unwrap),
  unlinkParent: (id, parentUserId) => api.delete(`/students/${id}/parents/${parentUserId}`).then(unwrap),
};

/**
 * Trips. `list` takes a service date; `create` builds one run for one bus.
 *
 * There is no bulk endpoint, so creating a day for a whole fleet is several
 * calls — `createMany` below does that and reports per bus rather than
 * failing the lot, the same contract the offline attendance sync uses.
 */
export const trips = {
  list: (query) => api.get('/trips', { params: params(query) }).then(unwrap),
  get: (id) => api.get(`/trips/${id}`).then(unwrap),
  create: (body) => api.post('/trips', body).then(unwrap),

  /**
   * One request per bus, reported per bus.
   *
   * A trip that already exists for that bus, date and type answers 409 — the
   * unique index is what guarantees a morning run cannot be created twice —
   * and that is a *skip*, not a failure. Anything else is reported against the
   * bus it happened to, so creating eight trips with one bad route tells you
   * which one rather than "something went wrong".
   */
  createMany: async (buses, common) => {
    const results = [];

    for (const bus of buses) {
      try {
        const trip = await trips.create({ ...common, busId: bus.busId, routeId: bus.routeId });
        results.push({ busId: bus.busId, fleetNumber: bus.fleetNumber, status: 'created', trip });
      } catch (err) {
        const code = err?.response?.data?.error?.code ?? err?.code;
        results.push({
          busId: bus.busId,
          fleetNumber: bus.fleetNumber,
          status: code === 'CONFLICT' || code === 'DUPLICATE_RESOURCE' ? 'exists' : 'failed',
          message: err?.response?.data?.error?.message ?? err?.message,
        });
      }
    }

    return {
      results,
      summary: results.reduce(
        (acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }),
        {},
      ),
    };
  },
};

export const assignments = {
  create: (body) => api.post('/transport-assignments', body).then(unwrap),
  end: (id, body) => api.post(`/transport-assignments/${id}/end`, body).then(unwrap),
  /** The breakdown workflow: move a whole bus-load temporarily. */
  transfer: (body) => api.post('/transport-assignments/transfer', body).then(unwrap),
};

export const drivers = collection('/drivers');
export const caretakers = collection('/caretakers');
export const teachers = collection('/teachers');
export const classes = collection('/classes');

/**
 * The parent directory — a read-only view of `users` filtered to PARENT, with
 * each one's children resolved. Accounts themselves are created through
 * `users` below.
 */
export const parents = {
  list: (query) => api.get('/parents', { params: params(query) }).then(unwrapWithMeta),
};

/**
 * The accounts that can sign in, as opposed to the staff *records* in
 * `drivers`/`caretakers`/`teachers`. `create` and `resetPassword` return a
 * temporary password exactly once — it is not retrievable afterwards.
 */
export const users = {
  ...collection('/users'),
  deactivate: (id, reason) => api.post(`/users/${id}/deactivate`, { reason }).then(unwrap),
  resetPassword: (id) => api.post(`/users/${id}/reset-password`, {}).then(unwrap),
};

/**
 * The system-admin plane. Every one of these reads across tenants and is
 * refused to anyone without `platform.cross_tenant` — see platform.routes.js.
 */
export const platform = {
  summary: () => api.get('/platform/summary').then(unwrap),
  schools: (query) => api.get('/platform/schools', { params: params(query) }).then(unwrapWithMeta),
  /** Creates the tenant and its first administrator together. */
  createSchool: (body) => api.post('/platform/schools', body).then(unwrap),
  updateSchool: (id, body) => api.patch(`/platform/schools/${id}`, body).then(unwrap),
  school: (id) => api.get(`/platform/schools/${id}`).then(unwrap),
  setSchoolStatus: (id, body) => api.patch(`/platform/schools/${id}/status`, body).then(unwrap),
  errors: (query) => api.get('/platform/error-logs', { params: params(query) }).then(unwrapWithMeta),
  error: (errorId) => api.get(`/platform/error-logs/${errorId}`).then(unwrap),
  resolveError: (errorId, note) =>
    api.post(`/platform/error-logs/${errorId}/resolve`, { note }).then(unwrap),
  securityLogs: (query) =>
    api.get('/platform/security-logs', { params: params(query) }).then(unwrapWithMeta),
  auditLogs: (query) => api.get('/platform/audit-logs', { params: params(query) }).then(unwrapWithMeta),
};

/** The caller's own school. Takes no identifier — `resolveTenant` supplies it. */
export const school = {
  get: () => api.get('/school').then(unwrap),
  update: (body) => api.patch('/school', body).then(unwrap),
};

/**
 * Route deviations. The crew gives a reason; the office signs off — two
 * permissions, deliberately, so the record is not self-certifying.
 */
export const deviations = {
  list: (query) => api.get('/route-deviations', { params: params(query) }).then(unwrapWithMeta),
  get: (id) => api.get(`/route-deviations/${id}`).then(unwrap),
  explain: (id, body) => api.post(`/route-deviations/${id}/reason`, body).then(unwrap),
  resolve: (id, note) => api.post(`/route-deviations/${id}/resolve`, { note }).then(unwrap),
  forTrip: (tripId) => api.get(`/trips/${tripId}/route-deviations`).then(unwrap),
};

/** A parent's own children. Takes no identifier by design. */
export const family = {
  children: () => api.get('/me/children').then(unwrap),
};

/** A teacher's own classes. Takes no identifier, for the same reason. */
export const teaching = {
  myClasses: () => api.get('/me/classes').then(unwrap),
};

export default {
  contractors,
  buses,
  devices,
  routes,
  students,
  trips,
  assignments,
  drivers,
  caretakers,
  teachers,
  classes,
  parents,
  users,
  school,
  deviations,
  teaching,
  platform,
  family,
};
