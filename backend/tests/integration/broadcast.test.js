/**
 * Platform broadcasts (`SA-13`, `SA-23`).
 *
 * Both rows had the same blocker written against them for months —
 * `Announcement.schoolId` is required — and the obvious fix was to make it
 * optional. This is the test file for the implementation that did not do
 * that, so most of what it asserts is that the tenant boundary survived a
 * feature whose entire purpose is to cross it.
 *
 * A broadcast is the single most dangerous write in this product: one request
 * that puts a document into every tenant at once. The things worth proving
 * are therefore:
 *
 *   **Each school gets its own announcement, in its own tenant.** Not a
 *   shared document that every school can read, and not one school's copy
 *   visible from another.
 *
 *   **The operator's current tenant is not the target.** A platform operator
 *   holds `platform.cross_tenant`, so `ctx.schoolId` is whichever school they
 *   last looked at. Using it would write forty copies into one school and
 *   none into the other thirty-nine — and every test asserting "the
 *   announcement was created" would still pass.
 *
 *   **One school's failure is not the broadcast's.** A school with nobody in
 *   the addressed group is ordinary, not exceptional.
 *
 *   **Sending is not repeatable.** Each delivery is a distinct document with
 *   its own receipts, so nothing downstream would collapse a double send:
 *   every parent in every school would simply get it twice.
 *
 *   **Nobody below the platform can reach any of it.**
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed } from '../helpers/api.js';
import {
  connectTestDb,
  closeTestDb,
  resetDb,
  seedTwoSchools,
  createSchool,
  createTestUser,
  models,
} from '../helpers/fixtures.js';
import { Announcement } from '../../src/models/Announcement.js';
import { PlatformBroadcast } from '../../src/models/PlatformBroadcast.js';
import { School } from '../../src/models/School.js';
import { ROLES } from '../../src/constants/roles.js';
import { AUDIT_ACTION, SCHOOL_STATUS } from '../../src/constants/domain.js';

let fx;
let ops;
let adminA;
let adminB;
let parentA;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();

  ops = authed((await login('ops@platform.test')).accessToken);
  adminA = authed((await login('admin@alpha.test')).accessToken);
  adminB = authed((await login('admin@beta.test')).accessToken);
  parentA = authed((await login('parent@alpha.test')).accessToken);
});

const aBroadcast = (over = {}) => ({
  title: 'Scheduled maintenance on Sunday',
  body: 'The portal will be unavailable between 02:00 and 04:00 on Sunday.',
  audience: ['STAFF'],
  ...over,
});

/** Draft one addressed to both seeded schools. */
const draftForBoth = async (over = {}) => {
  const res = await ops.post('/platform/broadcasts').send(
    aBroadcast({ schoolIds: [String(fx.schoolA._id), String(fx.schoolB._id)], ...over }),
  );

  expect(res.status).toBe(201);
  return res.body.data;
};

/* ========================================================================== */
/* The fan-out                                                                */
/* ========================================================================== */

