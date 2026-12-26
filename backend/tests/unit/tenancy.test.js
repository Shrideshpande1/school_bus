/**
 * Tenant isolation.
 *
 * The property this product most depends on: a user at one school cannot reach
 * another school's data, and cannot get there by asking nicely in a header, a
 * body field, a query parameter or a route parameter.
 *
 * These exercise the real `resolveTenant` middleware rather than a route, so
 * they stay valid as route modules are added in later milestones.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { resolveTenant, requireTenant, requirePlatformScope } from '../../src/middleware/resolveTenant.js';
import { authorize, authorizeAny, requireOwnChild } from '../../src/middleware/authorize.js';
import { effectivePermissions } from '../../src/middleware/authenticate.js';
import { PERMISSIONS } from '../../src/constants/permissions.js';
import { ROLES } from '../../src/constants/roles.js';
import { SECURITY_EVENT } from '../../src/constants/domain.js';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools, models, waitForLogs } from '../helpers/fixtures.js';

let fx;

beforeAll(connectTestDb);
afterAll(closeTestDb);
beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
});

/** Minimal request double carrying only what the middleware reads. */
const mockReq = (user, { headers = {}, params = {}, body = {}, query = {} } = {}) => ({
  user,
  headers,
  params,
  body,
  query,
  method: 'GET',
  originalUrl: '/api/v1/buses',
  ip: '203.0.113.5',
  correlationId: 'req_test_0001',
  get(name) {
    return this.headers[name.toLowerCase()];
  },
});

const principalFor = (userDoc) => ({
  id: String(userDoc._id),
  role: userDoc.role,
  schoolId: userDoc.schoolId ? String(userDoc.schoolId) : null,
  contractorId: null,
  childStudentIds: [],
  permissions: effectivePermissions(userDoc),
});

/** Run a middleware and capture how it finished. */
const run = (middleware, req) =>
  new Promise((resolve) => {
    middleware(req, {}, (err) => resolve(err ?? null));
  });

