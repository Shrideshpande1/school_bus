/**
 * Where everybody is.
 *
 * A run is a loop: it leaves the campus, collects children from their homes,
 * and ends back at the campus. The product could describe none of that. The
 * school had a `location` field nothing ever filled in, a child had no
 * address at all, and a stop was chosen for them from a list of names — so
 * nothing could be measured against anything, and a child assigned two
 * kilometres from home looked exactly like a child assigned outside their
 * gate.
 *
 * These tests are the three rules that make the geometry hold: a campus is a
 * point, a route has exactly one campus end, and a child's home is their own
 * or their parent's but never nobody's.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';

import { connectTestDb, closeTestDb, resetDb, seedTwoSchools } from '../helpers/fixtures.js';
import { addStop, ensureSchoolStop } from '../../src/services/routeService.js';
import {
  nearestStops,
  nearestStopsForStudent,
  stopDistanceReport,
} from '../../src/services/placeService.js';
import { createStudent, updateStudent, getStudent } from '../../src/services/studentService.js';
import { createAccount } from '../../src/services/userService.js';
import { updateOwnSchool } from '../../src/services/schoolService.js';
import { dayReadiness } from '../../src/services/tripService.js';
import { withLocation } from '../../src/services/geocodeService.js';
import { LOCATION_SOURCE } from '../../src/models/shared/addressSchema.js';
import { School } from '../../src/models/School.js';
import { Route } from '../../src/models/Route.js';
import { RouteStop } from '../../src/models/RouteStop.js';
import { Bus } from '../../src/models/Bus.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import { Student } from '../../src/models/Student.js';
import { TransportAssignment } from '../../src/models/TransportAssignment.js';
import { ROLES } from '../../src/constants/roles.js';
import { BUS_OWNERSHIP } from '../../src/constants/domain.js';

/** Latur, Maharashtra — the brief's example region, and roughly 1.5 km apart. */
const CAMPUS = { lat: 18.4088, lng: 76.5604 };
const NEAR = { lat: 18.4098, lng: 76.5614 };
const FAR = { lat: 18.4588, lng: 76.6104 };

const pointAt = ({ lat, lng }) => ({ type: 'Point', coordinates: [lng, lat] });

let fx;
let ctx;
let world;
let counter = 0;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  fx = await seedTwoSchools();
  ctx = { schoolId: String(fx.schoolA._id) };
  world = await buildWorld(fx.schoolA._id);
});

/** A located campus, a route with two stops, and a class to put children in. */
async function buildWorld(schoolId) {
  const n = (counter += 1);

  await School.findByIdAndUpdate(schoolId, {
    $set: {
      location: pointAt(CAMPUS),
      locationSource: LOCATION_SOURCE.MANUAL,
      'address.city': 'Latur',
    },
  });

  const route = await Route.create({ schoolId, name: `Route ${n}`, code: `GEO${n}` });

  const [near, far] = await RouteStop.create([
    { schoolId, routeId: route._id, name: 'Ganj Golai', sequence: 1, location: pointAt(NEAR) },
    { schoolId, routeId: route._id, name: 'Ausa Road', sequence: 2, location: pointAt(FAR) },
  ]);

  const schoolClass = await SchoolClass.create({
    schoolId,
    name: '5',
    level: 5,
    sections: [{ name: 'A' }],
  });

  return { route, near, far, schoolClass };
}

/* -------------------------------------------------------------------------- */
/* The campus                                                                 */
/* -------------------------------------------------------------------------- */