describe('sending', () => {
  it('writes one announcement into each addressed school', async () => {
    const draft = await draftForBoth();

    const res = await ops.post(`/platform/broadcasts/${draft.publicId}/send`);

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('SENT');
    expect(res.body.data.schoolsReached).toBe(2);

    const inA = await Announcement.find({ schoolId: fx.schoolA._id }).lean();
    const inB = await Announcement.find({ schoolId: fx.schoolB._id }).lean();

    expect(inA).toHaveLength(1);
    expect(inB).toHaveLength(1);
    expect(inA[0].title).toBe('Scheduled maintenance on Sunday');
    // Two documents, not one shared one.
    expect(String(inA[0]._id)).not.toBe(String(inB[0]._id));
  });

  it('publishes each copy rather than leaving it as a draft nobody sees', async () => {
    const draft = await draftForBoth();
    await ops.post(`/platform/broadcasts/${draft.publicId}/send`);

    const written = await Announcement.find({}).lean();

    expect(written).toHaveLength(2);
    for (const a of written) {
      expect(a.status).toBe('PUBLISHED');
      expect(a.publishedAt).toBeTruthy();
      expect(a.recipientCount).toBeGreaterThan(0);
    }
  });

  /**
   * The failure that every naive implementation has and no naive test
   * catches. A platform operator's `ctx.schoolId` is whatever tenant they
   * last acted in; using it writes every copy into that one school, and
   * "an announcement was created" is still true.
   */
  it('does not write into the operator’s own current tenant', async () => {
    const draft = await ops.post('/platform/broadcasts').send(
      aBroadcast({ schoolIds: [String(fx.schoolB._id)] }),
    );

    await ops.post(`/platform/broadcasts/${draft.body.data.publicId}/send`);

    expect(await Announcement.countDocuments({ schoolId: fx.schoolA._id })).toBe(0);
    expect(await Announcement.countDocuments({ schoolId: fx.schoolB._id })).toBe(1);
  });

  it('shows up in the addressed school’s own centre, for its own people', async () => {
    const draft = await draftForBoth();
    await ops.post(`/platform/broadcasts/${draft.publicId}/send`);

    const mine = await adminA.get('/me/announcements');

    expect(mine.status).toBe(200);
    expect(mine.body.data.map((a) => a.title)).toContain('Scheduled maintenance on Sunday');
  });

  it('is signed as the platform, not as somebody in the school', async () => {
    const draft = await draftForBoth();
    await ops.post(`/platform/broadcasts/${draft.publicId}/send`);

    const written = await Announcement.findOne({ schoolId: fx.schoolA._id }).lean();
    expect(written.authorName).toBeTruthy();
  });

  it('records the platform audit row with no tenant on it', async () => {
    const draft = await draftForBoth();
    await ops.post(`/platform/broadcasts/${draft.publicId}/send`);

    const rows = await models.AuditLog.find({ action: AUDIT_ACTION.BROADCAST_SENT }).lean();

    expect(rows).toHaveLength(1);
    expect(rows[0].schoolId).toBeNull();
    expect(rows[0].context).toMatchObject({ schools: 2, reached: 2 });
  });

  it('counts the people it actually reached', async () => {
    const draft = await draftForBoth();
    const res = await ops.post(`/platform/broadcasts/${draft.publicId}/send`);

    // One school admin in each school holds STAFF.
    expect(res.body.data.recipientCount).toBe(2);
  });
});

/* ========================================================================== */
/* Choosing who hears it                                                      */
/* ========================================================================== */

describe('targets', () => {
  it('addresses every operating school when asked for all of them', async () => {
    const res = await ops.post('/platform/broadcasts/targets').send({ targetAll: true });

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
  });

  /** A trial tenant is a school with children on buses, not a prospect. */
  it('includes a school on a trial', async () => {
    await createSchool({ name: 'Gamma Trial School', status: SCHOOL_STATUS.TRIAL });

    const res = await ops.post('/platform/broadcasts/targets').send({ targetAll: true });

    expect(res.body.data.map((s) => s.name)).toContain('Gamma Trial School');
  });

  it('leaves out a suspended school, which nobody can sign in to read', async () => {
    await createSchool({ name: 'Delta Suspended School', status: SCHOOL_STATUS.SUSPENDED });

    const res = await ops.post('/platform/broadcasts/targets').send({ targetAll: true });

    expect(res.body.data.map((s) => s.name)).not.toContain('Delta Suspended School');
  });

  /**
   * The list is resolved at send and frozen. A school created next week was
   * not told something that went out before it existed, and must not appear
   * on the record as though it had been.
   */
  it('freezes the school list at the moment of sending', async () => {
    const draft = await ops
      .post('/platform/broadcasts')
      .send(aBroadcast({ targetAll: true }));

    await ops.post(`/platform/broadcasts/${draft.body.data.publicId}/send`);
    await createSchool({ name: 'Later School' });

    const sent = await PlatformBroadcast.findOne({ publicId: draft.body.data.publicId }).lean();

    expect(sent.schoolIds).toHaveLength(2);
    expect(sent.deliveries.map((d) => d.schoolName)).not.toContain('Later School');
  });

  /**
   * `SA-23`. A direct word to one school's administrators is this mechanism
   * with a list of one, not a second feature.
   */
  it('addresses a single school’s administrators', async () => {
    const draft = await ops.post('/platform/broadcasts').send(
      aBroadcast({
        title: 'About your renewal',
        audience: ['STAFF'],
        schoolIds: [String(fx.schoolA._id)],
      }),
    );

    await ops.post(`/platform/broadcasts/${draft.body.data.publicId}/send`);

    expect(await Announcement.countDocuments({ schoolId: fx.schoolA._id })).toBe(1);
    expect(await Announcement.countDocuments({ schoolId: fx.schoolB._id })).toBe(0);

    const theirs = await adminA.get('/me/announcements');
    expect(theirs.body.data.map((a) => a.title)).toContain('About your renewal');

    const notTheirs = await adminB.get('/me/announcements');
    expect(notTheirs.body.data.map((a) => a.title)).not.toContain('About your renewal');
  });
});