describe('resolveTenant', () => {
  it('derives the school from the principal, never from the request', async () => {
    const req = mockReq(principalFor(fx.adminA));
    const err = await run(resolveTenant, req);

    expect(err).toBeNull();
    expect(req.tenant.schoolId).toBe(String(fx.schoolA._id));
    expect(req.tenant.crossTenant).toBe(false);
  });

  it.each([
    ['x-school-id header', (id) => ({ headers: { 'x-school-id': id } })],
    ['body field', (id) => ({ body: { schoolId: id } })],
    ['query parameter', (id) => ({ query: { schoolId: id } })],
    ['route parameter', (id) => ({ params: { schoolId: id } })],
  ])('rejects another school supplied via %s', async (_label, build) => {
    const req = mockReq(principalFor(fx.adminA), build(String(fx.schoolB._id)));
    const err = await run(resolveTenant, req);

    expect(err).not.toBeNull();
    expect(err.code).toBe('TENANT_MISMATCH');
    expect(err.status).toBe(403);
  });

  it('does not reveal that the other school exists', async () => {
    const req = mockReq(principalFor(fx.adminA), {
      headers: { 'x-school-id': String(fx.schoolB._id) },
    });
    const err = await run(resolveTenant, req);

    expect(err.message).not.toContain('Beta');
    expect(err.message).not.toContain(String(fx.schoolB._id));
  });

  it('records a cross-tenant attempt as a security event', async () => {
    const req = mockReq(principalFor(fx.adminA), {
      headers: { 'x-school-id': String(fx.schoolB._id) },
    });
    await run(resolveTenant, req);

    const events = await waitForLogs(models.SecurityLog, { event: SECURITY_EVENT.CROSS_TENANT_ATTEMPT });
    expect(events).toHaveLength(1);
    expect(events[0].severity).toBe('HIGH');
    expect(String(events[0].targetSchoolId)).toBe(String(fx.schoolB._id));
    expect(String(events[0].schoolId)).toBe(String(fx.schoolA._id));
  });

  it('accepts a request that names the principal’s own school', async () => {
    const req = mockReq(principalFor(fx.adminA), {
      headers: { 'x-school-id': String(fx.schoolA._id) },
    });
    const err = await run(resolveTenant, req);

    expect(err).toBeNull();
    expect(req.tenant.schoolId).toBe(String(fx.schoolA._id));
  });

  it.each([
    ['parent', 'parentA'],
    ['teacher', 'teacherA'],
    ['caretaker', 'caretakerA'],
    ['driver', 'driverA'],
  ])('applies to %s as well as admins', async (_label, key) => {
    const req = mockReq(principalFor(fx[key]), {
      headers: { 'x-school-id': String(fx.schoolB._id) },
    });
    const err = await run(resolveTenant, req);

    expect(err.code).toBe('TENANT_MISMATCH');
  });

  describe('platform operators', () => {
    it('may name a school explicitly', async () => {
      const req = mockReq(principalFor(fx.systemAdmin), {
        headers: { 'x-school-id': String(fx.schoolB._id) },
      });
      const err = await run(resolveTenant, req);

      expect(err).toBeNull();
      expect(req.tenant.schoolId).toBe(String(fx.schoolB._id));
      expect(req.tenant.crossTenant).toBe(true);
    });

    /** docs/RBAC.md: System Admin access must still be audited. */
    it('has every cross-tenant access recorded', async () => {
      const req = mockReq(principalFor(fx.systemAdmin), {
        headers: { 'x-school-id': String(fx.schoolA._id) },
      });
      await run(resolveTenant, req);

      const events = await waitForLogs(models.SecurityLog, { event: SECURITY_EVENT.CROSS_TENANT_ATTEMPT });
      expect(events).toHaveLength(1);
      expect(events[0].detail.authorized).toBe(true);
    });

    it('gets no tenant at all when none is named', async () => {
      const req = mockReq(principalFor(fx.systemAdmin));
      await run(resolveTenant, req);

      expect(req.tenant.schoolId).toBeNull();

      // requireTenant is what stops that silently reading every school.
      const err = await run(requireTenant, req);
      expect(err.code).toBe('TENANT_REQUIRED');
    });

    /**
     * Its own code, not a plain NOT_FOUND. A system admin's chosen school is
     * persisted in their browser and can outlive the school — deleted, or the
     * database reseeded under an open tab. The client clears the stored id and
     * retries when it sees this, which it must not do for a generic 404: "that
     * student does not exist" has to leave the tenant alone.
     */
    it('is refused a school that does not exist, with a code a client can act on', async () => {
      const req = mockReq(principalFor(fx.systemAdmin), {
        headers: { 'x-school-id': '0'.repeat(24) },
      });
      const err = await run(resolveTenant, req);

      expect(err.code).toBe('TENANT_NOT_FOUND');
      expect(err.code).not.toBe('NOT_FOUND');
    });

    it('is refused a malformed school identifier', async () => {
      const req = mockReq(principalFor(fx.systemAdmin), {
        headers: { 'x-school-id': 'not-an-id' },
      });
      const err = await run(resolveTenant, req);

      expect(err.code).toBe('TENANT_REQUIRED');
    });
  });

  it('refuses an unauthenticated request', async () => {
    const err = await run(resolveTenant, mockReq(undefined));
    expect(err.code).toBe('AUTH_REQUIRED');
  });
});

describe('requirePlatformScope', () => {
  it('admits a platform operator and refuses a school admin', async () => {
    expect(await run(requirePlatformScope, mockReq(principalFor(fx.systemAdmin)))).toBeNull();

    const err = await run(requirePlatformScope, mockReq(principalFor(fx.adminA)));
    expect(err.code).toBe('FORBIDDEN');
  });
});

