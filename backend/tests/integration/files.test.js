/**
 * Files (`PL-27`, `SC-22`, `SC-28`, `SA-22`, `PA-12`, `CO-04`).
 *
 * Almost everything here is one question asked six ways: **may this person
 * read this file?** A file feature that works perfectly and answers that
 * wrongly once is worse than no file feature, because the thing it leaks is a
 * child's document.
 *
 * So the tests are mostly refusals. The upload path gets the type and size
 * checks `docs/SECURITY.md` asks for; the read path gets a case per audience,
 * including the two that should see nothing.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';

import { login, authed, api, base } from '../helpers/api.js';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools } from '../helpers/fixtures.js';
import { StoredFile } from '../../src/models/StoredFile.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import { Student } from '../../src/models/Student.js';
import { Bus } from '../../src/models/Bus.js';
import { User } from '../../src/models/User.js';
import { AuditLog } from '../../src/models/AuditLog.js';
import { env } from '../../src/config/env.js';
import { AUDIT_ACTION, BUS_OWNERSHIP } from '../../src/constants/domain.js';
import { sweepExpiringDocuments, stageFor } from '../../src/jobs/documentExpiry.js';

let fx;
let admin;
let parent;
let world;

beforeAll(connectTestDb);

afterAll(async () => {
  // The disk provider really writes; leaving a tree of test uploads behind
  // would make a later run's "already exists" look like a bug.
  await rm(resolve(env.storage.diskRoot), { recursive: true, force: true });
  await closeTestDb();
});

/** A tiny but genuine PDF, so the type check is exercised on real bytes. */
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'utf8');

async function buildSchool(schoolId) {
  const klass = await SchoolClass.create({ schoolId, name: '5', level: 5 });

  const parentUser = await User.findOne({ email: 'parent@alpha.test' });
  const child = await Student.create({
    schoolId,
    admissionNumber: 'ADM-FILE',
    firstName: 'Aarav',
    lastName: 'Deshpande',
    classId: klass._id,
    parentUserIds: [parentUser._id],
  });
  await User.updateOne({ _id: parentUser._id }, { $addToSet: { childStudentIds: child._id } });

  const otherChild = await Student.create({
    schoolId,
    admissionNumber: 'ADM-OTHER',
    firstName: 'Riya',
    lastName: 'Sharma',
    classId: klass._id,
  });

  const bus = await Bus.create({
    schoolId,
    fleetNumber: 'BUS-001',
    ownershipType: BUS_OWNERSHIP.SCHOOL,
    registrationNumber: 'MH-24-FL-1001',
    chassisNumber: 'CHASSIS-FILE',
    capacity: 40,
  });

  return { klass, child, otherChild, bus, parentUser };
}

beforeEach(async () => {
  await resetDb();
  await StoredFile.deleteMany({});
  fx = await seedTwoSchools();
  world = await buildSchool(fx.schoolA._id);

  admin = authed((await login('admin@alpha.test')).accessToken);
  parent = authed((await login('parent@alpha.test')).accessToken);
});

/** Uploading is multipart, so it goes through supertest's own field API. */
function upload(token, fields, { file = PDF, filename = 'licence.pdf', type = 'application/pdf' } = {}) {
  const req = api()
    .post(`${base}/files`)
    .set('Authorization', `Bearer ${token}`);

  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) req.field(key, String(value));
  }

  return req.attach('file', file, { filename, contentType: type });
}

let adminToken;
let parentToken;

beforeEach(async () => {
  adminToken = (await login('admin@alpha.test')).accessToken;
  parentToken = (await login('parent@alpha.test')).accessToken;
});

/* -------------------------------------------------------------------------- */