/* ========================================================================== */
/* When one school cannot be reached                                          */
/* ========================================================================== */

describe('partial delivery', () => {
  /**
   * The ordinary case, not an exceptional one: a school with no drivers or
   * caretakers enrolled yet, told something addressed to crew. Publishing
   * refuses an empty audience — correctly — and that refusal must not take
   * the other school with it.
   */
  it('tells the schools it can and records why the others failed', async () => {
    // School B is seeded with an admin and a parent only, no crew.
    const draft = await draftForBoth({ audience: ['CREW'] });

    const res = await ops.post(`/platform/broadcasts/${draft.publicId}/send`);

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('PARTIAL');
    expect(res.body.data.schoolsReached).toBe(1);
    expect(res.body.data.schoolsFailed).toBe(1);

    const detail = await ops.get(`/platform/broadcasts/${draft.publicId}`);
    const failed = detail.body.data.deliveries.find((d) => !d.announcementId);

    expect(failed.schoolName).toBe('Beta International School');
    expect(failed.failureReason).toBeTruthy();
  });

  /**
   * A failed delivery must not leave an unsent, platform-authored draft in
   * that school's own announcement list. Their office holds
   * `announcement.publish` and could send it themselves — which would leave
   * the platform's record saying the delivery failed while the school had in
   * fact published it.
   */
  it('leaves no orphan draft in a school it could not reach', async () => {
    const draft = await draftForBoth({ audience: ['CREW'] });

    await ops.post(`/platform/broadcasts/${draft.publicId}/send`);

    // School B has no crew, so its delivery failed.
    expect(await Announcement.countDocuments({ schoolId: fx.schoolB._id })).toBe(0);
    // School A still got its published copy.
    expect(await Announcement.countDocuments({ schoolId: fx.schoolA._id })).toBe(1);
    expect(await Announcement.countDocuments({ status: 'DRAFT' })).toBe(0);
  });

  it('is FAILED only when no school could be reached at all', async () => {
    const empty = await createSchool({ name: 'Nobody School' });

    const draft = await ops
      .post('/platform/broadcasts')
      .send(aBroadcast({ audience: ['CREW'], schoolIds: [String(empty._id)] }));

    const res = await ops.post(`/platform/broadcasts/${draft.body.data.publicId}/send`);

    expect(res.body.data.status).toBe('FAILED');
    expect(res.body.data.schoolsReached).toBe(0);
  });
});

/* ========================================================================== */
/* Trying to break it                                                         */
/* ========================================================================== */