describe('authorize', () => {
  it('admits a principal holding the permission', async () => {
    const err = await run(authorize(PERMISSIONS.BUS_VIEW), mockReq(principalFor(fx.adminA)));
    expect(err).toBeNull();
  });

  it('refuses a principal who does not hold it', async () => {
    const err = await run(authorize(PERMISSIONS.BUS_CREATE), mockReq(principalFor(fx.parentA)));

    expect(err.code).toBe('FORBIDDEN');
    expect(err.status).toBe(403);
  });

  it('does not disclose which permission was missing', async () => {
    const err = await run(authorize(PERMISSIONS.BUS_CREATE), mockReq(principalFor(fx.parentA)));
    expect(err.message).not.toContain('bus.create');
  });

  it('records a denial as a security event', async () => {
    await run(authorize(PERMISSIONS.BUS_CREATE), mockReq(principalFor(fx.parentA)));

    const events = await waitForLogs(models.SecurityLog, { event: SECURITY_EVENT.PERMISSION_DENIED });
    expect(events).toHaveLength(1);
  });

  it('requires every permission when several are listed', async () => {
    const req = mockReq(principalFor(fx.caretakerA));
    // A caretaker may board students but may not create buses.
    const err = await run(authorize(PERMISSIONS.STUDENT_BOARD, PERMISSIONS.BUS_CREATE), req);

    expect(err.code).toBe('FORBIDDEN');
  });

  it('accepts any one permission with authorizeAny', async () => {
    const err = await run(
      authorizeAny(PERMISSIONS.BUS_CREATE, PERMISSIONS.CHILD_TRANSPORT_VIEW),
      mockReq(principalFor(fx.parentA)),
    );
    expect(err).toBeNull();
  });
});

describe('role boundaries', () => {
  /**
   * The driver must not be doing manifest work while driving — that separation
   * is a safety requirement, not an organisational preference.
   *
   * It is no longer expressed as a missing permission. A driver holds the four
   * attendance permissions so that a one-person minivan can record boarding at
   * all; which trips they may use them on is decided by the trip's frozen
   * `crewMode`, in `services/crewAuthority.js`, and asserted in
   * `tests/integration/crewMode.test.js`. The separation is enforced where the
   * trip is known, because that is the only place the question can be answered
   * — the same shape as `crew.message.send`, which every crew member holds and
   * which grants nothing off their own trip.
   */
  it('lets a driver hold attendance permissions, which the trip then gates', () => {
    const driver = effectivePermissions(fx.driverA);

    expect(driver.has(PERMISSIONS.STUDENT_BOARD)).toBe(true);
    expect(driver.has(PERMISSIONS.STUDENT_OFFBOARD)).toBe(true);
    expect(driver.has(PERMISSIONS.TRIP_START)).toBe(true);

    // Still not the office: holding the manifest does not make them an admin.
    expect(driver.has(PERMISSIONS.STUDENT_VIEW)).toBe(false);
    expect(driver.has(PERMISSIONS.STUDENT_UPDATE)).toBe(false);
  });

  it('lets a caretaker record attendance', () => {
    const caretaker = effectivePermissions(fx.caretakerA);

    expect(caretaker.has(PERMISSIONS.STUDENT_BOARD)).toBe(true);
    expect(caretaker.has(PERMISSIONS.STUDENT_OFFBOARD)).toBe(true);
  });

  it('gives a parent no administrative reach at all', () => {
    const parent = effectivePermissions(fx.parentA);

    for (const p of [
      PERMISSIONS.BUS_CREATE,
      PERMISSIONS.BUS_UPDATE,
      PERMISSIONS.STUDENT_VIEW,
      PERMISSIONS.STUDENT_CREATE,
      PERMISSIONS.USER_VIEW,
      PERMISSIONS.TRIP_START,
      PERMISSIONS.AUDIT_VIEW,
      PERMISSIONS.ERROR_LOGS_VIEW,
      PERMISSIONS.CROSS_TENANT_ACCESS,
    ]) {
      expect(parent.has(p), `parent must not hold ${p}`).toBe(false);
    }
  });

  it('gives a teacher no transport control', () => {
    const teacher = effectivePermissions(fx.teacherA);

    expect(teacher.has(PERMISSIONS.CLASS_VIEW)).toBe(true);
    expect(teacher.has(PERMISSIONS.TRIP_START)).toBe(false);
    expect(teacher.has(PERMISSIONS.BUS_UPDATE)).toBe(false);
    expect(teacher.has(PERMISSIONS.PARENT_VIEW)).toBe(false);
  });

  it('reserves platform permissions for the system admin', () => {
    expect(effectivePermissions(fx.systemAdmin).has(PERMISSIONS.CROSS_TENANT_ACCESS)).toBe(true);
    expect(effectivePermissions(fx.adminA).has(PERMISSIONS.CROSS_TENANT_ACCESS)).toBe(false);
    expect(effectivePermissions(fx.adminA).has(PERMISSIONS.ERROR_LOGS_VIEW)).toBe(false);
  });

  it('lets a per-user denial override the role grant', () => {
    const user = { ...fx.adminA.toObject(), deniedPermissions: [PERMISSIONS.BUS_CREATE] };
    const perms = effectivePermissions(user);

    expect(perms.has(PERMISSIONS.BUS_CREATE)).toBe(false);
    expect(perms.has(PERMISSIONS.BUS_VIEW)).toBe(true);
  });

  it('lets a denial win over an explicit grant of the same permission', () => {
    const user = {
      ...fx.parentA.toObject(),
      extraPermissions: [PERMISSIONS.BUS_VIEW],
      deniedPermissions: [PERMISSIONS.BUS_VIEW],
    };

    expect(effectivePermissions(user).has(PERMISSIONS.BUS_VIEW)).toBe(false);
  });
});

