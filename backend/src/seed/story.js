/**
 * The demo school's life, not just its contents.
 *
 * `seed/index.js` builds the organisation — a school, contractors, buses,
 * routes, classes, children, families, a subscription. That is everything the
 * product *has* and nothing the product *does*: every screen that reports on
 * what happened opens empty, so the parts of the system that only exist in
 * motion — a manifest being ticked off, a bus leaving its corridor, a
 * complaint being answered, money arriving — cannot be looked at without
 * performing them by hand first.
 *
 * This stage performs them. It writes two finished school days, a morning in
 * progress, the calendar and announcements around them, the safety records
 * that came out of them, and a renewal carried the whole way from the school
 * asking to the platform confirming the money. It also fills in the fields the
 * organisation seeder leaves empty — licences, insurance, medical notes, the
 * school's own settings — because "every field has something in it" is most of
 * what somebody means by wanting to see the flow.
 *
 * Everything goes through the real services, with a real principal behind it,
 * so each record carries the audit trail, the notifications and the state
 * machine a genuine user would have produced. A few things cannot be: a
 * timestamp a service stamps with `now` on a day that has already happened, a
 * deviation (only a moving bus detects one), the GPS trail of a finished trip,
 * and the effective date of an assignment made at the start of term. Each is
 * written directly and the reason is given where it happens — and each writes
 * a date or a trail, never a state the application would refuse.
 *
 * Additive and re-runnable, like the rest of the seeder: each section asks
 * whether its own work is already there and returns if it is.
 *
 *   npm run seed            organisation, then this
 *   npm run seed:story      this alone, against an existing demo school
 */
import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { disconnectRedis } from '../config/redis.js';
import { env } from '../config/env.js';
import '../models/index.js';

import { School } from '../models/School.js';
import { User } from '../models/User.js';
import { Bus } from '../models/Bus.js';
import { Driver } from '../models/Driver.js';
import { Caretaker } from '../models/Caretaker.js';
import { Contractor } from '../models/Contractor.js';
import { Student } from '../models/Student.js';
import { Notification } from '../models/Notification.js';
import { TransportAssignment } from '../models/TransportAssignment.js';
import { SchoolClass } from '../models/SchoolClass.js';
import { RouteStop } from '../models/RouteStop.js';
import { Trip } from '../models/Trip.js';
import { TripStudent } from '../models/TripStudent.js';
import { Holiday } from '../models/Holiday.js';
import { SchoolEvent } from '../models/SchoolEvent.js';
import { Timetable } from '../models/Timetable.js';
import { Announcement } from '../models/Announcement.js';
import { Complaint } from '../models/Complaint.js';
import { VehicleIncident } from '../models/VehicleIncident.js';
import { EmergencyEvent } from '../models/EmergencyEvent.js';
import { RouteDeviationEvent } from '../models/RouteDeviationEvent.js';
import { LocationHistory } from '../models/LocationHistory.js';
import { Package } from '../models/Package.js';
import { SubscriptionRequest } from '../models/SubscriptionRequest.js';

import { effectivePermissions } from '../middleware/authenticate.js';
import * as trips from '../services/tripService.js';
import * as attendance from '../services/attendanceService.js';
import * as calendarService from '../services/calendarService.js';
import * as announcementService from '../services/announcementService.js';
import * as complaintService from '../services/complaintService.js';
import * as crewMessages from '../services/crewMessageService.js';
import * as incidents from '../services/incidentService.js';
import * as emergencies from '../services/emergencyService.js';
import * as deviations from '../services/deviationService.js';
import * as sale from '../services/saleService.js';
import { deliver } from '../services/notificationService.js';
import { toPoint } from '../utils/geo.js';

import {
  TRIP_TYPE,
  TRIP_STATUS,
  CHECKLIST_ITEMS,
  WEEKDAY,
  HOLIDAY_KIND,
  EVENT_KIND,
  ANNOUNCEMENT_KIND,
  ANNOUNCEMENT_AUDIENCE,
  NOTIFICATION_PRIORITY,
  NOTIFICATION_EVENT,
  COMPLAINT_KIND,
  COMPLAINT_CATEGORY,
  COMPLAINT_RECIPIENT,
  CREW_MESSAGE_KIND,
  CREW_MESSAGE_AUDIENCE,
  INCIDENT_TYPE,
  INCIDENT_STATUS,
  EMERGENCY_TYPE,
  DEVIATION_REASON,
  DEVIATION_STATUS,
  MANIFEST_STATUS,
  ASSIGNMENT_KIND,
  BUS_STATUS,
  CREW_MODE,
  SUBSCRIPTION_TERM,
  PAYMENT_METHOD,
} from '../constants/domain.js';

const DEMO_SLUG = 'xyz-public-school';
const DAY = 86_400_000;
const log = (...args) => console.error(...args);

/** Deterministic, so two runs produce the same history. */
let seedValue = 90210;
const random = () => {
  seedValue = (seedValue * 1103515245 + 12345) & 0x7fffffff;
  return seedValue / 0x7fffffff;
};
const pick = (list) => list[Math.floor(random() * list.length)];

const midnight = (date) => {
  const d = new Date(date);
  d.setUTCHours(0, 0, 0, 0);
  return d;
};

/** A date `days` before today, at midnight UTC — the service-date convention. */
const daysAgo = (days) => midnight(new Date(Date.now() - days * DAY));

/** The same, forwards. Written out rather than `daysAgo(-n)`, which reads as a bug. */
const inDays = (days) => daysAgo(-days);

/** That day, at a time of the school's morning or afternoon. */
const at = (day, hour, minute = 0) =>
  new Date(midnight(day).getTime() + (hour - 5.5) * 3_600_000 + minute * 60_000);

/* -------------------------------------------------------------------------- */
/* Who is doing it                                                            */
/* -------------------------------------------------------------------------- */

/**
 * The principal a service sees, built from a real account.
 *
 * The same shape `middleware/authenticate.js` attaches to a request, including
 * the permission *Set* — several services ask `permissions.has(...)` directly,
 * and a plain array would silently answer no.
 */
const principalFor = (user) =>
  user && {
    id: String(user._id),
    publicId: user.publicId,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    schoolId: user.schoolId ? String(user.schoolId) : null,
    contractorId: user.contractorId ? String(user.contractorId) : null,
    staffId: user.staffId ? String(user.staffId) : null,
    childStudentIds: (user.childStudentIds ?? []).map(String),
    permissions: effectivePermissions(user),
    status: user.status,
  };

