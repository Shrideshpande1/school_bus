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
import { assistant } from './assistant.js';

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
  /** Puts the campus on the route as its one school stop. Idempotent. */
  ensureSchoolStop: (routeId) => api.post(`/routes/${routeId}/school-stop`, {}).then(unwrap),
  /** The stops nearest a point, nearest first. */
  nearestStops: (query) => api.get('/stops/nearest', { params: params(query) }).then(unwrap),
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
  /** The stops nearest this child's home, nearest first. */
  nearestStops: (id, query) =>
    api.get(`/students/${id}/nearest-stops`, { params: params(query) }).then(unwrap),
  linkParent: (id, parentUserId) => api.post(`/students/${id}/parents`, { parentUserId }).then(unwrap),
  unlinkParent: (id, parentUserId) => api.delete(`/students/${id}/parents/${parentUserId}`).then(unwrap),

  /*
   * Bulk import (`SC-20`), in two steps. The sheet is read in the browser and
   * sent as text, so nothing is uploaded and nothing is stored: `importPreview`
   * returns a verdict per row and writes nothing at all, and `importCommit`
   * judges the file again server-side rather than trusting what came back.
   */
  importPreview: (csv) => api.post('/students/import/preview', { csv }).then(unwrap),
  importCommit: (csv) => api.post('/students/import', { csv }).then(unwrap),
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
   * Can the fleet run on this day, and what is missing where?
   *
   * The one call the "start the day" panel is built on. It also repairs
   * trips that were provisioned before their bus had a crew, so the panel
   * reflects the day after that repair rather than before it.
   */
  readiness: (query) => api.get('/trips/readiness', { params: params(query) }).then(unwrap),

  /** Set or change the crew on a trip that has not started. */
  assignCrew: (id, body) => api.patch(`/trips/${id}/crew`, body).then(unwrap),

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
        /*
         * Per-bus keys win over the batch's. `fleetNumber` is for the result
         * row, not for the API; everything else the caller put on the bus is a
         * deliberate override — a driver-only van sends `caretakerId:
         * undefined` to drop the batch's caretaker, and `undefined` does not
         * survive JSON, so the key simply is not sent.
         */
        const overrides = { ...bus };
        delete overrides.fleetNumber;

        const trip = await trips.create({ ...common, ...overrides });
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
  /** Who is assigned to a stop a long way from where they live. */
  stopDistances: (query) =>
    api.get('/transport-assignments/stop-distances', { params: params(query) }).then(unwrap),
};

export const drivers = collection('/drivers');
export const caretakers = collection('/caretakers');
/**
 * Which classes a teacher is responsible for is edited on its own, not through
 * the teacher's PATCH — it is the relationship that decides whether they see a
 * class list at all, and the server audits it separately.
 */