describe('uploading', () => {
  it('stores a document against a bus', async () => {
    const res = await upload(adminToken, {
      ownerType: 'BUS',
      ownerId: String(world.bus._id),
      label: 'Insurance',
      documentKind: 'INSURANCE',
      expiresOn: '2027-03-31',
    });

    expect(res.status).toBe(201);
    expect(res.body.data.publicId).toMatch(/^FIL-/);
    expect(res.body.data.size).toBe(PDF.length);
    // Default visibility is the narrowest one, not the convenient one.
    expect(res.body.data.visibility).toBe('STAFF');
  });

  /*
   * `docs/SECURITY.md`: the storage name must not be the uploaded name, and
   * the key must never reach a client — a leaked key would make the bucket
   * the access boundary instead of the service.
   */
  it('never returns the storage key, and never names it after the upload', async () => {
    const res = await upload(adminToken, { ownerType: 'SCHOOL' }, { filename: 'my licence.pdf' });

    expect(res.body.data.key).toBeUndefined();
    expect(res.body.data.originalName).toBe('my licence.pdf');

    const stored = await StoredFile.findOne({ publicId: res.body.data.publicId }).lean();
    expect(stored.key).not.toContain('licence');
    expect(stored.key).toContain(String(fx.schoolA._id));
  });

  it('refuses a type that is not on the allowlist', async () => {
    const res = await upload(
      adminToken,
      { ownerType: 'SCHOOL' },
      { file: Buffer.from('#!/bin/sh\necho hi\n'), filename: 'run.sh', type: 'application/x-sh' },
    );

    expect(res.status).toBe(422);
  });

  /* Renaming a script to .pdf must not get it past the check. */
  it('refuses a name and a type that disagree', async () => {
    const res = await upload(
      adminToken,
      { ownerType: 'SCHOOL' },
      { file: PDF, filename: 'invoice.exe', type: 'application/pdf' },
    );

    expect(res.status).toBe(422);
  });

  it('refuses a file larger than the limit', async () => {
    const tooBig = Buffer.alloc(env.storage.maxBytes + 1024, 0x41);

    const res = await upload(adminToken, { ownerType: 'SCHOOL' }, { file: tooBig });

    expect(res.status).toBe(422);
  });

  it('refuses an owner in another school', async () => {
    const theirBus = await Bus.create({
      schoolId: fx.schoolB._id,
      fleetNumber: 'BUS-B01',
      ownershipType: BUS_OWNERSHIP.SCHOOL,
      registrationNumber: 'MH-24-FL-9001',
      chassisNumber: 'CHASSIS-B',
      capacity: 40,
    });

    const res = await upload(adminToken, { ownerType: 'BUS', ownerId: String(theirBus._id) });

    expect(res.status).toBe(404);
  });

  it('refuses a parent the right to upload', async () => {
    const res = await upload(parentToken, { ownerType: 'SCHOOL' });
    expect(res.status).toBe(403);
  });

  it('audits it', async () => {
    const res = await upload(adminToken, { ownerType: 'SCHOOL' });

    const audit = await AuditLog.findOne({
      action: AUDIT_ACTION.FILE_UPLOADED,
      'target.publicId': res.body.data.publicId,
    }).lean();

    expect(audit).toBeTruthy();
  });
});

/* -------------------------------------------------------------------------- */

describe('who may read it', () => {
  async function shared(visibility, ownerId = world.child._id) {
    const res = await upload(adminToken, {
      ownerType: 'STUDENT',
      ownerId: String(ownerId),
      visibility,
      label: 'Report',
    });
    expect(res.status).toBe(201);
    return res.body.data;
  }

  it('shows a guardian a file shared with guardians of their own child', async () => {
    const file = await shared('GUARDIANS');

    const res = await parent.get(`/files/${file.publicId}`);
    expect(res.status).toBe(200);
  });

  /* The leak this whole feature has to not have. */
  it('hides another child’s guardian file from a parent', async () => {
    const file = await shared('GUARDIANS', world.otherChild._id);

    const res = await parent.get(`/files/${file.publicId}`);
    expect(res.status).toBe(404);
    expect((await parent.get(`/files/${file.publicId}/download`)).status).toBe(404);
  });

  it('hides a staff-only file from a parent, even on their own child', async () => {
    const file = await shared('STAFF');

    expect((await parent.get(`/files/${file.publicId}`)).status).toBe(404);
  });

  it('shows every parent a file shared with all parents', async () => {
    const res = await upload(adminToken, {
      ownerType: 'SCHOOL',
      visibility: 'ALL_PARENTS',
      label: 'Fee circular',
    });

    expect((await parent.get(`/files/${res.body.data.publicId}`)).status).toBe(200);
  });

  it('never reaches another school', async () => {
    const file = await shared('ALL_PARENTS');
    const outsider = authed((await login('admin@beta.test')).accessToken);

    expect((await outsider.get(`/files/${file.publicId}`)).status).toBe(404);
  });

  it('lists a family’s own files and nobody else’s (`PA-12`)', async () => {
    await shared('GUARDIANS');
    await shared('GUARDIANS', world.otherChild._id);
    await upload(adminToken, { ownerType: 'SCHOOL', visibility: 'ALL_PARENTS', label: 'Circular' });
    await upload(adminToken, { ownerType: 'SCHOOL', visibility: 'STAFF', label: 'Internal' });

    const res = await parent.get('/me/files');

    expect(res.status).toBe(200);
    // Their own child's, plus the circular. Not the other child's, not the internal one.
    expect(res.body.data).toHaveLength(2);
    expect(res.body.data.map((f) => f.label).sort()).toEqual(['Circular', 'Report']);
  });

  it('names the child a shared file belongs to', async () => {
    await shared('GUARDIANS');
    const res = await parent.get('/me/files');

    expect(res.body.data[0].forChild).toBe('Aarav Deshpande');
  });
});

