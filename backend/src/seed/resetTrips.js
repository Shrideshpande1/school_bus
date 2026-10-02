/**
 * Create today's trips for the demo school.
 *
 *   npm run seed:trip            one morning trip per bus, scheduled
 *   npm run seed:trip -- --start pass the checklist and start them
 *   npm run seed:trip -- --bus BUS-001
 *
 * The trip model enforces one trip per bus, per type, per day — which is
 * correct, and which means this clears today's trips before creating new ones
 * so the demo and the browser drivers can be run repeatedly.
 *
 * Development only. It refuses to run against production and only ever touches
 * the demo school: a script that can delete a real school's operational records
 * is a script that eventually will.
 */
import mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { disconnectRedis, redis } from '../config/redis.js';
import { env } from '../config/env.js';
import '../models/index.js';

import { School } from '../models/School.js';
import { Bus } from '../models/Bus.js';
import { Trip } from '../models/Trip.js';
import { TripStudent } from '../models/TripStudent.js';
import { Driver } from '../models/Driver.js';
import { Caretaker } from '../models/Caretaker.js';

import { createTrip, submitChecklist, startTrip, toServiceDate } from '../services/tripService.js';
import { TRIP_TYPE, BUS_STATUS, CHECKLIST_ITEMS } from '../constants/domain.js';

const DEMO_SLUG = 'xyz-public-school';
const log = (...args) => console.error(...args);

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? (process.argv[i + 1] ?? true) : null;
};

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

  const ctx = { schoolId: String(school._id) };
  const day = toServiceDate();
  const dayEnd = new Date(day.getTime() + 86_400_000);

  /* Clear today ----------------------------------------------------------- */

  const todays = await Trip.find({
    schoolId: school._id,
    serviceDate: { $gte: day, $lt: dayEnd },
  })
    .select('_id publicId')
    .lean();

  if (todays.length) {
    const tripIds = todays.map((t) => t._id);

    /*
     * Attendance events are immutable through the application — the schema
     * refuses updateOne and deleteOne. That protection stays on; clearing demo
     * data goes around it at the driver level, which is exactly the sort of
     * thing that should require going around something.
     */
    const events = await mongoose.connection
      .collection('attendanceEvents')
      .deleteMany({ tripId: { $in: tripIds } });

    await TripStudent.deleteMany({ tripId: { $in: tripIds } });
    await Trip.deleteMany({ _id: { $in: tripIds } });
    await mongoose.connection.collection('routeDeviationEvents').deleteMany({ tripId: { $in: tripIds } });

    // Live positions and geofence state would otherwise outlive their trip.
    const liveKeys = await redis.keys('bus:*');
    if (liveKeys.length) {
      const prefix = redis.options.keyPrefix ?? '';
      await redis.del(...liveKeys.map((k) => (prefix && k.startsWith(prefix) ? k.slice(prefix.length) : k)));
    }

    log(`Cleared ${todays.length} trip(s), their manifests and ${events.deletedCount} attendance event(s).`);
  }

  /* Create ---------------------------------------------------------------- */

  const busFilter = { schoolId: school._id, status: { $ne: BUS_STATUS.RETIRED } };
  const only = arg('bus');
  if (typeof only === 'string') busFilter.fleetNumber = only;

  const buses = await Bus.find(busFilter).sort({ fleetNumber: 1 }).lean();

  if (buses.length === 0) {
    log('No buses to create trips for. Run: npm run seed');
    process.exit(1);
  }

  // A previous run may have left buses mid-trip.
  await Bus.updateMany({ schoolId: school._id }, { $set: { status: BUS_STATUS.AVAILABLE } });

  const shouldStart = Boolean(arg('start'));
  const created = [];

  for (const bus of buses) {
    if (!bus.defaultRouteId) {
      log(`  ${bus.fleetNumber}: no route assigned — skipped`);
      continue;
    }

    try {
      const { trip, manifestSize } = await createTrip(ctx, {
        busId: bus._id,
        routeId: bus.defaultRouteId,
        tripType: TRIP_TYPE.MORNING,
        driverId: bus.defaultDriverId ?? null,
        caretakerId: bus.defaultCaretakerId ?? null,
      });

      if (shouldStart) {
        // The checklist is a driver task; the seeder stands in for one.
        await submitChecklist(ctx, trip._id, CHECKLIST_ITEMS.map((item) => ({ item, ok: true })), {});
        await startTrip(ctx, trip._id, {});
      }

      created.push({ bus, trip, manifestSize });
    } catch (err) {
      log(`  ${bus.fleetNumber}: ${err.message}`);
    }
  }

  /* Report ----------------------------------------------------------------- */

  const [drivers, caretakers] = await Promise.all([
    Driver.find({ schoolId: school._id }).select('_id firstName lastName').lean(),
    Caretaker.find({ schoolId: school._id }).select('_id firstName lastName').lean(),
  ]);

  const nameOf = (list, id) => {
    const found = list.find((p) => String(p._id) === String(id));
    return found ? `${found.firstName} ${found.lastName}` : '—';
  };

  log(`\nCreated ${created.length} trip(s)${shouldStart ? ', started' : ''}:\n`);

  const width = Math.max(...created.map((c) => c.bus.fleetNumber.length), 8);
  for (const { bus, trip, manifestSize } of created) {
    log(
      `  ${bus.fleetNumber.padEnd(width)}  ${trip.publicId}  ` +
        `${String(manifestSize).padStart(3)} students  ` +
        `${nameOf(drivers, bus.defaultDriverId)} / ${nameOf(caretakers, bus.defaultCaretakerId)}`,
    );
  }

  const empty = created.filter((c) => c.manifestSize === 0);
  if (empty.length) {
    log(`\n${empty.length} trip(s) have an empty manifest — assign students to those buses first.`);
  }

  if (!shouldStart) {
    log('\nStart them from the crew app, or re-run with --start.');
  } else {
    log('\nNow run:  npm run simulate -- --speed 4');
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