/** Context and request, as a controller would have assembled them. */
const asUser = (schoolId, actor) => ({
  ctx: { schoolId: String(schoolId), actor, scope: null },
  req: { user: actor },
});

/** Everybody this stage acts as. */
async function cast(school) {
  const byEmail = async (email) => principalFor(await User.findOne({ email }));

  return {
    admin: await byEmail('admin@xyzschool.test'),
    transport: await byEmail('transport@xyzschool.test'),
    platform: await byEmail('ops@platform.test'),
    teacher: await byEmail('sharma@xyzschool.test'),
    parent: await byEmail('deshpande@example.test'),
    schoolId: String(school._id),
  };
}

/* -------------------------------------------------------------------------- */
/* 1. The fields the organisation seeder leaves empty                         */
/* -------------------------------------------------------------------------- */

/**
 * Licences, insurance, medical notes, the school's own settings.
 *
 * Written directly rather than through a service, because each of these is a
 * plain attribute of a record that already exists and already passed its
 * validation — there is no state machine here to exercise, and no audit entry
 * a seeder should be inventing.
 */
async function fillInTheGaps(school, people) {
  const soon = (days) => new Date(Date.now() + days * DAY);
  const past = (days) => new Date(Date.now() - days * DAY);

  await School.updateOne(
    { _id: school._id },
    {
      $set: {
        'address.line1': 'Barshi Road, Near Water Tank',
        'address.line2': 'Ausa Road Junction',
        phone: '+91 2382 243100',
        email: 'office@xyzschool.test',
        'primaryContact.phone': '+91 98220 11001',
        'emergencyContact.email': 'control@xyzschool.test',
        locale: 'en-IN',
        'settings.requireVehicleChecklist': true,
        'settings.notifyOnStopApproach': true,
        'settings.stopApproachMinutes': 7,
        'settings.notifyParentsOnDeviation': true,
        'settings.reconciliationOverrideRequiresAdmin': true,
        'settings.locationRetentionDays': 45,
        'settings.complaintResponseHours': 24,
      },
    },
  );

  await Contractor.updateMany(
    { schoolId: school._id, contractStartsOn: { $exists: false } },
    {
      $set: {
        contractStartsOn: past(400),
        contractEndsOn: soon(330),
        address: { line1: 'Transport Nagar', city: 'Latur', state: 'Maharashtra', postalCode: '413512' },
      },
    },
  );

  /* The fleet: papers, and the dates they run out on. */
  const buses = await Bus.find({ schoolId: school._id }).sort({ fleetNumber: 1 });

  for (const [i, bus] of buses.entries()) {
    if (bus.documents?.length) continue;

    bus.colour = pick(['Yellow', 'Yellow with blue band', 'White with yellow band']);
    bus.engineNumber = `ENG${String(100000 + i * 37).padStart(8, '0')}`;
    bus.features = {
      hasGpsDevice: true,
      hasCamera: i % 2 === 0,
      hasFirstAidKit: true,
      hasFireExtinguisher: true,
      isWheelchairAccessible: i === 6,
    };
    bus.notes = i === 0 ? 'Rear door hinge serviced last month; watch for play.' : undefined;
    bus.documents = [
      { kind: 'INSURANCE', number: `POL-${2026}-${1000 + i}`, issuedOn: past(200), expiresOn: soon(165 - i * 10) },
      { kind: 'FITNESS', number: `FIT-${2026}-${2000 + i}`, issuedOn: past(300), expiresOn: soon(60 - i * 7) },
      { kind: 'PERMIT', number: `PRM-${2026}-${3000 + i}`, issuedOn: past(365), expiresOn: soon(240) },
      { kind: 'POLLUTION', number: `PUC-${2026}-${4000 + i}`, issuedOn: past(100), expiresOn: soon(80) },
    ];

    await bus.save();
  }

  /* The crew: licences, verifications, first aid. */
  const drivers = await Driver.find({ schoolId: school._id }).sort({ employeeCode: 1 });

  for (const [i, driver] of drivers.entries()) {
    if (driver.licenceNumber) continue;

    driver.licenceNumber = `MH24 2019${String(100000 + i * 911).slice(0, 7)}`;
    driver.licenceClasses = ['LMV', 'HMV', 'HPMV'];
    driver.policeVerifiedOn = past(300 + i * 5);
    driver.policeVerificationExpiresOn = soon(65 + i * 5);
    driver.medicalCheckedOn = past(120);
    driver.medicalExpiresOn = soon(245);
    driver.joinedOn = past(800 + i * 30);
    driver.alternatePhone = `+91 90000 1100${i}`;
    driver.emergencyContact = {
      name: `${pick(['Shalini', 'Nanda', 'Vrushali'])} ${driver.lastName}`,
      relationship: 'Spouse',
      phone: `+91 90000 990${String(10 + i)}`,
    };
    driver.documents = [
      { kind: 'LICENCE', number: driver.licenceNumber, issuedOn: past(1200), expiresOn: driver.licenceExpiresOn },
      { kind: 'POLICE_VERIFICATION', issuedOn: driver.policeVerifiedOn, expiresOn: driver.policeVerificationExpiresOn },
    ];

    await driver.save();
  }

  const caretakers = await Caretaker.find({ schoolId: school._id }).sort({ employeeCode: 1 });

  for (const [i, caretaker] of caretakers.entries()) {
    if (caretaker.firstAidCertifiedOn) continue;

    caretaker.policeVerifiedOn = past(280 + i * 4);
    caretaker.policeVerificationExpiresOn = soon(85 + i * 4);
    caretaker.trainingCompletedOn = past(150);
    caretaker.firstAidCertifiedOn = past(150);
    caretaker.firstAidExpiresOn = soon(215);
    caretaker.joinedOn = past(600 + i * 25);
    caretaker.emergencyContact = {
      name: `${pick(['Ramesh', 'Dilip', 'Sanjay'])} ${caretaker.lastName}`,
      relationship: 'Spouse',
      phone: `+91 90000 991${String(10 + i)}`,
    };
    caretaker.documents = [
      {
        kind: 'FIRST_AID',
        issuedOn: caretaker.firstAidCertifiedOn,
        expiresOn: caretaker.firstAidExpiresOn,
      },
      {
        kind: 'POLICE_VERIFICATION',
        issuedOn: caretaker.policeVerifiedOn,
        expiresOn: caretaker.policeVerificationExpiresOn,
      },
    ];

    await caretaker.save();
  }

  /*
   * Back-date the transport assignments to the start of term.
   *
   * Not cosmetic. A manifest is built from the assignments *in force on the
   * service date*, and the organisation seeder writes every assignment with
   * today's date on it — so a trip run last Tuesday correctly finds nobody
   * assigned to that bus last Tuesday and freezes an empty manifest. Twelve
   * finished trips with no children on them is exactly the hollow history
   * this file exists to replace.
   *
   * Only the permanent ones, and only the ones still stamped with today: a
   * temporary assignment from a breakdown belongs to the day it was made.
   */
  const backdated = await TransportAssignment.updateMany(
    {
      schoolId: school._id,
      kind: ASSIGNMENT_KIND.PERMANENT,
      effectiveFrom: { $gte: daysAgo(0) },
    },
    { $set: { effectiveFrom: daysAgo(120) } },
  );

  /* The children: the half of the record that only matters in an emergency. */
  const students = await Student.find({ schoolId: school._id }).select('+dateOfBirth +medicalNotes');
  const RELATION = ['Father', 'Mother', 'Grandfather', 'Grandmother', 'Uncle'];
  const NOTES = [
    'Mild asthma — inhaler in the school bag.',
    'Allergic to peanuts.',
    'Wears spectacles; needs a front seat.',
    'Travels with an older sibling.',
  ];

  let enriched = 0;

  for (const student of students) {
    if (student.dateOfBirth) continue;

    const ageYears = 4 + Math.floor(random() * 12);
    student.dateOfBirth = new Date(Date.now() - ageYears * 365 * DAY - Math.floor(random() * 300) * DAY);
    student.gender = random() < 0.5 ? 'MALE' : 'FEMALE';
    student.emergencyContact = {
      name: `${pick(['Sunil', 'Manisha', 'Rajesh', 'Swati', 'Amol', 'Vidya'])} ${student.lastName}`,
      relationship: pick(RELATION),
      phone: `+91 9${String(800000000 + Math.floor(random() * 99999999)).slice(0, 9)}`,
    };

    // A minority, as in a real roll. Notes on every child would read as noise.
    if (random() < 0.15) student.medicalNotes = pick(NOTES);
    if (random() < 0.2) {
      student.transportInstructions = pick([
        'Must be handed to an adult at the stop.',
        'Gets down one stop early on Fridays.',
        'Sits at the front; travel sickness.',
      ]);
    }
    if (random() < 0.3) {
      student.authorizedPickups = [
        {
          name: `${pick(['Shalini', 'Prakash', 'Nanda'])} ${student.lastName}`,
          relationship: pick(['Grandmother', 'Grandfather', 'Aunt']),
          phone: `+91 9${String(700000000 + Math.floor(random() * 99999999)).slice(0, 9)}`,
        },
      ];
    }

    await student.save();
    enriched += 1;
  }

  void people;
  log(
    `  records completed: ${buses.length} buses, ${drivers.length} drivers, ${enriched} students` +
      `, ${backdated.modifiedCount} assignments back-dated to the start of term`,
  );
}