/* -------------------------------------------------------------------------- */

describe('downloading', () => {
  it('sends the bytes back, as an attachment', async () => {
    const created = await upload(adminToken, { ownerType: 'SCHOOL' });

    const res = await admin.get(`/files/${created.body.data.publicId}/download`);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    // Never inline: an uploaded PDF or SVG must not render in this origin.
    expect(res.headers['content-disposition']).toMatch(/^attachment/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.from(res.body).length).toBe(PDF.length);
  });

  it('audits the read', async () => {
    const created = await upload(adminToken, { ownerType: 'SCHOOL' });
    await admin.get(`/files/${created.body.data.publicId}/download`);

    const audit = await AuditLog.findOne({
      action: AUDIT_ACTION.FILE_DOWNLOADED,
      'target.publicId': created.body.data.publicId,
    }).lean();

    expect(audit).toBeTruthy();
  });
});

/* -------------------------------------------------------------------------- */

describe('signed links', () => {
  let file;

  beforeEach(async () => {
    const res = await upload(adminToken, {
      ownerType: 'STUDENT',
      ownerId: String(world.child._id),
      visibility: 'GUARDIANS',
      label: 'Report',
    });
    file = res.body.data;
  });

  it('serves a file to a link the parent was given, with no header at all', async () => {
    const link = await parent.post(`/files/${file.publicId}/link`).send({});
    expect(link.status).toBe(200);

    // No Authorization header: this is the case the link exists for.
    const res = await api().get(
      `${base}/files/${file.publicId}/download?token=${link.body.data.token}`,
    );

    expect(res.status).toBe(200);
    expect(Buffer.from(res.body).length).toBe(PDF.length);
  });

  /*
   * The property that makes a signed link acceptable for a child's document:
   * it names its holder, so forwarding it gives nothing away.
   */
  it('is useless to anyone else, because it names who it was issued to', async () => {
    const link = await parent.post(`/files/${file.publicId}/link`).send({});
    const [expiresAt, , signature] = link.body.data.token.split('.');

    const forged = `${expiresAt}.${String(fx.adminA._id)}.${signature}`;

    const res = await api().get(`${base}/files/${file.publicId}/download?token=${forged}`);
    expect(res.status).toBe(403);
  });

  it('refuses a tampered signature', async () => {
    const link = await parent.post(`/files/${file.publicId}/link`).send({});
    const token = `${link.body.data.token.slice(0, -2)}xy`;

    expect((await api().get(`${base}/files/${file.publicId}/download?token=${token}`)).status).toBe(403);
  });

  it('refuses an expired one', async () => {
    const expired = `${Date.now() - 1000}.${String(world.parentUser._id)}.whatever`;

    expect((await api().get(`${base}/files/${file.publicId}/download?token=${expired}`)).status).toBe(403);
  });

  it('cannot be minted for a file the asker could not read', async () => {
    const theirs = await upload(adminToken, {
      ownerType: 'STUDENT',
      ownerId: String(world.otherChild._id),
      visibility: 'GUARDIANS',
    });

    const res = await parent.post(`/files/${theirs.body.data.publicId}/link`).send({});
    expect(res.status).toBe(404);
  });
});

/* -------------------------------------------------------------------------- */