describe('requireOwnChild', () => {
  const childA = '507f1f77bcf86cd799439011';
  const childB = '507f1f77bcf86cd799439012';

  const parentWith = (ids) => ({
    ...principalFor(fx.parentA),
    childStudentIds: ids,
  });

  it('lets a parent reach their own child', async () => {
    const req = mockReq(parentWith([childA]), { params: { studentId: childA } });
    const err = await run(requireOwnChild((r) => r.params.studentId), req);

    expect(err).toBeNull();
  });

  it('refuses a parent reaching another family’s child', async () => {
    const req = mockReq(parentWith([childA]), { params: { studentId: childB } });
    const err = await run(requireOwnChild((r) => r.params.studentId), req);

    expect(err.code).toBe('RELATIONSHIP_REQUIRED');
    expect(err.status).toBe(403);
  });

  it('records the denial', async () => {
    const req = mockReq(parentWith([childA]), { params: { studentId: childB } });
    await run(requireOwnChild((r) => r.params.studentId), req);

    const events = await waitForLogs(models.SecurityLog, { event: SECURITY_EVENT.RELATIONSHIP_DENIED });
    expect(events).toHaveLength(1);
  });

  it('lets school staff through, since the tenant already bounds them', async () => {
    const req = mockReq(principalFor(fx.adminA), { params: { studentId: childB } });
    const err = await run(requireOwnChild((r) => r.params.studentId), req);

    expect(err).toBeNull();
  });
});

describe('role assignment invariants', () => {
  it('refuses a school user without a school', async () => {
    await expect(
      models.User.create({
        role: ROLES.SCHOOL_ADMIN,
        email: 'orphan@example.test',
        firstName: 'Orphan',
      }),
    ).rejects.toThrow(/requires a schoolId/i);
  });

  it('refuses a system admin pinned to a school', async () => {
    await expect(
      models.User.create({
        role: ROLES.SYSTEM_ADMIN,
        schoolId: fx.schoolA._id,
        email: 'wrong@example.test',
        firstName: 'Wrong',
      }),
    ).rejects.toThrow(/must not belong to a school/i);
  });

  it('allows the same email at two different schools', async () => {
    await models.User.create({
      schoolId: fx.schoolB._id,
      role: ROLES.PARENT,
      email: 'parent@alpha.test',
      firstName: 'Same',
      lastName: 'Address',
    });

    const matches = await models.User.find({ email: 'parent@alpha.test' });
    expect(matches).toHaveLength(2);
  });

  it('refuses the same email twice within one school', async () => {
    await expect(
      models.User.create({
        schoolId: fx.schoolA._id,
        role: ROLES.TEACHER,
        email: 'parent@alpha.test',
        firstName: 'Duplicate',
      }),
    ).rejects.toThrow(/duplicate key/i);
  });

  /** The regression that `sparse` would have reintroduced. */
  it('allows many accounts with no Google identity', async () => {
    const before = await models.User.countDocuments();
    await models.User.create({
      schoolId: fx.schoolA._id,
      role: ROLES.PARENT,
      email: 'nogoogle@alpha.test',
      firstName: 'No',
      lastName: 'Google',
    });

    expect(await models.User.countDocuments()).toBe(before + 1);
  });
});