export const teachers = {
  ...collection('/teachers'),
  setAssignments: (id, assignments) =>
    api.put(`/teachers/${id}/assignments`, { assignments }).then(unwrap),
};
export const classes = {
  ...collection('/classes'),

  /**
   * Who the class teacher of one section is.
   *
   * Its own call rather than a PATCH of the class, because the link is stored
   * at both ends — on the section and on the teacher — and the server writes
   * both in one transaction. Sending the whole class back would also mean
   * sending the other sections, and risking a stale copy of them overwriting
   * somebody else's edit.
   */
  setClassTeacher: (classId, { sectionId, teacherId }) =>
    api.put(`/classes/${classId}/class-teacher`, { sectionId, teacherId: teacherId || null }).then(unwrap),
};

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
  /** `SA-14`. One status, several schools, a per-school outcome back. */
  bulkSetSchoolStatus: (body) => api.patch('/platform/schools/bulk-status', body).then(unwrap),
  errors: (query) => api.get('/platform/error-logs', { params: params(query) }).then(unwrapWithMeta),
  error: (errorId) => api.get(`/platform/error-logs/${errorId}`).then(unwrap),
  resolveError: (errorId, note) =>
    api.post(`/platform/error-logs/${errorId}/resolve`, { note }).then(unwrap),
  securityLogs: (query) =>
    api.get('/platform/security-logs', { params: params(query) }).then(unwrapWithMeta),
  auditLogs: (query) => api.get('/platform/audit-logs', { params: params(query) }).then(unwrapWithMeta),

  /*
   * Broadcasts (`SA-13`, `SA-23`). One wording, delivered into each selected
   * school as an announcement of that school's own — there is no shared
   * cross-tenant announcement to read, by design.
   */
  broadcasts: (query) =>
    api.get('/platform/broadcasts', { params: params(query) }).then(unwrapWithMeta),
  broadcast: (id) => api.get(`/platform/broadcasts/${id}`).then(unwrap),
  createBroadcast: (body) => api.post('/platform/broadcasts', body).then(unwrap),
  updateBroadcast: (id, body) => api.patch(`/platform/broadcasts/${id}`, body).then(unwrap),
  deleteBroadcast: (id) => api.delete(`/platform/broadcasts/${id}`).then(unwrap),
  /** Which schools a draft would reach right now, before anything is sent. */
  broadcastTargets: (body) => api.post('/platform/broadcasts/targets', body).then(unwrap),
  sendBroadcast: (id) => api.post(`/platform/broadcasts/${id}/send`).then(unwrap),

  /*
   * Cross-tenant analytics (`SA-12`). These take a window and no school —
   * the service behind them has no `ctx` at all, which is what stops a
   * tenant-scoped caller ever reaching them by accident.
   */
  growthAnalytics: (query) =>
    api.get('/platform/analytics/growth', { params: params(query) }).then(unwrap),
  operationsAnalytics: (query) =>
    api.get('/platform/analytics/operations', { params: params(query) }).then(unwrap),
  revenueAnalytics: (query) =>
    api.get('/platform/analytics/revenue', { params: params(query) }).then(unwrap),
  tenantsAnalytics: (query) =>
    api.get('/platform/analytics/tenants', { params: params(query) }).then(unwrap),
  healthAnalytics: (query) =>
    api.get('/platform/analytics/health', { params: params(query) }).then(unwrap),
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

/**
 * Vehicle incidents (`SC-15`, `DR-06`) — `WORKFLOWS.md §3`.
 *
 * The crew hold `report` and `forTrip` and nothing else: they say what
 * happened, and the office triages it. `sendReplacement` is how steps 4 and 5
 * of the workflow are reached from the incident rather than from a transport
 * screen that does not know why the bus is being swapped.
 */
export const incidents = {
  list: (query) => api.get('/incidents', { params: params(query) }).then(unwrap),
  get: (id) => api.get(`/incidents/${id}`).then(unwrap),
  report: (body) => api.post('/incidents', body).then(unwrap),
  forTrip: (tripId) => api.get(`/trips/${tripId}/incidents`).then(unwrap),
  setStatus: (id, body) => api.patch(`/incidents/${id}/status`, body).then(unwrap),
  addNote: (id, note) => api.post(`/incidents/${id}/notes`, { note }).then(unwrap),
  resolve: (id, body) => api.post(`/incidents/${id}/resolve`, body).then(unwrap),
  sendReplacement: (id, body) => api.post(`/incidents/${id}/replacement`, body).then(unwrap),
};

/**
 * A parent's own children (`PA-01`, `PA-05`, `PA-06`).
 *
 * `children` takes no identifier by design — the endpoint returns the
 * signed-in parent's own, so there is nothing to get wrong and nothing to
 * enumerate.
 *
 * The other two do take a student id, because a family has more than one
 * child and the screen has to say which. The server checks the relationship
 * on both: `requireOwnChild` refuses a child who is not this account's, and
 * records the attempt as a relationship denial rather than a plain refusal.
 */
export const family = {
  children: () => api.get('/me/children').then(unwrap),
  /** The stops on a child's route, in order. */
  routeStops: (routeId) => api.get(`/routes/${routeId}/stops`).then(unwrap),
  /** Where this child has actually been: boarded, off, absent. */
  history: (studentId) => api.get(`/students/${studentId}/attendance`).then(unwrap),
};

/** A teacher's own classes. Takes no identifier, for the same reason. */
export const teaching = {
  myClasses: () => api.get('/me/classes').then(unwrap),
};

