/**
 * Demo tenant seeder.
 *
 * Builds the scenario from the product brief — XYZ Public School, two
 * contractors, eight buses, four routes, a full roll of students and their
 * families — so the whole product can be walked through without hand-entering
 * anything.
 *
 *   npm run seed              build what is missing
 *   npm run seed -- --fresh   drop the database first
 *
 * Refuses to run against production. A seeder that can overwrite a live
 * school's records is a seeder that eventually will.
 *
 * Everything goes through the real services where one exists, so the seed
 * exercises the same validation, invariants and audit trail a user would. A
 * seeder that wrote documents directly would happily create the states the
 * application forbids, and the demo would then prove nothing.
 */
import mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { disconnectRedis } from '../config/redis.js';
import { env } from '../config/env.js';
import '../models/index.js';

import { School } from '../models/School.js';
import { User } from '../models/User.js';
import { Contractor } from '../models/Contractor.js';
import { Bus } from '../models/Bus.js';
import { BusDevice } from '../models/BusDevice.js';
import { Driver } from '../models/Driver.js';
import { Caretaker } from '../models/Caretaker.js';
import { Teacher } from '../models/Teacher.js';
import { SchoolClass } from '../models/SchoolClass.js';
import { Student } from '../models/Student.js';
import { Route } from '../models/Route.js';
import { RouteStop } from '../models/RouteStop.js';

import { createUser } from '../services/authService.js';
import { assignStudent } from '../services/transportAssignmentService.js';
import { linkParent } from '../services/studentService.js';
import { ROLES } from '../constants/roles.js';
import { SCHOOL_STATUS, BUS_OWNERSHIP } from '../constants/domain.js';
import { toPoint } from '../utils/geo.js';

import {
  SCHOOL,
  CONTRACTORS,
  BUSES,
  ROUTES,
  CLASSES,
  DRIVERS,
  CARETAKERS,
  TEACHERS,
  FIRST_NAMES,
  SURNAMES,
  FEATURED_PARENT,
} from './demoData.js';

const DEMO_PASSWORD = 'Demo-Password-2026';
const log = (...args) => console.error(...args);

/** Deterministic pseudo-random, so two runs produce the same school. */
let seedValue = 20261002;
const random = () => {
  seedValue = (seedValue * 1103515245 + 12345) & 0x7fffffff;
  return seedValue / 0x7fffffff;
};
const pick = (list) => list[Math.floor(random() * list.length)];

