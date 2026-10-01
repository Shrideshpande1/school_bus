/**
 * Demo tenant seeder.
 *
 * Builds the exact scenario from the product brief — XYZ Public School, two
 * contractors, eight buses — so the application can be walked through without
 * hand-entering data.
 *
 *   npm run seed            add to whatever is there
 *   npm run seed -- --fresh wipe the database first
 *
 * Refuses to run against production. A seeder that can overwrite a live school's
 * records is a seeder that eventually will.
 *
 * M1 seeds accounts only; later milestones extend this file as their models land.
 */
import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { disconnectRedis } from '../config/redis.js';
import { env } from '../config/env.js';
import { School } from '../models/School.js';
import { User } from '../models/User.js';
import { createUser } from '../services/authService.js';
import { ROLES } from '../constants/roles.js';
import { SCHOOL_STATUS } from '../constants/domain.js';
import mongoose from 'mongoose';

/** Obviously a demo password, and long enough to pass the policy. */
const DEMO_PASSWORD = 'Demo-Password-2026';

const log = (...args) => console.error(...args);

const PEOPLE = [
  { role: ROLES.SCHOOL_ADMIN, email: 'admin@xyzschool.test', firstName: 'Priya', lastName: 'Kulkarni' },
  { role: ROLES.TRANSPORT_MANAGER, email: 'transport@xyzschool.test', firstName: 'Sunil', lastName: 'Rathod' },
  { role: ROLES.DRIVER, email: 'rahul.patil@xyzschool.test', firstName: 'Rahul', lastName: 'Patil' },
  { role: ROLES.CARETAKER, email: 'sneha.jadhav@xyzschool.test', firstName: 'Sneha', lastName: 'Jadhav' },
  { role: ROLES.TEACHER, email: 'sharma@xyzschool.test', firstName: 'Meera', lastName: 'Sharma' },
  { role: ROLES.PARENT, email: 'deshpande@example.test', firstName: 'Anil', lastName: 'Deshpande' },
];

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

  let school = await School.findOne({ slug: 'xyz-public-school' });
  if (!school) {
    school = await School.create({
      name: 'XYZ Public School',
      slug: 'xyz-public-school',
      status: SCHOOL_STATUS.ACTIVE,
      address: { line1: 'Barshi Road', city: 'Latur', state: 'Maharashtra', postalCode: '413512', country: 'India' },
      // Latur, Maharashtra — the brief's example region.
      location: { type: 'Point', coordinates: [76.5604, 18.4088] },
      primaryContact: { name: 'Priya Kulkarni', email: 'admin@xyzschool.test', designation: 'Principal' },
      emergencyContact: { name: 'School Office', phone: '+91 2382 000000' },
    });
    log(`Created school ${school.name} (${school.publicId})`);
  } else {
    log(`School ${school.name} already exists`);
  }

  /* Accounts -------------------------------------------------------------- */

  const created = [];
  for (const person of PEOPLE) {
    const existing = await User.findOne({ schoolId: school._id, email: person.email });
    if (existing) continue;

    await createUser({ schoolId: school._id, password: DEMO_PASSWORD, ...person });
    created.push(person);
  }

  /* Platform operator ----------------------------------------------------- */

  let systemAdmin = await User.findOne({ role: ROLES.SYSTEM_ADMIN, email: 'ops@platform.test' });
  if (!systemAdmin) {
    systemAdmin = await createUser({
      role: ROLES.SYSTEM_ADMIN,
      email: 'ops@platform.test',
      password: DEMO_PASSWORD,
      firstName: 'Platform',
      lastName: 'Operator',
    });
    created.push({ role: ROLES.SYSTEM_ADMIN, email: 'ops@platform.test' });
  }

  /* Report ---------------------------------------------------------------- */

  log(`\nSeeded ${created.length} new account(s). Sign in with:\n`);
  log(`  Password for every demo account:  ${DEMO_PASSWORD}\n`);

  const all = await User.find({}).sort({ role: 1 }).lean();
  const width = Math.max(...all.map((u) => u.role.length));
  for (const user of all) {
    log(`  ${user.role.padEnd(width)}  ${user.email}`);
  }

  log('\nBuses, routes, students and trips are seeded in later milestones.');
}

const fresh = process.argv.includes('--fresh');

seed({ fresh })
  .then(async () => {
    await disconnectDatabase();
    await disconnectRedis();
    process.exit(0);
  })
  .catch(async (err) => {
    log('\nSeed failed:', err.message);
    await disconnectDatabase().catch(() => {});
    await disconnectRedis().catch(() => {});
    process.exit(1);
  });