/**
 * Announcements.
 *
 * Two surfaces, mirroring the server's: `mine` is driven from the reader's own
 * receipts and takes no identifier, so a recipient cannot ask for one they
 * were not sent. The rest is the office's.
 */
export const announcements = {
  ...collection('/announcements'),
  mine: () => api.get('/me/announcements').then(unwrap),
  acknowledge: (id) => api.post(`/me/announcements/${id}/acknowledge`, {}).then(unwrap),
  publish: (id) => api.post(`/announcements/${id}/publish`, {}).then(unwrap),
  archive: (id) => api.post(`/announcements/${id}/archive`, {}).then(unwrap),
  /** "This will reach 214 people", before anything is sent. */
  previewAudience: (audience) =>
    api.post('/announcements/audience/preview', { audience }).then(unwrap),
};

/**
 * The school calendar: timetables, events and holidays.
 *
 * One module because they are read together — `myCalendar` answers all three
 * at once for a family, which is the screen a parent actually opens.
 */
/**
 * Queries and complaints (`WORKFLOWS.md §8`).
 *
 * One module for all three audiences, because it is one collection and the
 * server narrows it by relationship — a parent, a teacher and the office all
 * call `list()` and are answered with their own.
 */
/**
 * Files (`PL-27`).
 *
 * Uploading is multipart, so it bypasses the JSON client's default headers.
 * Downloading goes through the API with the Authorization header and becomes
 * a blob — never a bare URL to storage, which is the rule the whole feature
 * exists to keep.
 */
/**
 * Crew-to-parent contact (`CA-08`, `CA-10`, `CA-11`).
 *
 * Note what `send` does not take: a recipient. The audience is a rule the
 * server resolves from the trip manifest, and there is nowhere to name a
 * person — which is what makes the channel an approved one.
 */
/**
 * Billing (M11).
 *
 * Two planes: `platformBilling` is the system admin's catalogue and ledger,
 * `billing` is a school's read-only view of its own plan. Money crosses this
 * boundary as integer paise, exactly as it is stored — formatting happens in
 * the component, never in transit.
 */
export const platformBilling = {
  settings: () => api.get('/platform/billing/settings').then(unwrap),
  updateSettings: (body) => api.patch('/platform/billing/settings', body).then(unwrap),

  packages: (query) =>
    api.get('/platform/billing/packages', { params: params(query) }).then(unwrap),
  createPackage: (body) => api.post('/platform/billing/packages', body).then(unwrap),
  updatePackage: (id, body) => api.patch(`/platform/billing/packages/${id}`, body).then(unwrap),
  quote: (id) => api.get(`/platform/billing/packages/${id}/quote`).then(unwrap),

  subscriptions: (query) =>
    api.get('/platform/billing/subscriptions', { params: params(query) }).then(unwrap),
  subscriptionFor: (schoolId) =>
    api.get(`/platform/billing/schools/${schoolId}/subscription`).then(unwrap),
  subscribe: (schoolId, body) =>
    api.post(`/platform/billing/schools/${schoolId}/subscription`, body).then(unwrap),
  cancelSubscription: (id, reason) =>
    api.post(`/platform/billing/subscriptions/${id}/cancel`, { reason }).then(unwrap),

  quotations: (query) =>
    api.get('/platform/billing/quotations', { params: params(query) }).then(unwrap),
  createQuotation: (schoolId, body) =>
    api.post(`/platform/billing/schools/${schoolId}/quotations`, body).then(unwrap),
  acceptQuotation: (id, body) =>
    api.post(`/platform/billing/quotations/${id}/accept`, body).then(unwrap),

  invoices: (query) => api.get('/platform/billing/invoices', { params: params(query) }).then(unwrap),
  createInvoice: (schoolId, body) =>
    api.post(`/platform/billing/schools/${schoolId}/invoices`, body).then(unwrap),
  payInvoice: (id, body) => api.post(`/platform/billing/invoices/${id}/pay`, body).then(unwrap),
  voidInvoice: (id, reason) =>
    api.post(`/platform/billing/invoices/${id}/void`, { reason }).then(unwrap),

  /*
   * The school's half of the sale, answered (`SA-24`, `SA-25`). Four verbs
   * and they are the whole platform side of the flow: quote it, reject it,
   * invoice it, and — separately, because it is a different permission —
   * confirm that the money arrived.
   */
  requests: (query) =>
    api.get('/platform/billing/requests', { params: params(query) }).then(unwrap),
  quoteRequest: (id, body) =>
    api.post(`/platform/billing/requests/${id}/quote`, body).then(unwrap),
  rejectRequest: (id, reason) =>
    api.post(`/platform/billing/requests/${id}/reject`, { reason }).then(unwrap),
  invoiceRequest: (id, body) =>
    api.post(`/platform/billing/requests/${id}/invoice`, body ?? {}).then(unwrap),
  activateRequest: (id) =>
    api.post(`/platform/billing/requests/${id}/activate`, {}).then(unwrap),

  payments: (query) =>
    api.get('/platform/billing/payments', { params: params(query) }).then(unwrap),
  confirmPayment: (id, body) =>
    api.post(`/platform/billing/payments/${id}/confirm`, body ?? {}).then(unwrap),
  rejectPayment: (id, reason) =>
    api.post(`/platform/billing/payments/${id}/reject`, { reason }).then(unwrap),
};