async function seed({ fresh }) {
  if (env.isProduction) {
    log('Refusing to seed a production database.');
    process.exit(1);
  }

  await connectDatabase();

  if (fresh) {
    log('Dropping the existing database…');
    await mongoose.connection.dropDatabase();
  }

  /* School ---------------------------------------------------------------- */

  let school = await School.findOne({ slug: SCHOOL.slug });

  if (!school) {
    school = await School.create({
      ...SCHOOL,
      status: SCHOOL_STATUS.ACTIVE,
      location: toPoint(SCHOOL.location.lat, SCHOOL.location.lng),
      primaryContact: { name: 'Priya Kulkarni', email: 'admin@xyzschool.test', designation: 'Principal' },
      emergencyContact: { name: 'School Office', phone: '+91 2382 000000' },
    });
    log(`School: ${school.name} (${school.publicId})`);
  } else {
    log(`School: ${school.name} — already present`);
  }

  const ctx = { schoolId: String(school._id) };

  /* Contractors ----------------------------------------------------------- */

  const contractors = {};
  for (const data of CONTRACTORS) {
    const { key, ...fields } = data;
    contractors[key] =
      (await Contractor.findOne({ schoolId: school._id, name: fields.name })) ??
      (await Contractor.create({ ...fields, schoolId: school._id }));
  }
  log(`Contractors: ${Object.keys(contractors).length}`);

  /* Routes and stops ------------------------------------------------------- */

  const routes = {};
  const stopsByRoute = {};

  for (const spec of ROUTES) {
    let route = await Route.findOne({ schoolId: school._id, name: spec.name });

    if (!route) {
      route = await Route.create({
        schoolId: school._id,
        name: spec.name,
        code: spec.code,
        area: spec.area,
        morningStartTime: spec.morningStartTime,
        afternoonStartTime: spec.afternoonStartTime,
        corridorMeters: spec.corridorMeters,
        path: { type: 'LineString', coordinates: spec.path.map(({ lat, lng }) => [lng, lat]) },
      });

      await RouteStop.create(
        spec.stops.map((stop, index) => ({
          schoolId: school._id,
          routeId: route._id,
          name: stop.name,
          landmark: stop.landmark,
          sequence: index + 1,
          location: toPoint(stop.lat, stop.lng),
          geofenceRadiusMeters: stop.radius,
          morningArrivalTime: stop.morning,
          afternoonArrivalTime: stop.afternoon,
          isSchool: Boolean(stop.isSchool),
        })),
      );
    }

    routes[spec.key] = route;
    stopsByRoute[spec.key] = await RouteStop.find({ routeId: route._id }).sort({ sequence: 1 }).lean();
  }
  log(`Routes: ${Object.keys(routes).length}, each with ${ROUTES[0].stops.length} stops`);

  /* Crew ------------------------------------------------------------------- */

  const drivers = [];
  for (const [index, spec] of DRIVERS.entries()) {
    const existing = await Driver.findOne({ schoolId: school._id, phone: spec.phone });

    drivers.push(
      existing ??
        (await Driver.create({
          schoolId: school._id,
          firstName: spec.firstName,
          lastName: spec.lastName,
          phone: spec.phone,
          contractorId: spec.contractor ? contractors[spec.contractor]._id : null,
          employmentType: spec.contractor ? BUS_OWNERSHIP.CONTRACTOR : BUS_OWNERSHIP.SCHOOL,
          experienceYears: spec.experienceYears,
          employeeCode: `DRV-${String(index + 1).padStart(3, '0')}`,
          // Expiring in a few weeks, so the document-expiry work has something real.
          licenceExpiresOn: new Date(Date.now() + (30 + index * 20) * 86_400_000),
        })),
    );
  }

  const caretakers = [];
  for (const [index, spec] of CARETAKERS.entries()) {
    const existing = await Caretaker.findOne({ schoolId: school._id, phone: spec.phone });

    caretakers.push(
      existing ??
        (await Caretaker.create({
          schoolId: school._id,
          firstName: spec.firstName,
          lastName: spec.lastName,
          phone: spec.phone,
          contractorId: spec.contractor ? contractors[spec.contractor]._id : null,
          employmentType: spec.contractor ? BUS_OWNERSHIP.CONTRACTOR : BUS_OWNERSHIP.SCHOOL,
          employeeCode: `CRT-${String(index + 1).padStart(3, '0')}`,
        })),
    );
  }
  log(`Crew: ${drivers.length} drivers, ${caretakers.length} caretakers`);

  /* Buses ------------------------------------------------------------------ */

  const routeKeys = Object.keys(routes);
  const buses = [];

  for (const [index, spec] of BUSES.entries()) {
    let bus = await Bus.findOne({ schoolId: school._id, fleetNumber: spec.fleetNumber });

    if (!bus) {
      bus = await Bus.create({
        schoolId: school._id,
        fleetNumber: spec.fleetNumber,
        ownershipType: spec.contractor ? BUS_OWNERSHIP.CONTRACTOR : BUS_OWNERSHIP.SCHOOL,
        contractorId: spec.contractor ? contractors[spec.contractor]._id : null,
        registrationNumber: spec.registration,
        chassisNumber: `MA1TA2${String(index + 1).padStart(9, '0')}`,
        capacity: spec.capacity,
        make: spec.make,
        model: spec.model,
        manufacturedYear: 2019 + (index % 5),
        // Two buses per route, so each route has a morning and afternoon vehicle.
        defaultRouteId: routes[routeKeys[index % routeKeys.length]]._id,
        defaultDriverId: drivers[index]._id,
        defaultCaretakerId: caretakers[index]._id,
      });

      // One registered device per bus, so tracking works out of the box.
      await BusDevice.create({
        schoolId: school._id,
        busId: bus._id,
        deviceId: `demo-device-${spec.fleetNumber.toLowerCase()}`,
        label: `${caretakers[index].firstName}'s phone`,
        deviceType: 'PHONE',
      });
    }

    buses.push(bus);
  }
  log(`Buses: ${buses.length}, each with a registered device`);

  /* Classes ---------------------------------------------------------------- */

  const classes = {};
  for (const spec of CLASSES) {
    classes[spec.name] =
      (await SchoolClass.findOne({ schoolId: school._id, name: spec.name })) ??
      (await SchoolClass.create({
        schoolId: school._id,
        name: spec.name,
        level: spec.level,
        academicYear: '2026-27',
        sections: spec.sections.map((name) => ({ name })),
      }));
  }
  log(`Classes: ${Object.keys(classes).length}`);

  /* Staff accounts --------------------------------------------------------- */

  const accounts = [];

  const ensureUser = async (spec) => {
    const existing = await User.findOne({ schoolId: school._id, email: spec.email });
    if (existing) return existing;

    const user = await createUser({ schoolId: school._id, password: DEMO_PASSWORD, ...spec });
    accounts.push({ role: spec.role, email: spec.email });
    return user;
  };

  await ensureUser({ role: ROLES.SCHOOL_ADMIN, email: 'admin@xyzschool.test', firstName: 'Priya', lastName: 'Kulkarni' });
  await ensureUser({ role: ROLES.TRANSPORT_MANAGER, email: 'transport@xyzschool.test', firstName: 'Sunil', lastName: 'Rathod' });

  /*
   * One administrator per contractor.
   *
   * `contractorId` is what narrows them to their own fleet — the permission set
   * alone does not. Without these accounts the contractor role cannot be signed
   * into at all, so the scoping that distinguishes it is never exercised by
   * anyone actually using the product.
   */
  for (const spec of CONTRACTORS) {
    await ensureUser({
      role: ROLES.CONTRACTOR_ADMIN,
      email: `admin@${spec.key}transport.test`,
      firstName: spec.contactPerson.split(' ')[0],
      lastName: spec.contactPerson.split(' ').slice(1).join(' '),
      phone: spec.phone,
      contractorId: contractors[spec.key]._id,
    });
  }

  /*
   * Every crew member gets a login, linked to their staff record by `staffId`.
   *
   * Not a convenience: tracking ingest checks that the reporter is crew on the
   * trip, so an unlinked caretaker cannot report a position and their bus never
   * appears on the map. In a real school every crew member has the app, and a
   * seed where seven of eight do not is a seed that demonstrates a broken fleet.
   */
  const slugify = (spec) => `${spec.firstName}.${spec.lastName}`.toLowerCase().replace(/[^a-z.]/g, '');

  for (const [index, spec] of DRIVERS.entries()) {
    const record = drivers[index];
    if (record.userId) continue;

    const user = await ensureUser({
      role: ROLES.DRIVER,
      email: spec.email ?? `${slugify(spec)}@xyzschool.test`,
      firstName: spec.firstName,
      lastName: spec.lastName,
      phone: spec.phone,
      staffId: record._id,
      contractorId: record.contractorId,
    });
    await Driver.updateOne({ _id: record._id }, { $set: { userId: user._id } });
  }

  for (const [index, spec] of CARETAKERS.entries()) {
    const record = caretakers[index];
    if (record.userId) continue;

    const user = await ensureUser({
      role: ROLES.CARETAKER,
      email: spec.email ?? `${slugify(spec)}@xyzschool.test`,
      firstName: spec.firstName,
      lastName: spec.lastName,
      phone: spec.phone,
      staffId: record._id,
      contractorId: record.contractorId,
    });
    await Caretaker.updateOne({ _id: record._id }, { $set: { userId: user._id } });
  }

  for (const spec of TEACHERS) {
    const existing = await Teacher.findOne({ schoolId: school._id, email: spec.email });
    if (existing) continue;

    const { classes: classNames = [], ...teacherSpec } = spec;

    const teacher = await Teacher.create({
      schoolId: school._id,
      ...teacherSpec,
      // What scopes them. Without it a teacher signs in to an empty screen.
      assignments: classNames
        .filter((name) => classes[name])
        .map((name, index) => ({ classId: classes[name]._id, isClassTeacher: index === 0 })),
    });
    const user = await ensureUser({
      role: ROLES.TEACHER,
      email: spec.email,
      firstName: spec.firstName,
      lastName: spec.lastName,
      staffId: teacher._id,
    });
    await Teacher.updateOne({ _id: teacher._id }, { $set: { userId: user._id } });

    // Every class names its class teacher, so the link reads from both ends.
    if (classNames[0] && classes[classNames[0]]) {
      await SchoolClass.updateOne(
        { _id: classes[classNames[0]]._id },
        { $set: { classTeacherId: teacher._id } },
      );
    }
  }

  let systemAdmin = await User.findOne({ role: ROLES.SYSTEM_ADMIN, email: 'ops@platform.test' });
  if (!systemAdmin) {
    systemAdmin = await createUser({
      role: ROLES.SYSTEM_ADMIN,
      email: 'ops@platform.test',
      password: DEMO_PASSWORD,
      firstName: 'System',
      lastName: 'Admin',
    });
    accounts.push({ role: ROLES.SYSTEM_ADMIN, email: 'ops@platform.test' });
  }

  /* Students and families --------------------------------------------------- */

  const existingStudents = await Student.countDocuments({ schoolId: school._id });

  if (existingStudents === 0) {
    await seedFamilies({ school, ctx, classes, routes, stopsByRoute, buses, accounts });
  } else {
    log(`Students: ${existingStudents} — already present`);
  }

  /* Report ------------------------------------------------------------------ */

  await report(school, accounts);
}