/* -------------------------------------------------------------------------- */
/* 2. The calendar                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Holidays, events and two published timetables.
 *
 * The holidays are placed deliberately away from the days this file then runs
 * trips on: `createTrip` refuses to run a bus on a declared transport holiday,
 * which is the correct behaviour and would otherwise make this stage fight
 * itself.
 */
async function calendar(school, people) {
  const { ctx, req } = asUser(school._id, people.admin);

  /*
   * Each of the three asks separately whether its own work is there.
   *
   * One guard over the whole function was a trap: a run that declared the
   * holidays and then failed on the events left the school with holidays, and
   * every later run saw them and returned before reaching the events.
   */
  const needHolidays = !(await Holiday.exists({ schoolId: school._id }));
  const needEvents = !(await SchoolEvent.exists({ schoolId: school._id }));
  const needTimetables = !(await Timetable.exists({ schoolId: school._id }));

  const declared = [
    {
      name: 'Diwali break',
      kind: HOLIDAY_KIND.VACATION,
      date: daysAgo(30),
      endDate: daysAgo(24),
      affectsTransport: true,
      note: 'School and transport closed.',
      academicYear: '2026-27',
    },
    {
      name: 'Founder’s Day',
      kind: HOLIDAY_KIND.SCHOOL,
      date: inDays(18),
      affectsTransport: true,
      note: 'Closed. Buses do not run.',
      academicYear: '2026-27',
    },
    {
      name: 'Half-yearly examinations',
      kind: HOLIDAY_KIND.EXAM,
      date: inDays(21),
      endDate: inDays(25),
      // The case the flag exists for: no classes, but the buses still run.
      affectsTransport: false,
      note: 'Examination days. Transport runs to the usual timetable.',
      academicYear: '2026-27',
    },
  ];

  if (needHolidays) {
    for (const holiday of declared) await calendarService.declareHoliday(ctx, holiday, { req });
  }

  const events = [
    {
      title: 'Annual Sports Day',
      kind: EVENT_KIND.SPORTS,
      description: 'Track events on the main ground. Parents welcome from 08:00.',
      startsOn: inDays(9),
      startTime: '08:00',
      endTime: '14:00',
      venue: 'Main ground',
      affectsTransport: true,
      transportNote: 'Afternoon buses leave at 14:30 instead of 14:00.',
    },
    {
      title: 'Parent–teacher meeting (classes 1–5)',
      kind: EVENT_KIND.PARENT_MEETING,
      startsOn: inDays(4),
      startTime: '09:30',
      endTime: '12:30',
      venue: 'Classrooms',
    },
    {
      title: 'Science exhibition',
      kind: EVENT_KIND.FUNCTION,
      startsOn: daysAgo(6),
      startTime: '10:00',
      endTime: '15:00',
      venue: 'Assembly hall',
    },
  ];

  if (needEvents) {
    for (const event of events) await calendarService.createEvent(ctx, event, { req });
  }

  /* Two timetables, published by the class teacher who owns them. */
  const teacherCtx = asUser(school._id, people.teacher);
  const classes = needTimetables
    ? await SchoolClass.find({ schoolId: school._id, name: { $in: ['1', '2'] } }).lean()
    : [];

  const SUBJECTS = ['English', 'Mathematics', 'EVS', 'Marathi', 'Hindi', 'Drawing', 'Games'];
  const START = ['08:00', '08:45', '09:30', '10:15', '11:00', '11:45', '12:30'];
  const END = ['08:45', '09:30', '10:15', '11:00', '11:45', '12:30', '13:15'];

  for (const klass of classes) {
    const periods = [];

    for (const day of [WEEKDAY.MON, WEEKDAY.TUE, WEEKDAY.WED, WEEKDAY.THU, WEEKDAY.FRI]) {
      for (let order = 1; order <= 7; order += 1) {
        const isBreak = order === 4;
        periods.push({
          day,
          order,
          startTime: START[order - 1],
          endTime: END[order - 1],
          subject: isBreak ? 'Break' : SUBJECTS[(order + klass.level) % SUBJECTS.length],
          teacherName: isBreak ? undefined : 'Mrs Meera Sharma',
          room: isBreak ? undefined : `Room ${klass.name}-A`,
          isBreak,
        });
      }
    }

    await calendarService.publishTimetable(
      teacherCtx.ctx,
      { classId: klass._id, periods, academicYear: '2026-27', changeNote: 'Timetable for the second term.' },
      { req: teacherCtx.req },
    );
  }

  log(
    `  calendar: ${needHolidays ? declared.length : 0} holidays, ${
      needEvents ? events.length : 0
    } events, ${classes.length} timetables (anything at 0 was already there)`,
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Announcements                                                           */
/* -------------------------------------------------------------------------- */

async function announcements(school, people) {
  if (await Announcement.exists({ schoolId: school._id })) {
    log('  announcements: already present');
    return;
  }

  const { ctx, req } = asUser(school._id, people.admin);

  const drafts = [
    {
      title: 'Sports Day — afternoon buses leave at 14:30',
      body:
        'Because of Annual Sports Day the afternoon run starts half an hour later than usual. ' +
        'Please tell your child to wait at the usual pick-up point; the caretaker will mark them aboard as always.',
      kind: ANNOUNCEMENT_KIND.TRANSPORT,
      priority: NOTIFICATION_PRIORITY.HIGH,
      audience: { groups: [ANNOUNCEMENT_AUDIENCE.PARENTS] },
      requiresAcknowledgement: true,
      acknowledgeBy: new Date(Date.now() + 7 * DAY),
      publish: true,
    },
    {
      title: 'Half-yearly examinations: timetable published',
      body: 'The examination timetable is on the school noticeboard and in the calendar. Transport runs as usual on all five days.',
      kind: ANNOUNCEMENT_KIND.GENERAL,
      priority: NOTIFICATION_PRIORITY.NORMAL,
      audience: { groups: [ANNOUNCEMENT_AUDIENCE.EVERYONE] },
      publish: true,
    },
    {
      title: 'Crew briefing: monsoon driving',
      body: 'All drivers and caretakers to attend the 30-minute briefing on Saturday at the depot.',
      kind: ANNOUNCEMENT_KIND.GENERAL,
      priority: NOTIFICATION_PRIORITY.NORMAL,
      audience: { groups: [ANNOUNCEMENT_AUDIENCE.CREW] },
      publish: true,
    },
    {
      // Left in draft on purpose: the drafting half of the screen needs a row.
      title: 'Fee schedule for the next term',
      body: 'Draft — awaiting the trustees’ approval before this goes out.',
      kind: ANNOUNCEMENT_KIND.GENERAL,
      priority: NOTIFICATION_PRIORITY.LOW,
      audience: { groups: [ANNOUNCEMENT_AUDIENCE.PARENTS] },
      publish: false,
    },
  ];

  let published = 0;

  for (const { publish, ...data } of drafts) {
    const announcement = await announcementService.createAnnouncement(ctx, data, { req });
    if (!publish) continue;

    await announcementService.publishAnnouncement(ctx, announcement.publicId, { req });
    published += 1;
  }

  /* One parent has read and acknowledged the one that asked them to. */
  const parentCtx = asUser(school._id, people.parent);
  const first = await Announcement.findOne({ schoolId: school._id, requiresAcknowledgement: true }).lean();

  if (first) {
    await announcementService
      .acknowledge(parentCtx.ctx, first.publicId, people.parent.id, { req: parentCtx.req })
      .catch(() => {
        // The featured parent may not be in that audience on a re-run.
      });
  }

  log(`  announcements: ${published} published, ${drafts.length - published} draft`);
}

/* -------------------------------------------------------------------------- */
/* 4. Two finished school days                                                */
/* -------------------------------------------------------------------------- */

/** The crew's own principal, so a trip is run by the people assigned to it. */
async function crewFor(bus) {
  const [driver, caretaker] = await Promise.all([
    bus.defaultDriverId ? Driver.findById(bus.defaultDriverId).lean() : null,
    bus.defaultCaretakerId ? Caretaker.findById(bus.defaultCaretakerId).lean() : null,
  ]);

  const [driverUser, caretakerUser] = await Promise.all([
    driver?.userId ? User.findById(driver.userId) : null,
    caretaker?.userId ? User.findById(caretaker.userId) : null,
  ]);

  return {
    driver,
    caretaker,
    driverPrincipal: principalFor(driverUser),
    caretakerPrincipal: principalFor(caretakerUser),
  };
}

const PASSED_CHECKLIST = CHECKLIST_ITEMS.map((item) => ({ item, ok: true }));

/**
 * Buses a trip can actually be put on.
 *
 * `createTrip` refuses a bus that is broken down or retired, which is correct
 * and which a seeder must respect rather than work around — a demo school that
 * ran a trip on a vehicle in the workshop would be demonstrating a bug.
 */
const SERVICEABLE = (school) => ({
  schoolId: school._id,
  status: { $nin: [BUS_STATUS.RETIRED, BUS_STATUS.BREAKDOWN] },
});

/**
 * Run one trip from the depot to the last stop.
 *
 * The service sets `startedAt` and `endedAt` to the moment it is called, which
 * for a day in the past would stamp a trip that ran last Tuesday with this
 * afternoon's clock. Those two fields are corrected afterwards — the only
 * place this file writes around a service, and it writes a timestamp rather
 * than a state.
 */
async function runTrip({ school, people, bus, day, tripType, stops, absentees = 1, unaccounted = false }) {
  const { driver, caretaker, caretakerPrincipal, driverPrincipal } = await crewFor(bus);

  /*
   * Whoever owns the manifest on this vehicle runs the trip.
   *
   * On the minivan that is the driver, because there is nobody else aboard —
   * and the services enforce exactly that, so a seeder that always acted as
   * the caretaker would simply skip the van and the one-person flow would go
   * undemonstrated in the demo that exists to demonstrate it.
   */
  const manifestPrincipal =
    bus.crewMode === CREW_MODE.DRIVER_ONLY ? driverPrincipal : caretakerPrincipal;

  if (!manifestPrincipal) return null;

  const office = asUser(school._id, people.transport);
  const crew = asUser(school._id, manifestPrincipal);

  const morning = tripType === TRIP_TYPE.MORNING;
  const departAt = at(day, morning ? 6 : 14, morning ? 50 : 30);
  const arriveAt = at(day, morning ? 7 : 15, morning ? 40 : 25);

  const { trip } = await trips.createTrip(
    office.ctx,
    {
      busId: bus._id,
      routeId: bus.defaultRouteId,
      tripType,
      serviceDate: day,
      driverId: driver?._id ?? null,
      caretakerId: caretaker?._id ?? null,
    },
    { req: office.req, allowOnHoliday: true },
  );

  await trips.submitChecklist(crew.ctx, trip._id, PASSED_CHECKLIST, { req: crew.req });
  await trips.startTrip(crew.ctx, trip._id, {
    location: { lat: stops[0].location.coordinates[1], lng: stops[0].location.coordinates[0] },
    req: crew.req,
  });

  /* The manifest, ticked off stop by stop. */
  const manifest = await TripStudent.find({ tripId: trip._id }).lean();
  const absent = manifest.slice(0, absentees);
  const travelling = manifest.slice(absentees);

  for (const row of absent) {
    await attendance.markAbsent(
      crew.ctx,
      {
        tripId: trip._id,
        studentId: row.studentId,
        clientEventId: `seed-${trip.publicId}-absent-${row.studentId}`,
        occurredAt: departAt,
        reason: pick(['Unwell', 'Away with family', 'Going home with a parent']),
      },
      { req: crew.req },
    );
  }

  const boardAt = (index) =>
    new Date(departAt.getTime() + Math.floor((index / Math.max(1, travelling.length)) * 40) * 60_000);

  for (const [index, row] of travelling.entries()) {
    await attendance.markBoarded(
      crew.ctx,
      {
        tripId: trip._id,
        studentId: row.studentId,
        clientEventId: `seed-${trip.publicId}-on-${row.studentId}`,
        occurredAt: boardAt(index),
        location: stopPoint(stops, index),
      },
      { req: crew.req },
    );
  }

  // One child left aboard, where the caller asked for it: the reconciliation
  // screen has nothing to say unless somebody has been missed.
  const dropping = unaccounted ? travelling.slice(0, -1) : travelling;

  for (const [index, row] of dropping.entries()) {
    await attendance.markOffboarded(
      crew.ctx,
      {
        tripId: trip._id,
        studentId: row.studentId,
        clientEventId: `seed-${trip.publicId}-off-${row.studentId}`,
        occurredAt: new Date(boardAt(index).getTime() + 35 * 60_000),
        location: stopPoint(stops, index),
      },
      { req: crew.req },
    );
  }

  await path({ school, bus, trip, stops, from: departAt, to: arriveAt });

  const left = await TripStudent.countDocuments({ tripId: trip._id, status: MANIFEST_STATUS.ONBOARD });

  await trips.completeTrip(office.ctx, trip._id, {
    location: { lat: stops.at(-1).location.coordinates[1], lng: stops.at(-1).location.coordinates[0] },
    override: left > 0,
    overrideReason: left > 0 ? 'Child was collected at the gate by a parent; confirmed by telephone.' : undefined,
    req: office.req,
  });

  // See the note on this function.
  await Trip.updateOne(
    { _id: trip._id },
    { $set: { startedAt: departAt, endedAt: arriveAt, checklistCompletedAt: new Date(departAt.getTime() - 15 * 60_000) } },
  );

  return Trip.findById(trip._id).lean();
}

/** A point on the route, spread across the stops rather than piled on one. */
const stopPoint = (stops, index) => {
  const stop = stops[Math.min(index % Math.max(1, stops.length - 1), stops.length - 2)] ?? stops[0];
  return { lat: stop.location.coordinates[1], lng: stop.location.coordinates[0] };
};

/**
 * The GPS trail of a finished trip.
 *
 * Written straight to `locationHistory` at one sample a minute, which is the
 * interval `locationService.maybeRecordHistory` would have thinned the live
 * stream down to. Going through the live path instead would mean pushing a
 * thousand fixes into Redis for a bus that stopped moving last week.
 */
async function path({ school, bus, trip, stops, from, to }) {
  const line = stops.map((s) => s.location.coordinates);
  const samples = [];
  const minutes = Math.max(1, Math.round((to - from) / 60_000));

  for (let m = 0; m <= minutes; m += 1) {
    const progress = m / minutes;
    const span = (line.length - 1) * progress;
    const i = Math.min(line.length - 2, Math.floor(span));
    const t = span - i;

    const lng = line[i][0] + (line[i + 1][0] - line[i][0]) * t;
    const lat = line[i][1] + (line[i + 1][1] - line[i][1]) * t;

    samples.push({
      schoolId: school._id,
      busId: bus._id,
      tripId: trip._id,
      deviceId: `demo-device-${bus.fleetNumber.toLowerCase()}`,
      location: toPoint(lat, lng),
      speed: 18 + Math.round(random() * 22),
      heading: Math.round(random() * 359),
      accuracy: 6 + Math.round(random() * 10),
      recordedAt: new Date(from.getTime() + m * 60_000),
    });
  }

  await LocationHistory.insertMany(samples);
  return samples;
}

/**
 * Two complete days, and everything that went wrong on them.
 *
 * Three buses rather than the whole fleet: eight buses × two runs × a hundred
 * and twenty children is a seed that takes minutes to run and teaches nothing
 * the third bus did not already show.
 */
async function pastDays(school, people) {
  const already = await Trip.countDocuments({ schoolId: school._id, serviceDate: { $lt: daysAgo(0) } });

  if (already > 0) {
    log(`  history: ${already} past trips already present`);
    return;
  }

  const buses = await Bus.find(SERVICEABLE(school)).sort({ fleetNumber: 1 }).limit(3).lean();
  const stopsFor = new Map();

  for (const bus of buses) {
    stopsFor.set(
      String(bus._id),
      await RouteStop.find({ routeId: bus.defaultRouteId }).sort({ sequence: 1 }).lean(),
    );
  }

  const ran = [];

  for (const offset of [2, 1]) {
    const day = daysAgo(offset);

    for (const bus of buses) {
      const stops = stopsFor.get(String(bus._id));
      if (!stops?.length) continue;

      for (const tripType of [TRIP_TYPE.MORNING, TRIP_TYPE.AFTERNOON]) {
        const trip = await runTrip({
          school,
          people,
          bus,
          day,
          tripType,
          stops,
          absentees: 1 + Math.floor(random() * 2),
          // One reconciliation override across the whole history, on the last
          // afternoon — enough for the screen, rare enough to stay a warning.
          unaccounted: offset === 1 && tripType === TRIP_TYPE.AFTERNOON && bus === buses[0],
        });

        if (trip) ran.push({ trip, bus, stops, day });
      }
    }
  }

  log(`  history: ${ran.length} completed trips over two days`);
  return ran;
}

/* -------------------------------------------------------------------------- */
/* 5. What went wrong                                                         */
/* -------------------------------------------------------------------------- */

/**
 * A deviation, an incident and an emergency, each carried to the end.
 *
 * Three guards rather than one. The records are unrelated to each other, and a
 * run that fell over between two of them has to be able to finish the rest
 * next time rather than skip them for ever because the first one exists.
 */
async function wentWrong(school, people) {
  const past = await Trip.find({ schoolId: school._id, serviceDate: { $lt: daysAgo(0) } })
    .sort({ serviceDate: -1 })
    .limit(4)
    .lean();

  if (past.length === 0) {
    log('  safety records: no finished trips to attach them to');
    return;
  }

  const stage = { school, people, past };
  const done = [];

  if (!(await RouteDeviationEvent.exists({ schoolId: school._id }))) {
    await aDeviation(stage);
    done.push('one deviation');
  }

  if (!(await VehicleIncident.exists({ schoolId: school._id }))) {
    await aBreakdown(stage);
    done.push('one breakdown');
  }

  if (!(await EmergencyEvent.exists({ schoolId: school._id }))) {
    await anEmergency(stage);
    done.push('one emergency');
  }

  log(`  safety records: ${done.length ? `${done.join(', ')} — all closed` : 'already present'}`);
}

/**
 * A bus off its corridor, explained by the crew and signed off by the office.
 *
 * The detection is inserted rather than performed: leaving the corridor is a
 * property of a moving bus, and this one finished its run two days ago.
 * Everything after it — the crew's reason, the office's sign-off — goes
 * through the service, which is the half with the rules in it.
 */
async function aDeviation({ school, people, past }) {
  const trip = past[0];
  const stops = await RouteStop.find({ routeId: trip.routeId }).sort({ sequence: 1 }).lean();
  const where = stops[1] ?? stops[0];

  const event = await RouteDeviationEvent.create({
    schoolId: school._id,
    tripId: trip._id,
    busId: trip.busId,
    routeId: trip.routeId,
    detectedAt: new Date(trip.startedAt.getTime() + 18 * 60_000),
    location: toPoint(
      where.location.coordinates[1] + 0.004,
      where.location.coordinates[0] + 0.003,
    ),
    distanceFromRouteMeters: 420,
    durationSeconds: 540,
    status: DEVIATION_STATUS.DETECTED,
  });

  const crew = await crewFor(await Bus.findById(trip.busId).lean());
  const byCrew = asUser(school._id, crew.caretakerPrincipal ?? people.transport);
  const office = asUser(school._id, people.transport);

  await deviations.explainDeviation(
    byCrew.ctx,
    event._id,
    {
      reason: DEVIATION_REASON.ROAD_CLOSED,
      note: 'Barshi Road dug up for drainage work; took the Ausa Road loop.',
    },
    { req: byCrew.req },
  );

  await deviations.resolveDeviation(
    office.ctx,
    event._id,
    { note: 'Checked against the municipal notice. Corridor to be redrawn until the work finishes.' },
    { req: office.req },
  );
}

/** A breakdown: reported by the driver, a replacement sent, then resolved. */
async function aBreakdown({ school, people, past }) {
  const trip = past[1] ?? past[0];
  const bus = await Bus.findById(trip.busId).lean();
  const crew = await crewFor(bus);

  const byDriver = asUser(school._id, crew.driverPrincipal ?? people.transport);
  const office = asUser(school._id, people.transport);
  const admin = asUser(school._id, people.admin);

  const incident = await incidents.report(
    byDriver.ctx,
    {
      type: INCIDENT_TYPE.VEHICLE_BREAKDOWN,
      busId: bus._id,
      description: 'Clutch slipping on the climb out of Renapur Naka. Pulled over at the petrol pump.',
      location: { lat: 18.4012, lng: 76.5631 },
      locationAccuracy: 12,
      vehicleOutOfService: true,
    },
    { req: byDriver.req },
  );

  /*
   * A relief bus, which is the point of the record: `CLAUDE.md` requires a
   * temporary reassignment to leave the children's permanent transport
   * assignment alone, and that rule is only exercised if somebody sends one.
   */
  const spare = await Bus.findOne({
    schoolId: school._id,
    _id: { $ne: bus._id },
    status: { $nin: [BUS_STATUS.RETIRED, BUS_STATUS.BREAKDOWN] },
  })
    .sort({ fleetNumber: -1 })
    .lean();

  if (spare) {
    await incidents
      .sendReplacement(
        office.ctx,
        incident.publicId,
        {
          toBusId: spare._id,
          until: new Date(Date.now() + 3 * DAY),
          reason: 'Clutch repair at the workshop; expected back on Thursday.',
        },
        { req: office.req },
      )
      .catch((err) => log(`    replacement bus: ${err.message}`));
  }

  await incidents.resolve(
    admin.ctx,
    incident.publicId,
    { note: 'Clutch plate replaced and road-tested. Back in service.', returnToService: true },
    { req: admin.req },
  );
}

/** An emergency: raised from a trip, acknowledged, updated, resolved. */
async function anEmergency({ school, people, past }) {
  const trip = past[2] ?? past[0];
  const bus = await Bus.findById(trip.busId).lean();
  const crew = await crewFor(bus);

  const byCrew = asUser(school._id, crew.caretakerPrincipal ?? people.transport);
  const office = asUser(school._id, people.transport);
  const admin = asUser(school._id, people.admin);

  const { emergency } = await emergencies.raiseEmergency(
    byCrew.ctx,
    {
      type: EMERGENCY_TYPE.MEDICAL,
      tripId: trip._id,
      location: { lat: 18.3998, lng: 76.5642 },
      locationAccuracy: 9,
      description: 'A child fainted on board. Pulled over and gave water; parent informed.',
    },
    { req: byCrew.req },
  );

  await emergencies.acknowledge(office.ctx, emergency.publicId, { req: office.req });
  await emergencies.addUpdate(
    office.ctx,
    emergency.publicId,
    'Parent met the bus at Sai Nagar. School nurse informed.',
    { req: office.req },
  );
  await emergencies.resolveEmergency(admin.ctx, emergency.publicId, {
    note: 'Child recovered and was taken home by the parent. Nurse to follow up tomorrow.',
    req: admin.req,
  });

  /*
   * Raising it moved the trip to EMERGENCY, which is right at the time and
   * wrong afterwards: the bus finished its run. Set directly, because there is
   * no transition from a resolved emergency back to a completed trip — the
   * application has no reason to offer one, and a seeder should not be the
   * thing that invents it.
   */
  await Trip.updateOne(
    { _id: trip._id, status: { $ne: TRIP_STATUS.COMPLETED } },
    { $set: { status: TRIP_STATUS.COMPLETED } },
  );
}

/* -------------------------------------------------------------------------- */
/* 6. This morning                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Today, left running.
 *
 * Three buses out: one that has not started, one mid-route with half its
 * manifest aboard, and one the crew has sent a message from. Without this the
 * live map, the fleet board and the crew screens are all correct and all
 * empty.
 */
async function todayInProgress(school, people) {
  const day = daysAgo(0);

  if (await Trip.exists({ schoolId: school._id, serviceDate: day })) {
    log('  today: trips already present');
    return;
  }

  const office = asUser(school._id, people.transport);
  const buses = await Bus.find(SERVICEABLE(school)).sort({ fleetNumber: 1 }).limit(3).lean();

  let started = 0;

  for (const [index, bus] of buses.entries()) {
    const stops = await RouteStop.find({ routeId: bus.defaultRouteId }).sort({ sequence: 1 }).lean();
    if (!stops.length) continue;

    const { driver, caretaker, caretakerPrincipal } = await crewFor(bus);
    if (!caretakerPrincipal) continue;

    const crew = asUser(school._id, caretakerPrincipal);

    const { trip } = await trips.createTrip(
      office.ctx,
      {
        busId: bus._id,
        routeId: bus.defaultRouteId,
        tripType: TRIP_TYPE.MORNING,
        serviceDate: day,
        driverId: driver?._id ?? null,
        caretakerId: caretaker?._id ?? null,
      },
      { req: office.req, allowOnHoliday: true },
    );

    // The first bus is left at the depot, so the "not started yet" state is
    // on the board beside the ones that have.
    if (index === 0) continue;

    await trips.submitChecklist(crew.ctx, trip._id, PASSED_CHECKLIST, { req: crew.req });
    await trips.startTrip(crew.ctx, trip._id, {
      location: { lat: stops[0].location.coordinates[1], lng: stops[0].location.coordinates[0] },
      req: crew.req,
    });

    const manifest = await TripStudent.find({ tripId: trip._id }).lean();

    for (const row of manifest.slice(0, Math.ceil(manifest.length / 2))) {
      await attendance.markBoarded(
        crew.ctx,
        {
          tripId: trip._id,
          studentId: row.studentId,
          clientEventId: `seed-today-${trip.publicId}-on-${row.studentId}`,
          location: stopPoint(stops, 0),
        },
        { req: crew.req },
      );
    }

    if (index === 2) {
      await crewMessages.send(
        crew.ctx,
        trip._id,
        {
          kind: CREW_MESSAGE_KIND.RUNNING_LATE,
          audiences: [CREW_MESSAGE_AUDIENCE.TRIP_PARENTS, CREW_MESSAGE_AUDIENCE.OFFICE],
          delayMinutes: 15,
          note: 'Level crossing shut at Harangul Phata.',
        },
        { req: crew.req },
      );
    }

    started += 1;
  }

  log(`  today: ${buses.length} morning trips, ${started} of them running`);
}

/* -------------------------------------------------------------------------- */
/* 7. The parents' side                                                       */
/* -------------------------------------------------------------------------- */

/** Two queries from the featured parent: one answered and closed, one open. */
async function queries(school, people) {
  if (await Complaint.exists({ schoolId: school._id })) {
    log('  complaints: already present');
    return;
  }

  if (!people.parent) return;

  const parent = asUser(school._id, people.parent);
  const office = asUser(school._id, people.transport);
  const admin = asUser(school._id, people.admin);

  const child = await Student.findOne({ schoolId: school._id, parentUserIds: people.parent.id }).lean();

  const answered = await complaintService.raise(
    parent.ctx,
    {
      kind: COMPLAINT_KIND.COMPLAINT,
      category: COMPLAINT_CATEGORY.DELAY,
      subject: 'Bus was twenty minutes late on Tuesday',
      body: 'Aarav waited at Market Chowk from 06:45 and the bus came at 07:05. Nobody told us.',
      recipientType: COMPLAINT_RECIPIENT.OFFICE,
      studentId: child?._id ?? null,
    },
    { req: parent.req },
  );

  await complaintService.assign(office.ctx, answered.publicId, people.transport.id, { req: office.req });
  await complaintService.reply(
    office.ctx,
    answered.publicId,
    { body: 'A level crossing at Harangul Phata was shut. We have added the alert so you are told next time.' },
    { req: office.req },
  );
  await complaintService.setStatus(
    admin.ctx,
    answered.publicId,
    INCIDENT_STATUS.RESOLVED,
    { resolutionNote: 'Delay alert now goes out automatically when the crew report a hold-up.' },
    { req: admin.req },
  );

  /* An open one, because a queue with nothing in it is not a queue. */
  await complaintService.raise(
    parent.ctx,
    {
      kind: COMPLAINT_KIND.QUERY,
      category: COMPLAINT_CATEGORY.OTHER,
      subject: 'Can Anaya change her afternoon stop on Fridays?',
      body: 'She goes to her grandmother’s on Fridays — that is the Sai Nagar stop rather than Renapur Naka.',
      recipientType: COMPLAINT_RECIPIENT.OFFICE,
    },
    { req: parent.req },
  );

  log('  complaints: one resolved, one open');
}

/* -------------------------------------------------------------------------- */
/* 8. The sale, end to end                                                    */
/* -------------------------------------------------------------------------- */

/**
 * A renewal, from the school asking to the platform confirming the money.
 *
 * Every step through `saleService`, and the two sides kept apart as
 * `CLAUDE.md` requires: the school declares the transfer, the platform
 * confirms it. Nobody confirms their own payment, here or anywhere.
 */
async function theSale(school, people) {
  if (await SubscriptionRequest.exists({ schoolId: school._id })) {
    log('  sale: a request is already on file');
    return;
  }

  const admin = asUser(school._id, people.admin);
  const platform = asUser(school._id, people.platform);

  const standard = await Package.findOne({ code: 'standard' }).lean();
  if (!standard) return;

  const request = await sale.createRequest(
    admin.ctx,
    school._id,
    {
      packageId: standard.publicId,
      term: SUBSCRIPTION_TERM.TWO_YEARS,
      preferredStartOn: new Date(Date.now() + 30 * DAY),
      notes: 'We would like to continue on Standard and take the two-year rate.',
    },
    { req: admin.req },
  );

  const { quotation } = await sale.quoteRequest(
    platform.ctx,
    request.publicId,
    { taxRatePercent: 18, notes: 'Two-year term at the published discount.' },
    { req: platform.req },
  );

  await sale.acceptQuotation(
    admin.ctx,
    quotation.publicId,
    { purchaseOrderNumber: 'PO/2026-27/0184', purchaseOrderDate: new Date() },
    { schoolId: String(school._id), req: admin.req },
  );

  const { invoice } = await sale.invoiceRequest(platform.ctx, request.publicId, {}, { req: platform.req });

  const payment = await sale.declarePayment(
    admin.ctx,
    String(school._id),
    invoice.publicId,
    {
      amountPaise: invoice.totalPaise,
      method: PAYMENT_METHOD.BANK_TRANSFER,
      reference: 'NEFT/SBIN/2026/884213',
      paidOn: new Date(),
      notes: 'Transferred from the school’s SBI current account.',
    },
    { req: admin.req },
  );

  const confirmed = await sale.confirmPayment(
    platform.ctx,
    payment.publicId,
    { amountPaise: payment.amountPaise, notes: 'Matched against the bank statement.' },
    { req: platform.req },
  );

  log(
    `  sale: ${request.number} → ${quotation.number} → ${invoice.number} → ${payment.number} (${
      confirmed.activationPending ? 'activation pending' : 'term started'
    })`,
  );
}

/* -------------------------------------------------------------------------- */
/* 9. Inboxes                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * A handful of notifications, delivered rather than queued.
 *
 * Everything above calls `notify`, which pushes a job onto BullMQ — correct in
 * the application, and silent in a seeder, because nothing is running the
 * worker. `deliver` is the same fan-out called directly; it exists for exactly
 * this reason, and it is why a freshly seeded parent has an inbox.
 */
async function inboxes(school, people) {
  if (await Notification.exists({ schoolId: school._id })) {
    log('  notifications: already present');
    return;
  }

  const trip = await Trip.findOne({ schoolId: school._id }).sort({ serviceDate: -1 }).lean();
  if (!trip) return;

  const bus = await Bus.findById(trip.busId).lean();
  const fleet = bus?.fleetNumber ?? 'the bus';

  /* The featured family, because the parent portal is read as them. */
  const children = people.parent
    ? await Student.find({ schoolId: school._id, parentUserIds: people.parent.id }).lean()
    : [];

  let delivered = 0;

  const send = async (params) => {
    const result = await deliver({ schoolId: String(school._id), ...params }).catch(() => null);
    delivered += result?.created ?? 0;
  };

  const minutesAgo = (n) => new Date(Date.now() - n * 60_000);

  for (const [i, child] of children.entries()) {
    const name = `${child.firstName} ${child.lastName ?? ''}`.trim();
    const common = {
      studentId: String(child._id),
      studentName: name,
      tripId: String(trip._id),
      busId: String(trip.busId),
      busFleetNumber: fleet,
    };

    await send({
      ...common,
      event: NOTIFICATION_EVENT.STUDENT_BOARDED,
      stopName: 'Market Chowk',
      occurredAt: minutesAgo(180 + i * 4),
    });

    await send({
      ...common,
      event: NOTIFICATION_EVENT.STUDENT_OFFBOARDED,
      stopName: 'School Gate',
      occurredAt: minutesAgo(140 + i * 4),
    });
  }

  if (children[0]) {
    await send({
      event: NOTIFICATION_EVENT.BUS_APPROACHING_STOP,
      studentId: String(children[0]._id),
      studentName: `${children[0].firstName} ${children[0].lastName ?? ''}`.trim(),
      tripId: String(trip._id),
      busId: String(trip.busId),
      busFleetNumber: fleet,
      stopName: 'Market Chowk',
      etaMinutes: 5,
      occurredAt: minutesAgo(185),
    });
  }

  /* And the office's side of the same morning. */
  await send({
    event: NOTIFICATION_EVENT.ROUTE_DEVIATION,
    tripId: String(trip._id),
    busId: String(trip.busId),
    notifyStaff: true,
    title: 'A bus left its route',
    body: `${fleet} is 420 m off the corridor near Renapur Naka.`,
    occurredAt: minutesAgo(50),
  });

  await send({
    event: NOTIFICATION_EVENT.TRIP_DELAYED,
    tripId: String(trip._id),
    busId: String(trip.busId),
    notifyStaff: true,
    title: 'Running late',
    body: `${fleet} is about 15 minutes behind at Harangul Phata.`,
    occurredAt: minutesAgo(35),
  });

  log(`  notifications: ${delivered} delivered to real inboxes`);
}

/* -------------------------------------------------------------------------- */

export async function seedStory({ school }) {
  const people = await cast(school);

  if (!people.admin || !people.transport || !people.platform) {
    log('  story: the demo accounts are missing. Run `npm run seed` first.');
    return;
  }

  await fillInTheGaps(school, people);
  await calendar(school, people);
  await announcements(school, people);
  await pastDays(school, people);
  await wentWrong(school, people);
  await todayInProgress(school, people);
  await queries(school, people);
  await theSale(school, people);
  await inboxes(school, people);
}

/* Run on its own: `npm run seed:story`. ------------------------------------ */

const isMain = process.argv[1] && process.argv[1].endsWith('story.js');

if (isMain) {
  if (env.isProduction) {
    log('Refusing to seed a production database.');
    process.exit(1);
  }

  connectDatabase()
    .then(async () => {
      const school = await School.findOne({ slug: DEMO_SLUG }).lean();

      if (!school) {
        log(`No school with slug "${DEMO_SLUG}". Run: npm run seed`);
        process.exit(1);
      }

      log(`\n${school.name} — building the flow\n`);
      await seedStory({ school });
      log('\nDone.\n');
    })
    .then(async () => {
      await disconnectDatabase();
      await disconnectRedis();
      process.exit(0);
    })
    .catch(async (err) => {
      log(`\nStory seed failed: ${err.message}`);
      if (err.stack) log(err.stack.split('\n').slice(1, 5).join('\n'));
      await disconnectDatabase().catch(() => {});
      await disconnectRedis().catch(() => {});
      process.exit(1);
    });
}

export default seedStory;