describe('the campus is a point, and the route ends on it', () => {
  it('puts the school on the route as its school stop', async () => {
    const stop = await ensureSchoolStop(ctx, world.route._id);

    expect(stop.isSchool).toBe(true);
    expect(stop.location.coordinates).toEqual([CAMPUS.lng, CAMPUS.lat]);
    // Last, because a morning run ends there.
    expect(stop.sequence).toBe(3);
  });

  it('asking twice leaves one school stop, not two', async () => {
    await ensureSchoolStop(ctx, world.route._id);
    await ensureSchoolStop(ctx, world.route._id);

    const schoolStops = await RouteStop.countDocuments({
      routeId: world.route._id,
      isSchool: true,
    });

    expect(schoolStops).toBe(1);
  });

  it('refuses when the campus is not on the map yet', async () => {
    await School.findByIdAndUpdate(fx.schoolA._id, { $unset: { location: '' } });

    await expect(ensureSchoolStop(ctx, world.route._id)).rejects.toThrow(/no location yet/i);
  });

  it('refuses a second school stop added by hand', async () => {
    await ensureSchoolStop(ctx, world.route._id);

    await expect(
      addStop(ctx, world.route._id, {
        name: 'Back gate',
        lat: CAMPUS.lat,
        lng: CAMPUS.lng,
        isSchool: true,
      }),
    ).rejects.toThrow(/one campus end/i);
  });

  it('a pin dropped by hand is stored as the campus and marked as a person’s', async () => {
    const saved = await updateOwnSchool(ctx, { location: { lat: 18.42, lng: 76.57 } });

    expect(saved.location.coordinates).toEqual([76.57, 18.42]);
    expect(saved.locationSource).toBe(LOCATION_SOURCE.MANUAL);
  });

  it('the day cannot be read as ready while the campus is unplaced', async () => {
    await School.findByIdAndUpdate(fx.schoolA._id, { $unset: { location: '' } });

    const readiness = await dayReadiness(ctx, {});

    expect(readiness.school.located).toBe(false);
    expect(readiness.school.blockers.map((b) => b.code)).toContain('SCHOOL_LOCATION');
  });
});

/* -------------------------------------------------------------------------- */
/* The geocoder, which is usually not configured                              */
/* -------------------------------------------------------------------------- */

describe('a located address is never quietly moved', () => {
  it('keeps a pin a person placed, whatever the text says', async () => {
    const next = {
      line1: 'Somewhere else entirely',
      location: pointAt(CAMPUS),
      locationSource: LOCATION_SOURCE.MANUAL,
    };

    expect(await withLocation(next, { line1: 'The old address' })).toBe(next);
  });

  it('an address with no point is still an address', async () => {
    // No key is configured in the test environment, so nothing can be looked
    // up. The text must survive that: it is what a driver reads.
    const located = await withLocation({ line1: 'Near the water tank', city: 'Latur' }, null);

    expect(located.line1).toBe('Near the water tank');
    expect(located.location).toBeUndefined();
  });
});

/* -------------------------------------------------------------------------- */
/* The child's home                                                           */
/* -------------------------------------------------------------------------- */

describe('a child’s home is their own, or their parent’s', () => {
  const parentAddress = {
    line1: '12 Barshi Road',
    city: 'Latur',
    location: { lat: NEAR.lat, lng: NEAR.lng },
  };

  async function parentWithAddress(email = 'ananya.parent@alpha.test') {
    const { user } = await createAccount(ctx, {
      role: ROLES.PARENT,
      email,
      firstName: 'Ananya',
      lastName: 'Kulkarni',
      address: parentAddress,
    });

    return user;
  }

  it('takes the parent’s address when the child has none', async () => {
    const parent = await parentWithAddress();

    const student = await createStudent(ctx, {
      admissionNumber: 'ADM-2001',
      firstName: 'Aarav',
      lastName: 'Kulkarni',
      classId: world.schoolClass._id,
      parentUserIds: [String(parent._id)],
    });

    const saved = await getStudent(ctx, student._id, { includeSensitive: true });

    expect(saved.homeAddress.line1).toBe('12 Barshi Road');
    expect(saved.homeAddress.location.coordinates).toEqual([NEAR.lng, NEAR.lat]);
  });

  it('leaves a child’s own address alone', async () => {
    const parent = await parentWithAddress('second.parent@alpha.test');

    const student = await createStudent(ctx, {
      admissionNumber: 'ADM-2002',
      firstName: 'Diya',
      lastName: 'Kulkarni',
      classId: world.schoolClass._id,
      parentUserIds: [String(parent._id)],
      homeAddress: { line1: 'With her grandmother, Ausa Road', city: 'Latur' },
    });

    const saved = await getStudent(ctx, student._id, { includeSensitive: true });

    expect(saved.homeAddress.line1).toBe('With her grandmother, Ausa Road');
  });

  it('a later change to the parent does not rewrite the child', async () => {
    const parent = await parentWithAddress('third.parent@alpha.test');

    const student = await createStudent(ctx, {
      admissionNumber: 'ADM-2003',
      firstName: 'Ishaan',
      classId: world.schoolClass._id,
      parentUserIds: [String(parent._id)],
    });

    await updateStudent(ctx, student._id, {
      homeAddress: { line1: 'Moved to Ausa Road', city: 'Latur' },
    });

    const saved = await getStudent(ctx, student._id, { includeSensitive: true });

    expect(saved.homeAddress.line1).toBe('Moved to Ausa Road');
  });

  it('a home address is not handed out with the list', async () => {
    await Student.create({
      schoolId: fx.schoolA._id,
      admissionNumber: 'ADM-2004',
      firstName: 'Vihaan',
      classId: world.schoolClass._id,
      homeAddress: { line1: '4 Market Lane', location: pointAt(NEAR) },
    });

    const plain = await Student.findOne({ admissionNumber: 'ADM-2004' }).lean();

    expect(plain.homeAddress).toBeUndefined();
  });
});