/**
 * Students, parents and transport assignments.
 *
 * Assignments go through `assignStudent`, so capacity is enforced and the
 * effective-dating and audit trail are exactly what a real assignment produces.
 */
async function seedFamilies({ school, ctx, classes, routes, stopsByRoute, buses, accounts }) {
  const routeKeys = Object.keys(routes);
  let admissionCounter = 1;
  let parentCounter = 1;

  /** Buses serving a route, so a child is assigned to one that actually runs it. */
  const busesForRoute = (routeKey) =>
    buses.filter((b) => String(b.defaultRouteId) === String(routes[routeKey]._id));

  /**
   * Rotates which bus on a route is tried first.
   *
   * Without this the first bus absorbs its whole capacity before the second is
   * touched, leaving half the fleet empty — correct behaviour from
   * `assignStudent`, but a poor demo and not how a school balances a route.
   */
  const rotation = {};

  const createStudent = async ({ firstName, lastName, className, section, routeKey }) => {
    const schoolClass = classes[className];
    const sectionDoc = schoolClass.sections.find((s) => s.name === section) ?? schoolClass.sections[0];

    const student = await Student.create({
      schoolId: school._id,
      admissionNumber: `ADM-2026-${String(admissionCounter++).padStart(4, '0')}`,
      firstName,
      lastName,
      classId: schoolClass._id,
      sectionId: sectionDoc._id,
      usesTransport: true,
    });

    const onRoute = busesForRoute(routeKey);
    const offset = (rotation[routeKey] = (rotation[routeKey] ?? -1) + 1);
    // Start from a different bus each time, then fall through the rest.
    const candidates = onRoute.map((_, i) => onRoute[(offset + i) % onRoute.length]);

    const stops = stopsByRoute[routeKey];
    // Not the school gate: a child boards at a neighbourhood stop.
    const stop = stops[Math.floor(random() * (stops.length - 1))];

    for (const bus of candidates) {
      try {
        await assignStudent(ctx, {
          studentId: student._id,
          busId: bus._id,
          routeId: routes[routeKey]._id,
          pickupStopId: stop._id,
          dropStopId: stop._id,
        });
        return { student, bus };
      } catch (err) {
        // A full bus is a legitimate outcome; try the next one on this route.
        if (err.code !== 'CAPACITY_EXCEEDED') throw err;
      }
    }

    log(`  every bus on ${routeKey} is full — ${firstName} has no transport`);
    return { student, bus: null };
  };

  /* The family from the brief: three children, three different buses. */
  const featuredParent = await createUser({
    schoolId: school._id,
    role: ROLES.PARENT,
    email: FEATURED_PARENT.email,
    password: DEMO_PASSWORD,
    firstName: FEATURED_PARENT.firstName,
    lastName: FEATURED_PARENT.lastName,
    phone: FEATURED_PARENT.phone,
  });
  accounts.push({ role: ROLES.PARENT, email: FEATURED_PARENT.email, note: '3 children' });

  for (const child of FEATURED_PARENT.children) {
    const { student } = await createStudent({
      ...child,
      lastName: FEATURED_PARENT.lastName,
    });
    await linkParent(ctx, { studentId: student._id, parentUserId: featuredParent._id });
  }

  /* The rest of the roll. */
  const classNames = Object.keys(classes);
  let created = FEATURED_PARENT.children.length;

  for (let i = 0; i < 117; i += 1) {
    const surname = pick(SURNAMES);
    const className = pick(classNames);
    const section = pick(classes[className].sections).name;
    const routeKey = routeKeys[i % routeKeys.length];

    const { student } = await createStudent({
      firstName: pick(FIRST_NAMES),
      lastName: surname,
      className,
      section,
      routeKey,
    });

    // Roughly one family in four has a login; the rest are records only.
    if (random() < 0.25) {
      const parent = await createUser({
        schoolId: school._id,
        role: ROLES.PARENT,
        email: `parent${parentCounter++}@example.test`,
        password: DEMO_PASSWORD,
        firstName: pick(['Sunil', 'Manisha', 'Rajesh', 'Swati', 'Amol', 'Vidya']),
        lastName: surname,
      });
      await linkParent(ctx, { studentId: student._id, parentUserId: parent._id });
    }

    created += 1;
  }

  log(`Students: ${created}, assigned across ${routeKeys.length} routes`);
}

