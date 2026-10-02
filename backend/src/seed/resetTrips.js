/**
 * Reset today's trips for the demo school, and create a fresh one.
 *
 *   npm run seed:trip
 *
 * The trip model enforces one trip per bus, per type, per day — which is
 * correct, and which means the crew driver script cannot run twice without
 * clearing what the previous run left behind.
 *
 * This lives in the seed directory and is a development tool. It refuses to run
 * against production, and it only ever touches the demo school: a script that
 * can delete a real school's operational records is a script that eventually
 * will.
 */
import mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { disconnectRedis } from '../config/redis.js';
import { env } from '../config/env.js';
import { School } from '../models/School.js';
import { Bus } from '../models/Bus.js';
import { Route } from '../models/Route.js';
import { Driver } from '../models/Driver.js';
import { Caretaker } from '../models/Caretaker.js';
import { Trip } from '../models/Trip.js';
import { TripStudent } from '../models/TripStudent.js';
import { createTrip, toServiceDate } from '../services/tripService.js';
import { TRIP_TYPE, BUS_STATUS } from '../constants/domain.js';

const DEMO_SLUG = 'xyz-public-school';
const log = (...args) => console.error(...args);

async function run() {
  if (env.isProduction) {
    log('Refusing to run against production.');
    process.exit(1);
  }

  await connectDatabase();

  const school = await School.findOne({ slug: DEMO_SLUG }).lean();
  if (!school) {
    log(`No school with slug "${DEMO_SLUG}". Run: npm run seed`);
    process.exit(1);
  }

  const day = toServiceDate();
  const dayEnd = new Date(day.getTime() + 86_400_000);

  const todays = await Trip.find({
    schoolId: school._id,
    serviceDate: { $gte: day, $lt: dayEnd },
  }).lean();

  if (todays.length) {
    const tripIds = todays.map((t) => t._id);

    /*
     * Attendance events are immutable through the application — the schema
     * refuses updateOne and deleteOne. That protection is deliberate and stays
     * on; clearing demo data goes around it at the driver level, which is
     * exactly the kind of thing that should require going around something.
     */
    const events = await mongoose.connection
      .collection('attendanceEvents')
      .deleteMany({ tripId: { $in: tripIds } });

    await TripStudent.deleteMany({ tripId: { $in: tripIds } });
    await Trip.deleteMany({ _id: { $in: tripIds } });

    log(
      `Cleared ${todays.length} trip(s), their manifests and ${events.deletedCount} attendance event(s).`,
    );
  }

  const [bus, route, driver, caretaker] = await Promise.all([
    Bus.findOne({ schoolId: school._id }).sort({ fleetNumber: 1 }).lean(),
    Route.findOne({ schoolId: school._id }).sort({ name: 1 }).lean(),
    Driver.findOne({ schoolId: school._id }).lean(),
    Caretaker.findOne({ schoolId: school._id }).lean(),
  ]);

  if (!bus || !route) {
    log('The demo school needs at least one bus and one route first.');
    process.exit(1);
  }

  // A previous run may have left the bus in transit.
  await Bus.updateOne({ _id: bus._id }, { $set: { status: BUS_STATUS.AVAILABLE } });

  const ctx = { schoolId: String(school._id) };
  const { trip, manifestSize } = await createTrip(ctx, {
    busId: bus._id,
    routeId: route._id,
    tripType: TRIP_TYPE.MORNING,
    driverId: driver?._id ?? null,
    caretakerId: caretaker?._id ?? null,
  });

  log(`\nCreated ${trip.publicId}`);
  log(`  bus       ${bus.fleetNumber}`);
  log(`  route     ${route.name}`);
  log(`  driver    ${driver ? `${driver.firstName} ${driver.lastName}` : '(none assigned)'}`);
  log(`  caretaker ${caretaker ? `${caretaker.firstName} ${caretaker.lastName}` : '(none assigned)'}`);
  log(`  manifest  ${manifestSize} student(s)`);

  if (manifestSize === 0) {
    log('\nThe manifest is empty: assign students to this bus before driving the crew flow.');
  }
}

run()
  .then(async () => {
    await disconnectDatabase();
    await disconnectRedis();
    process.exit(0);
  })
  .catch(async (err) => {
    log(`\nFailed: ${err.message}`);
    await disconnectDatabase().catch(() => {});
    await disconnectRedis().catch(() => {});
    process.exit(1);
  });