/**
 * A school's own billing (`SC-19`, `SA-24`–`SA-26`).
 *
 * No longer read-only. The three verbs here are the three steps a tenant can
 * take in a sale, and none of them changes what the school may use: asking
 * for a package raises a question, accepting an offer promises to pay, and
 * declaring a transfer records a claim. The platform answers all three.
 */
export const billing = {
  mine: () => api.get('/billing').then(unwrap),
  usage: () => api.get('/billing/usage').then(unwrap),
  /** Whether writes are currently being refused, and why. */
  access: () => api.get('/billing/access').then(unwrap),

  catalogue: () => api.get('/billing/packages').then(unwrap),

  requests: () => api.get('/billing/requests').then(unwrap),
  request: (body) => api.post('/billing/requests', body).then(unwrap),
  withdrawRequest: (id) => api.post(`/billing/requests/${id}/withdraw`, {}).then(unwrap),

  quotations: () => api.get('/billing/quotations').then(unwrap),
  acceptQuotation: (id, body) =>
    api.post(`/billing/quotations/${id}/accept`, body).then(unwrap),

  payments: () => api.get('/billing/payments').then(unwrap),
  declarePayment: (invoiceId, body) =>
    api.post(`/billing/invoices/${invoiceId}/payments`, body).then(unwrap),
};

export const crewMessages = {
  forTrip: (tripId) => api.get(`/trips/${tripId}/messages`).then(unwrap),
  send: (tripId, body) => api.post(`/trips/${tripId}/messages`, body).then(unwrap),
  recent: (query) => api.get('/crew-messages', { params: params(query) }).then(unwrap),
};

export const filesApi = {
  list: (query) => api.get('/files', { params: params(query) }).then(unwrap),
  mine: () => api.get('/me/files').then(unwrap),
  expiring: (withinDays = 30) =>
    api.get('/files/expiring', { params: { withinDays } }).then(unwrap),
  get: (id) => api.get(`/files/${id}`).then(unwrap),

  upload: (file, fields, { onProgress } = {}) => {
    const form = new FormData();
    form.append('file', file);
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined && value !== null && value !== '') form.append(key, String(value));
    }

    return api
      .post('/files', form, {
        // Let the browser set the multipart boundary; a hand-written header
        // omits it and the request arrives unparseable.
        headers: { 'Content-Type': undefined },
        onUploadProgress: onProgress
          ? (e) => onProgress(e.total ? Math.round((e.loaded / e.total) * 100) : 0)
          : undefined,
      })
      .then(unwrap);
  },

  update: (id, body) => api.patch(`/files/${id}`, body).then(unwrap),
  remove: (id) => api.delete(`/files/${id}`).then(unwrap),

  /** A short-lived link, for the cases that cannot send a header. */
  link: (id) => api.post(`/files/${id}/link`, {}).then(unwrap),

  /**
   * Fetch the bytes and hand back an object URL.
   *
   * The caller must revoke it. Going through the API rather than linking to
   * storage is what keeps a child's document unreadable to whoever holds a
   * URL — `PL-27`.
   */
  download: async (id) => {
    const res = await api.get(`/files/${id}/download`, { responseType: 'blob' });
    return URL.createObjectURL(res.data);
  },
};