async function report(school, accounts) {
  const [buses, students, parents, routes] = await Promise.all([
    Bus.countDocuments({ schoolId: school._id }),
    Student.countDocuments({ schoolId: school._id }),
    User.countDocuments({ schoolId: school._id, role: ROLES.PARENT }),
    Route.countDocuments({ schoolId: school._id }),
  ]);

  log(`\n${school.name}`);
  log(`  ${buses} buses · ${routes} routes · ${students} students · ${parents} parent accounts`);

  log(`\nSign in with the password: ${DEMO_PASSWORD}\n`);

  // One per role, so every part of the product can be signed into.
  const headline = [
    ['System admin', 'ops@platform.test'],
    ['School admin', 'admin@xyzschool.test'],
    ['Transport manager', 'transport@xyzschool.test'],
    ['Contractor admin', `admin@${CONTRACTORS[0].key}transport.test`],
    ['Driver', 'rahul.patil@xyzschool.test'],
    ['Caretaker', 'sneha.jadhav@xyzschool.test'],
    ['Teacher', 'sharma@xyzschool.test'],
    ['Parent (3 children)', FEATURED_PARENT.email],
  ];

  const width = Math.max(...headline.map(([label]) => label.length));
  for (const [label, email] of headline) log(`  ${label.padEnd(width)}  ${email}`);

  log('\nNext:');
  log('  npm run seed:trip     create today’s morning trip');
  log('  npm run simulate      drive the buses along their routes');
  void accounts;
}

const fresh = process.argv.includes('--fresh');

seed({ fresh })
  .then(async () => {
    await disconnectDatabase();
    await disconnectRedis();
    process.exit(0);
  })
  .catch(async (err) => {
    log(`\nSeed failed: ${err.message}`);
    if (err.stack) log(err.stack.split('\n').slice(1, 4).join('\n'));
    await disconnectDatabase().catch(() => {});
    await disconnectRedis().catch(() => {});
    process.exit(1);
  });