/* -------------------------------------------------------------------------- */
/* Which stop is actually nearest                                             */
/* -------------------------------------------------------------------------- */

describe('the stops nearest a home', () => {
  it('answers nearest first, with the distance to each', async () => {
    const found = await nearestStops(ctx, { ...NEAR, limit: 5 });

    expect(found.map((s) => s.name)).toEqual(['Ganj Golai', 'Ausa Road']);
    expect(found[0].distanceMeters).toBeLessThan(found[1].distanceMeters);
  });

  it('never reaches into another school’s stops', async () => {
    await RouteStop.create({
      schoolId: fx.schoolB._id,
      routeId: (await Route.create({ schoolId: fx.schoolB._id, name: 'Beta 1', code: 'B1' }))._id,
      name: 'Beta Chowk',
      sequence: 1,
      location: pointAt(NEAR),
    });

    const found = await nearestStops(ctx, { ...NEAR, limit: 10 });

    expect(found.map((s) => s.name)).not.toContain('Beta Chowk');
  });

  it('says nothing rather than guessing for a child with no address', async () => {
    const student = await Student.create({
      schoolId: fx.schoolA._id,
      admissionNumber: 'ADM-3001',
      firstName: 'Anaya',
      classId: world.schoolClass._id,
    });

    expect(await nearestStopsForStudent(ctx, student._id)).toEqual({ home: null, stops: [] });
  });
});

/* -------------------------------------------------------------------------- */
/* Did we put anybody somewhere silly                                         */
/* -------------------------------------------------------------------------- */

describe('children a long way from the stop they were given', () => {
  async function assignTo(student, stop) {
    const bus = await Bus.create({
      schoolId: fx.schoolA._id,
      fleetNumber: `GEO-${student.admissionNumber}`,
      ownershipType: BUS_OWNERSHIP.SCHOOL,
      registrationNumber: `MH-24-GE-${1000 + (counter += 1)}`,
      chassisNumber: `GEOCH-${counter}`,
      capacity: 40,
    });

    await TransportAssignment.create({
      schoolId: fx.schoolA._id,
      studentId: student._id,
      busId: bus._id,
      routeId: world.route._id,
      pickupStopId: stop._id,
      dropStopId: stop._id,
      effectiveFrom: new Date(Date.now() - 86_400_000),
    });
  }

  it('names the ones further than the threshold, and the ones with no address', async () => {
    const [wrong, right, unknown] = await Student.create([
      {
        schoolId: fx.schoolA._id,
        admissionNumber: 'ADM-4001',
        firstName: 'Misplaced',
        classId: world.schoolClass._id,
        homeAddress: { location: pointAt(NEAR) },
      },
      {
        schoolId: fx.schoolA._id,
        admissionNumber: 'ADM-4002',
        firstName: 'Correct',
        classId: world.schoolClass._id,
        homeAddress: { location: pointAt(NEAR) },
      },
      {
        schoolId: fx.schoolA._id,
        admissionNumber: 'ADM-4003',
        firstName: 'Unknown',
        classId: world.schoolClass._id,
      },
    ]);

    await assignTo(wrong, world.far);
    await assignTo(right, world.near);
    await assignTo(unknown, world.near);

    const report = await stopDistanceReport(ctx, {});

    expect(report.far.map((r) => r.name)).toEqual(['Misplaced']);
    expect(report.unlocated.map((r) => r.name)).toEqual(['Unknown']);
    expect(report.checked).toBe(3);
  });
});