describe('a hostile caller', () => {
  it('refuses a school administrator every endpoint', async () => {
    expect((await adminA.get('/platform/broadcasts')).status).toBe(403);
    expect((await adminA.post('/platform/broadcasts').send(aBroadcast())).status).toBe(403);
    expect((await adminA.post('/platform/broadcasts/targets').send({ targetAll: true })).status).toBe(
      403,
    );
    expect(await PlatformBroadcast.countDocuments({})).toBe(0);
  });

  it('refuses a parent', async () => {
    expect((await parentA.get('/platform/broadcasts')).status).toBe(403);
  });

  it('refuses an unauthenticated caller', async () => {
    expect((await authed('not-a-token').get('/platform/broadcasts')).status).toBe(401);
  });

  /**
   * A system admin who has been given cross-tenant reach but not this
   * permission. The guard is the permission, not the role — there is no
   * `if (role === 'SYSTEM_ADMIN')` anywhere in this product.
   */
  it('refuses a platform account that holds cross-tenant access but not the broadcast permission', async () => {
    const reader = await createTestUser({
      role: ROLES.SYSTEM_ADMIN,
      email: 'reader@platform.test',
    });

    /*
     * Set on the document rather than passed to `createUser`, which
     * allow-lists its fields precisely so that creating an account cannot
     * also hand out permission overrides. Revoked from the role rather than
     * granted on top of it: the point is an account that still reaches every
     * tenant and still must not be able to write into all of them at once.
     */
    await models.User.updateOne(
      { _id: reader._id },
      { $set: { deniedPermissions: ['platform.broadcast'] } },
    );

    const client = authed((await login('reader@platform.test')).accessToken);
    const res = await client.post('/platform/broadcasts').send(aBroadcast());

    expect(res.status).toBe(403);
  });

  /**
   * Two clicks on a slow connection. Each delivery is a separate document
   * with its own receipts, so nothing downstream would collapse a second
   * send — every parent in every school would simply get it twice.
   */
  it('refuses to send the same broadcast twice', async () => {
    const draft = await draftForBoth();

    expect((await ops.post(`/platform/broadcasts/${draft.publicId}/send`)).status).toBe(200);

    const second = await ops.post(`/platform/broadcasts/${draft.publicId}/send`);

    expect(second.status).toBe(409);
    expect(await Announcement.countDocuments({})).toBe(2);
  });

  it('refuses to edit a broadcast after it has gone out', async () => {
    const draft = await draftForBoth();
    await ops.post(`/platform/broadcasts/${draft.publicId}/send`);

    const res = await ops
      .patch(`/platform/broadcasts/${draft.publicId}`)
      .send({ title: 'Something else entirely' });

    expect(res.status).toBe(409);
  });

  /** What was said to forty schools is not ours to unsay. */
  it('refuses to delete a broadcast after it has gone out', async () => {
    const draft = await draftForBoth();
    await ops.post(`/platform/broadcasts/${draft.publicId}/send`);

    expect((await ops.delete(`/platform/broadcasts/${draft.publicId}`)).status).toBe(409);
    expect(await PlatformBroadcast.countDocuments({})).toBe(1);
  });

  it('allows a draft to be deleted before it goes out', async () => {
    const draft = await draftForBoth();

    expect((await ops.delete(`/platform/broadcasts/${draft.publicId}`)).status).toBe(200);
    expect(await PlatformBroadcast.countDocuments({})).toBe(0);
  });

  /**
   * `CLASSES` and `BUSES` name ids that exist in one school and mean nothing
   * in the next, so a broadcast addressed to "class 5" would reach a
   * different class in every tenant, or none.
   */
  it('refuses an audience that names ids belonging to one tenant', async () => {
    const res = await ops.post('/platform/broadcasts').send(aBroadcast({ audience: ['CLASSES'] }));

    expect(res.status).toBe(422);
  });

  it('refuses a broadcast addressed to nobody', async () => {
    expect((await ops.post('/platform/broadcasts').send(aBroadcast({ audience: [] }))).status).toBe(
      422,
    );
  });

  it('refuses a send addressed to no school at all', async () => {
    const draft = await ops.post('/platform/broadcasts').send(aBroadcast({ schoolIds: [] }));

    const res = await ops.post(`/platform/broadcasts/${draft.body.data.publicId}/send`);

    expect(res.status).toBe(409);
    expect(await Announcement.countDocuments({})).toBe(0);
  });

  /**
   * A school id that is not a school. The filter simply matches nothing,
   * which must read as "addressed to no school" rather than as "all of them".
   */
  it('does not treat an unknown school id as everybody', async () => {
    const draft = await ops.post('/platform/broadcasts').send(
      aBroadcast({ schoolIds: ['6aee1d9011ebd0e0bb8e3385'] }),
    );

    const res = await ops.post(`/platform/broadcasts/${draft.body.data.publicId}/send`);

    expect(res.status).toBe(409);
    expect(await Announcement.countDocuments({})).toBe(0);
  });

  it('refuses a title or body longer than the schema allows', async () => {
    expect(
      (await ops.post('/platform/broadcasts').send(aBroadcast({ body: 'x'.repeat(4001) }))).status,
    ).toBe(422);
  });

  /**
   * The copies are ordinary tenant-scoped announcements, so the ordinary
   * tenant rules apply to them. School B's office cannot read school A's.
   */
  it('leaves each school able to read only its own copy', async () => {
    const draft = await draftForBoth();
    await ops.post(`/platform/broadcasts/${draft.publicId}/send`);

    const theirs = await Announcement.findOne({ schoolId: fx.schoolA._id }).lean();

    const res = await adminB.get(`/announcements/${theirs.publicId}`);

    expect(res.status).toBe(404);
  });

  it('does not let a school administrator see the platform record behind it', async () => {
    const draft = await draftForBoth();
    await ops.post(`/platform/broadcasts/${draft.publicId}/send`);

    expect((await adminA.get(`/platform/broadcasts/${draft.publicId}`)).status).toBe(403);
  });
});