export const complaints = {
  list: (query) => api.get('/complaints', { params: params(query) }).then(unwrap),
  get: (id) => api.get(`/complaints/${id}`).then(unwrap),
  summary: () => api.get('/complaints/summary').then(unwrap),

  raise: (body) => api.post('/complaints', body).then(unwrap),
  reply: (id, body) => api.post(`/complaints/${id}/reply`, body).then(unwrap),
  assign: (id, userId) => api.post(`/complaints/${id}/assign`, { userId }).then(unwrap),
  setStatus: (id, status, resolutionNote) =>
    api.post(`/complaints/${id}/status`, { status, resolutionNote }).then(unwrap),
  recategorise: (id, category) =>
    api.post(`/complaints/${id}/category`, { category }).then(unwrap),
};

export const calendar = {
  myCalendar: (query) => api.get('/me/calendar', { params: params(query) }).then(unwrap),

  timetables: (query) => api.get('/timetables', { params: params(query) }).then(unwrap),
  timetableFor: (classId) => api.get(`/timetables/class/${classId}`).then(unwrap),
  timetableHistory: (classId) => api.get(`/timetables/class/${classId}/history`).then(unwrap),
  publishTimetable: (body) => api.post('/timetables', body).then(unwrap),

  events: (query) => api.get('/events', { params: params(query) }).then(unwrap),
  createEvent: (body) => api.post('/events', body).then(unwrap),
  updateEvent: (id, body) => api.patch(`/events/${id}`, body).then(unwrap),
  cancelEvent: (id) => api.post(`/events/${id}/cancel`, {}).then(unwrap),

  holidays: (query) => api.get('/holidays', { params: params(query) }).then(unwrap),
  declareHoliday: (body) => api.post('/holidays', body).then(unwrap),
  withdrawHoliday: (id) => api.post(`/holidays/${id}/withdraw`, {}).then(unwrap),
};

/**
 * The organisation chart.
 *
 * Takes no identifier: the server roots the tree at whatever the signed-in
 * role is entitled to see, and a system admin changes height by choosing a
 * school in the switcher, which the client sends as `x-school-id` anyway.
 */
export const orgChart = {
  get: () => api.get('/org-chart').then(unwrap),

  /**
   * One branch of the chart, loaded when somebody opens it.
   *
   * `ref` is the `{group, id}` the tree handed out — two fields rather than one
   * parsed string, so neither side has to take the other's formatting on
   * trust. Returns `{data, meta}` because a long roll is paged.
   */
  /**
   * Find a record anywhere in the school, with the way to it.
   *
   * The canvas draws only what has been opened, so filtering what is on screen
   * cannot find a child — they live behind a branch nobody has opened. Each
   * match carries the path from the school down to it instead.
   */
  search: (q, { kinds, ...query } = {}) =>
    api
      .get('/org-chart/search', {
        // The server takes the kinds as one comma-separated value, so an empty
        // selection drops out entirely and means "look everywhere".
        params: params({ q, ...query, kinds: kinds?.length ? kinds.join(',') : undefined }),
      })
      .then(unwrap),

  children: ({ group, id }, query) =>
    api
      .get(`/org-chart/nodes/${group}/${id}/children`, { params: params(query) })
      .then(unwrapWithMeta),
};

/**
 * Reports (`SC-18`, `TM-07`).
 *
 * Four named questions rather than one query endpoint, and the screen asks all
 * four for the same window — the stat row and the charts have to agree, and
 * they only agree if they were answered about the same slice.
 */
export const reports = {
  overview: (range) => api.get('/reports/overview', { params: params(range) }).then(unwrap),
  attendance: (range) => api.get('/reports/attendance', { params: params(range) }).then(unwrap),
  punctuality: (range) => api.get('/reports/punctuality', { params: params(range) }).then(unwrap),
  utilisation: (range) => api.get('/reports/utilisation', { params: params(range) }).then(unwrap),
};

export { assistant };

export default {
  assistant,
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
  orgChart,
  announcements,
  calendar,
  complaints,
  files: filesApi,
  crewMessages,
  platformBilling,
  billing,
  reports,
};
