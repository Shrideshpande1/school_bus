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
 * The parent directory. Read-only: parent accounts are created through the auth
 * surface, and the link to a child is made from the student record.
 */
export const parents = {
  list: (query) => api.get('/parents', { params: params(query) }).then(unwrapWithMeta),
};

/**
 * The system-admin plane. Every one of these reads across tenants and is
 * refused to anyone without `platform.cross_tenant` — see platform.routes.js.
 */
export const platform = {
  summary: () => api.get('/platform/summary').then(unwrap),
  schools: (query) => api.get('/platform/schools', { params: params(query) }).then(unwrapWithMeta),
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

/** A parent's own children. Takes no identifier by design. */
export const family = {
  children: () => api.get('/me/children').then(unwrap),
};

export default {
  contractors,
  buses,
  devices,
  routes,
  students,
  assignments,
  drivers,
  caretakers,
  teachers,
  classes,
  parents,
  platform,
  family,
};