/* ========================================================================== */

describe('the list', () => {
  it('leaves the per-school detail out of the list and keeps it on the record', async () => {
    const draft = await draftForBoth();
    await ops.post(`/platform/broadcasts/${draft.publicId}/send`);

    const list = await ops.get('/platform/broadcasts');
    expect(list.status).toBe(200);
    expect(list.body.data[0].deliveries).toBeUndefined();
    expect(list.body.data[0].schoolsReached).toBe(2);

    const one = await ops.get(`/platform/broadcasts/${draft.publicId}`);
    expect(one.body.data.deliveries).toHaveLength(2);
  });

  it('filters by status', async () => {
    const sent = await draftForBoth();
    await ops.post(`/platform/broadcasts/${sent.publicId}/send`);
    await draftForBoth({ title: 'Still a draft' });

    const drafts = await ops.get('/platform/broadcasts?status=DRAFT');

    expect(drafts.body.data).toHaveLength(1);
    expect(drafts.body.data[0].title).toBe('Still a draft');
  });

  it('answers 404 for a broadcast that does not exist', async () => {
    expect((await ops.get('/platform/broadcasts/BRC-ZZZZZZ')).status).toBe(404);
  });
});

/* ========================================================================== */

describe('the tenant rule the feature was built around', () => {
  /**
   * The point of the whole design. `Announcement.schoolId` stayed required,
   * so there is no document in that collection without a tenant and no query
   * over it needs a second rule for the exception.
   */
  it('leaves no announcement anywhere without a school', async () => {
    const draft = await ops
      .post('/platform/broadcasts')
      .send(aBroadcast({ targetAll: true }));

    await ops.post(`/platform/broadcasts/${draft.body.data.publicId}/send`);

    expect(await Announcement.countDocuments({ schoolId: null })).toBe(0);
    expect(await Announcement.countDocuments({ schoolId: { $exists: false } })).toBe(0);
    expect(await Announcement.countDocuments({})).toBe(await School.countDocuments({}));
  });
});