describe('documents that expire (`SC-22`, `CO-04`)', () => {
  const inDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

  beforeEach(async () => {
    await upload(adminToken, {
      ownerType: 'BUS',
      ownerId: String(world.bus._id),
      label: 'Insurance',
      documentKind: 'INSURANCE',
      expiresOn: inDays(10),
    });
    await upload(adminToken, {
      ownerType: 'BUS',
      ownerId: String(world.bus._id),
      label: 'Fitness',
      documentKind: 'FITNESS',
      expiresOn: inDays(-5),
    });
    await upload(adminToken, {
      ownerType: 'BUS',
      ownerId: String(world.bus._id),
      label: 'Permit',
      documentKind: 'PERMIT',
      expiresOn: inDays(200),
    });
  });

  it('lists what is lapsing, soonest first, including what already has', async () => {
    const res = await admin.get('/files/expiring?withinDays=30');

    expect(res.status).toBe(200);
    // A lapsed certificate is more urgent than one lapsing next week.
    expect(res.body.data.map((f) => f.label)).toEqual(['Fitness', 'Insurance']);
  });

  it('leaves out one that is not due yet', async () => {
    const res = await admin.get('/files/expiring?withinDays=30');
    expect(res.body.data.map((f) => f.label)).not.toContain('Permit');
  });

  it('lists everything attached to one bus', async () => {
    const res = await admin.get(`/files?ownerType=BUS&ownerId=${world.bus._id}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(3);
  });
});

/* -------------------------------------------------------------------------- */

describe('sharing and removing', () => {
  it('shares a staff file with a family afterwards (`SC-28`)', async () => {
    const created = await upload(adminToken, {
      ownerType: 'STUDENT',
      ownerId: String(world.child._id),
    });

    expect((await parent.get(`/files/${created.body.data.publicId}`)).status).toBe(404);

    const res = await admin
      .patch(`/files/${created.body.data.publicId}`)
      .send({ visibility: 'GUARDIANS' });

    expect(res.status).toBe(200);
    expect((await parent.get(`/files/${created.body.data.publicId}`)).status).toBe(200);
  });

  /*
   * Soft deletion. "Who removed the insurance certificate, and when" is a
   * question a school will eventually need answered.
   */
  it('removes the bytes and keeps the record', async () => {
    const created = await upload(adminToken, { ownerType: 'SCHOOL' });
    const id = created.body.data.publicId;

    expect((await admin.delete(`/files/${id}`)).status).toBe(200);

    const row = await StoredFile.findOne({ publicId: id }).lean();
    expect(row.deletedAt).toBeTruthy();
    expect(String(row.deletedBy)).toBe(String(fx.adminA._id));

    expect((await admin.get(`/files/${id}`)).status).toBe(404);
  });

  it('refuses a parent the right to remove one', async () => {
    const created = await upload(adminToken, {
      ownerType: 'STUDENT',
      ownerId: String(world.child._id),
      visibility: 'GUARDIANS',
    });

    expect((await parent.delete(`/files/${created.body.data.publicId}`)).status).toBe(403);
  });
});

/* -------------------------------------------------------------------------- */

describe('expiry alerting (`SC-22`)', () => {
  const at = (days) => new Date(Date.now() + days * 86_400_000);

  it('places a document in the right stage', () => {
    expect(stageFor(at(-1))?.key).toBe('LAPSED');
    expect(stageFor(at(3))?.key).toBe('WEEK');
    expect(stageFor(at(20))?.key).toBe('MONTH');
    // Not due yet is not a stage, so nothing is said about it.
    expect(stageFor(at(60))).toBeNull();
    expect(stageFor(null)).toBeNull();
  });

  async function document(daysUntilExpiry) {
    const res = await upload(adminToken, {
      ownerType: 'BUS',
      ownerId: String(world.bus._id),
      label: 'Fitness',
      documentKind: 'FITNESS',
      expiresOn: at(daysUntilExpiry).toISOString().slice(0, 10),
    });
    return StoredFile.findOne({ publicId: res.body.data.publicId });
  }

  it('reports a lapsing document once, not once per sweep', async () => {
    await document(20);

    expect((await sweepExpiringDocuments()).notified).toBe(1);
    // The failure that makes people switch alerting off.
    expect((await sweepExpiringDocuments()).notified).toBe(0);
    expect((await sweepExpiringDocuments()).notified).toBe(0);
  });

  /*
   * The point of staging. A document reported a month out must be reported
   * again when it is a week out, and again when it lapses — three warnings,
   * not one and then silence.
   */
  it('speaks again when the document moves into a nearer stage', async () => {
    const file = await document(20);

    expect((await sweepExpiringDocuments()).notified).toBe(1);

    // Three weeks later it is overdue; the sweep is run as of that day.
    const later = new Date(Date.now() + 21 * 86_400_000);
    expect((await sweepExpiringDocuments({ now: later })).notified).toBe(1);

    const after = await StoredFile.findById(file._id).lean();
    expect(after.expiryNotifiedAt).toBeTruthy();
  });

  it('says nothing about a document that is not due', async () => {
    await document(200);
    expect((await sweepExpiringDocuments()).notified).toBe(0);
  });

  it('says nothing about one that has been removed', async () => {
    const file = await document(5);
    await admin.delete(`/files/${file.publicId}`);

    expect((await sweepExpiringDocuments()).notified).toBe(0);
  });
});
