/**
 * Bulk student import (`SC-20`).
 *
 * The thing a school does once, on its first day, and almost never again —
 * which is exactly why it has to be forgiving. A registrar arrives with a
 * spreadsheet exported from whatever they used before: the column headings
 * are not ours, classes are names rather than ids, two rows are the same
 * child, and one has no admission number at all.
 *
 * ## Two phases, and the first one writes nothing
 *
 * `preview` reads the file, resolves everything it can against the school,
 * and returns a verdict per row. `commit` does the same work again and then
 * writes. An import that goes straight to writing is one where row four
 * hundred fails and the registrar is left guessing which of the first three
 * hundred and ninety-nine landed — and a school that cannot answer "is this
 * child in the system" cannot put them on a bus.
 *
 * The preview is not decoration. It is the only chance anybody gets to notice
 * that `Grade 5` matched a class called `5` by luck, or that the file holds
 * the same admission number twice.
 *
 * ## It does not stop at the first error
 *
 * One error per request turns a four-hundred-row file into four hundred round
 * trips. Every row is judged on its own and the verdicts come back together,
 * so a single pass tells the registrar everything wrong with the file.
 *
 * ## What it refuses to guess
 *
 * A class that does not match is an error, never a new class. Importing a
 * spreadsheet must not be able to invent the school's own structure: a
 * trailing space in one cell would otherwise create `Grade 5 ` beside
 * `Grade 5` and split a year group in two, silently and permanently.
 *
 * Nor does it ever update. A row whose admission number is already on file is
 * skipped untouched. Overwriting is a different operation with different
 * consequences — a mis-mapped column would rewrite four hundred existing
 * children — and if it is ever wanted it should be asked for explicitly.
 */
import mongoose from 'mongoose';

import { Student } from '../models/Student.js';
import { SchoolClass } from '../models/SchoolClass.js';

import { createStudent } from './studentService.js';
import { usageFor } from './entitlementService.js';
import { recordAudit } from './auditService.js';
import { validationError, conflict } from '../errors/AppError.js';
import { logger } from '../config/logger.js';
import { AUDIT_ACTION, ENTITLEMENT } from '../constants/domain.js';

const log = logger.child({ module: 'studentImport' });

const oid = (value) => new mongoose.Types.ObjectId(String(value));

/**
 * Nobody enrols four hundred thousand children by accident.
 *
 * Also keeps the request inside `MAX_REQUEST_BODY` (256kb): a thousand rows
 * of real data is roughly a tenth of that.
 */
export const MAX_ROWS = 1000;

/** The ceiling on the text itself, so an absurd file fails clearly, not opaquely. */
export const MAX_CSV_CHARS = 200_000;

/* -------------------------------------------------------------------------- */
/* Reading the file                                                           */
/* -------------------------------------------------------------------------- */

/**
 * A minimal RFC-4180 reader.
 *
 * Written here rather than taken from a package because the requirement is
 * small and exact: quoted fields, embedded commas, doubled quotes, and both
 * line endings. A dependency brings configuration this has no use for, and
 * the failure mode of getting it subtly wrong — a name containing a comma
 * quietly becoming two columns — is a child filed under the wrong surname.
 */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  // A byte-order mark survives every spreadsheet export and would otherwise
  // make the first heading `﻿admissionNumber`, matching nothing.
  const input = String(text).replace(/^﻿/, '');

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];

    if (quoted) {
      if (char !== '"') {
        field += char;
      } else if (input[i + 1] === '"') {
        field += '"';
        i += 1;
      } else {
        quoted = false;
      }
      continue;
    }

    if (char === '"' && field === '') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      // `\r\n` is one break, not two.
      if (char === '\r' && input[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  // A trailing newline leaves one empty row, and so does a blank line in the
  // middle of a file people have been editing by hand.
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

/**
 * Column headings, as people actually write them.
 *
 * Matched with case, spaces, underscores and hyphens removed, so
 * `Admission No`, `admission_number` and `AdmissionNumber` are one column. A
 * registrar should not have to rename headings to match our field names —
 * that is work we can do and they cannot be expected to know about.
 */
const COLUMNS = Object.freeze({
  admissionnumber: 'admissionNumber',
  admissionno: 'admissionNumber',
  admission: 'admissionNumber',
  rollnumber: 'admissionNumber',
  rollno: 'admissionNumber',

  firstname: 'firstName',
  givenname: 'firstName',
  name: 'firstName',
  lastname: 'lastName',
  surname: 'lastName',
  familyname: 'lastName',

  class: 'className',
  classname: 'className',
  grade: 'className',
  standard: 'className',

  section: 'sectionName',
  sectionname: 'sectionName',
  division: 'sectionName',

  gender: 'gender',
  sex: 'gender',

  dateofbirth: 'dateOfBirth',
  dob: 'dateOfBirth',
  birthdate: 'dateOfBirth',

  usestransport: 'usesTransport',
  transport: 'usesTransport',
  usesbus: 'usesTransport',

  transportinstructions: 'transportInstructions',
  instructions: 'transportInstructions',

  emergencycontactname: 'emergencyName',
  emergencyname: 'emergencyName',
  guardianname: 'emergencyName',

  emergencycontactphone: 'emergencyPhone',
  emergencyphone: 'emergencyPhone',
  guardianphone: 'emergencyPhone',
  contactnumber: 'emergencyPhone',
  phone: 'emergencyPhone',

  emergencycontactrelationship: 'emergencyRelationship',
  relationship: 'emergencyRelationship',
});

const key = (h) => String(h).trim().toLowerCase().replace(/[\s_-]+/g, '');

/** The headings this importer understands, for the screen to show. */
export const KNOWN_COLUMNS = Object.freeze(Object.keys(COLUMNS));

/** Turn the sheet into objects, and say which headings were not understood. */
export function readRows(text) {
  if (String(text).length > MAX_CSV_CHARS) {
    throw conflict(
      `That file is larger than the ${Math.round(MAX_CSV_CHARS / 1000)}KB limit. Split it and import in parts.`,
    );
  }

  const grid = parseCsv(text);

  if (grid.length === 0) {
    throw validationError({ file: 'Empty.' }, 'That file has no rows in it.');
  }

  const mapped = grid[0].map((h) => COLUMNS[key(h)] ?? null);

  if (!mapped.includes('admissionNumber') || !mapped.includes('firstName')) {
    throw validationError(
      { file: 'Missing columns.' },
      'The file needs at least an admission number and a name. Recognised headings include: admission number, first name, last name, class, section.',
    );
  }

  /*
   * Two columns meaning one field is a file we cannot read honestly — a sheet
   * with both `Name` and `First Name` would have one of them silently win.
   */
  const duplicated = mapped.filter((f, i) => f && mapped.indexOf(f) !== i);
  if (duplicated.length > 0) {
    throw validationError(
      { file: 'Ambiguous columns.' },
      `Two columns mean the same thing: ${[...new Set(duplicated)].join(', ')}. Remove one and import again.`,
    );
  }

  const body = grid.slice(1);

  if (body.length > MAX_ROWS) {
    throw conflict(
      `That file has ${body.length} rows and the limit is ${MAX_ROWS}. Split it and import in parts.`,
    );
  }

  const rows = body.map((cells, index) => {
    // The spreadsheet's own numbering, so "row 148" means what the registrar
    // sees on their screen: the heading is row 1.
    const record = { line: index + 2 };

    mapped.forEach((field, column) => {
      if (!field) return;
      const value = (cells[column] ?? '').trim();
      if (value !== '') record[field] = value;
    });

    return record;
  });

  return {
    rows,
    ignoredColumns: grid[0]
      .filter((h, i) => mapped[i] === null && h.trim() !== '')
      .map((h) => h.trim()),
  };
}

/* -------------------------------------------------------------------------- */
/* Cells that are not plain strings                                           */
/* -------------------------------------------------------------------------- */

const GENDER = {
  m: 'MALE',
  male: 'MALE',
  boy: 'MALE',
  f: 'FEMALE',
  female: 'FEMALE',
  girl: 'FEMALE',
  o: 'OTHER',
  other: 'OTHER',
  unspecified: 'UNSPECIFIED',
};

const TRUTHY = new Set(['y', 'yes', 'true', '1', 'bus', 'transport']);
const FALSY = new Set(['n', 'no', 'false', '0', 'walk', 'none']);

/**
 * Dates, with the ambiguity named rather than guessed.
 *
 * `05/03/2015` is the third of May in one country and the fifth of March in
 * another, and no amount of cleverness tells them apart. Slash and dot dates
 * are read **day first**, which is what the schools this is built for write,
 * and the screen says so above the file picker. `YYYY-MM-DD` is unambiguous
 * and is read as itself.
 *
 * Anything else is a row error. A birthday quietly two months out is worse
 * than a line the registrar has to fix.
 */
export function parseDate(value) {
  const raw = String(value).trim();

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw);
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(raw);

  let y;
  let m;
  let d;

  if (iso) [, y, m, d] = iso;
  else if (dmy) [, d, m, y] = dmy;
  else return null;

  y = Number(y);
  m = Number(m);
  d = Number(d);

  if (m < 1 || m > 12 || d < 1 || d > 31) return null;

  // Midday UTC, so the stored day cannot slip backwards in a negative offset.
  const date = new Date(Date.UTC(y, m - 1, d, 12));

  // Rejects the 31st of February, which the constructor would roll forward.
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;

  if (y < 1950 || date.getTime() > Date.now()) return null;

  return date;
}

/* -------------------------------------------------------------------------- */
/* Judging each row                                                           */
/* -------------------------------------------------------------------------- */

/** What a row will do if it is committed. */
export const ROW_VERDICT = Object.freeze({
  CREATE: 'CREATE',
  /** Already on file under that admission number. Left exactly as it is. */
  SKIP: 'SKIP',
  ERROR: 'ERROR',
});

/**
 * Resolve the file against the school without writing anything.
 *
 * Two queries for the whole file rather than two per row: every class once,
 * and every admission number in the sheet in one `$in`. A four-hundred-row
 * import issuing eight hundred queries would take long enough that somebody
 * would reload the page half way through it.
 */
export async function preview(ctx, text) {
  const { rows, ignoredColumns } = readRows(text);

  const classes = await SchoolClass.find({ schoolId: oid(ctx.schoolId) })
    .select('name sections isActive')
    .lean();

  /* Matched on the name as written, case and spacing forgiven. */
  const byName = new Map(classes.filter((c) => c.isActive !== false).map((c) => [key(c.name), c]));

  const numbers = rows.map((r) => r.admissionNumber).filter(Boolean);
  const existing = await Student.find({
    schoolId: oid(ctx.schoolId),
    admissionNumber: { $in: numbers },
  })
    .select('admissionNumber')
    .lean();

  const onFile = new Set(existing.map((s) => s.admissionNumber));

  /* Duplicates *inside the file* are the registrar's to see, not ours to pick. */
  const seen = new Map();

  const judged = rows.map((row) => {
    const errors = [];

    if (!row.admissionNumber) errors.push('No admission number.');
    if (!row.firstName) errors.push('No name.');

    if (row.admissionNumber) {
      const first = seen.get(row.admissionNumber);
      if (first) errors.push(`Same admission number as row ${first}.`);
      else seen.set(row.admissionNumber, row.line);
    }

    let schoolClass = null;
    if (!row.className) {
      errors.push('No class.');
    } else {
      // Never invented. See the note at the top of the file.
      schoolClass = byName.get(key(row.className)) ?? null;
      if (!schoolClass) errors.push(`No class called "${row.className}" in this school.`);
    }

    let section = null;
    if (schoolClass && row.sectionName) {
      section =
        (schoolClass.sections ?? []).find((s) => key(s.name) === key(row.sectionName)) ?? null;

      if (!section) errors.push(`Class ${schoolClass.name} has no section "${row.sectionName}".`);
    }

    let gender;
    if (row.gender) {
      gender = GENDER[key(row.gender)];
      if (!gender) errors.push(`"${row.gender}" is not a gender this understands.`);
    }

    let dateOfBirth;
    if (row.dateOfBirth) {
      dateOfBirth = parseDate(row.dateOfBirth);
      if (!dateOfBirth) {
        errors.push(`"${row.dateOfBirth}" is not a date. Write it as YYYY-MM-DD or DD/MM/YYYY.`);
      }
    }

    let usesTransport;
    if (row.usesTransport) {
      const flag = key(row.usesTransport);
      if (TRUTHY.has(flag)) usesTransport = true;
      else if (FALSY.has(flag)) usesTransport = false;
      else errors.push(`"${row.usesTransport}" is not yes or no.`);
    }

    if (row.admissionNumber && row.admissionNumber.length > 40) {
      errors.push('That admission number is longer than 40 characters.');
    }
    if (row.firstName && row.firstName.length > 80) {
      errors.push('That name is longer than 80 characters.');
    }

    if (errors.length > 0) {
      return { line: row.line, verdict: ROW_VERDICT.ERROR, errors, source: row };
    }

    if (onFile.has(row.admissionNumber)) {
      return {
        line: row.line,
        verdict: ROW_VERDICT.SKIP,
        admissionNumber: row.admissionNumber,
        name: [row.firstName, row.lastName].filter(Boolean).join(' '),
        reason: 'Already on file under that admission number.',
      };
    }

    const emergencyContact = {
      ...(row.emergencyName ? { name: row.emergencyName.slice(0, 120) } : {}),
      ...(row.emergencyPhone ? { phone: row.emergencyPhone.slice(0, 20) } : {}),
      ...(row.emergencyRelationship
        ? { relationship: row.emergencyRelationship.slice(0, 60) }
        : {}),
    };

    return {
      line: row.line,
      verdict: ROW_VERDICT.CREATE,
      admissionNumber: row.admissionNumber,
      name: [row.firstName, row.lastName].filter(Boolean).join(' '),
      /* What the screen shows: the resolved class, not an id nobody can read. */
      className: schoolClass.name,
      sectionName: section?.name ?? null,
      resolved: {
        admissionNumber: row.admissionNumber,
        firstName: row.firstName,
        lastName: row.lastName ?? '',
        classId: schoolClass._id,
        ...(section ? { sectionId: section._id } : {}),
        ...(gender && gender !== 'UNSPECIFIED' ? { gender } : {}),
        ...(dateOfBirth ? { dateOfBirth } : {}),
        ...(usesTransport === undefined ? {} : { usesTransport }),
        ...(row.transportInstructions
          ? { transportInstructions: row.transportInstructions.slice(0, 500) }
          : {}),
        ...(Object.keys(emergencyContact).length > 0 ? { emergencyContact } : {}),
      },
    };
  });

  const counts = {
    total: judged.length,
    create: judged.filter((r) => r.verdict === ROW_VERDICT.CREATE).length,
    skip: judged.filter((r) => r.verdict === ROW_VERDICT.SKIP).length,
    error: judged.filter((r) => r.verdict === ROW_VERDICT.ERROR).length,
  };

  /*
   * The seat check, once, against the whole file.
   *
   * `createStudent` enforces it per student and would do so here too — but
   * row by row, so a file three over the limit would write everything up to
   * the limit and then start failing. Saying so before anything is written is
   * the difference between a refusal and a mess.
   */
  const usage = await usageFor(ctx.schoolId);
  const seats =
    usage.students.limit == null
      ? null
      : {
          used: usage.students.used,
          limit: usage.students.limit,
          adding: counts.create,
          fits: usage.students.used + counts.create <= usage.students.limit,
        };

  return { counts, seats, ignoredColumns, rows: judged };
}

/* -------------------------------------------------------------------------- */
/* Writing it                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Commit the rows that are good.
 *
 * Re-reads and re-judges the file rather than trusting a plan the client
 * sends back: between the two requests a class may have been renamed or an
 * admission number taken, and a client that could hand us resolved ids could
 * hand us somebody else's.
 *
 * **Not one transaction, deliberately.** Three hundred children written and
 * four refused is a better outcome than three hundred and four rolled back
 * over one bad row. The registrar fixes four lines and imports again, and the
 * second run skips everything already on file because the admission number is
 * the key — which is what makes this safe to retry, and that matters more
 * here than atomicity.
 */
export async function commit(ctx, text, { req } = {}) {
  const plan = await preview(ctx, text);

  if (plan.seats && !plan.seats.fits) {
    throw conflict(
      `This school's package allows ${plan.seats.limit} students, ${plan.seats.used} are in use, and this file would add ${plan.seats.adding}.`,
      undefined,
      { entitlement: ENTITLEMENT.STUDENTS, ...plan.seats },
    );
  }

  const created = [];
  const failed = [];

  for (const row of plan.rows) {
    if (row.verdict !== ROW_VERDICT.CREATE) continue;

    try {
      // Deliberately one at a time through the ordinary service, so an
      // imported child is identical to a typed one: same validation, same
      // seat check, same audit trail. `insertMany` would be faster and would
      // route around every rule this product has.
      const student = await createStudent(ctx, row.resolved, { req });

      created.push({
        line: row.line,
        publicId: student.publicId,
        admissionNumber: student.admissionNumber,
      });
    } catch (err) {
      // A row failing here failed against the database rather than the sheet
      // — a race on the admission number, most likely, or the seat limit
      // reached by another tab. Reported with its line so it can be found.
      failed.push({ line: row.line, admissionNumber: row.admissionNumber, message: err.message });
    }
  }

  await recordAudit({
    action: AUDIT_ACTION.STUDENTS_IMPORTED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'Student', id: null, label: `${created.length} students` },
    context: {
      created: created.length,
      skipped: plan.counts.skip,
      rejected: plan.counts.error,
      failed: failed.length,
    },
  });

  log.info(
    { schoolId: String(ctx.schoolId), created: created.length, failed: failed.length },
    'Bulk student import',
  );

  return {
    counts: { ...plan.counts, created: created.length, failed: failed.length },
    created,
    failed,
    rejected: plan.rows.filter((r) => r.verdict === ROW_VERDICT.ERROR),
  };
}

export default {
  parseCsv,
  parseDate,
  readRows,
  preview,
  commit,
  ROW_VERDICT,
  MAX_ROWS,
  MAX_CSV_CHARS,
  KNOWN_COLUMNS,
};
