/**
 * Bulk student import (`SC-20`).
 *
 * The row sat pending for one reason — it was blocked on file storage — and
 * the implementation went a different way: the sheet arrives as text in a
 * JSON body, so nothing is ever written to disk. What is tested here is
 * therefore not "did the upload work" but the four properties that decide
 * whether a registrar can trust it:
 *
 *   **The preview writes nothing.** It is the only chance anybody gets to
 *   see what a file will do, and a preview with side effects is worse than
 *   none at all, because the operator believes they are still deciding.
 *
 *   **One bad row does not cost the other three hundred.** The file is judged
 *   whole and reported whole.
 *
 *   **It never invents structure.** A class name that does not match is an
 *   error. If an import could create classes, one trailing space would split
 *   a year group in two, permanently, and nobody would see it happen.
 *
 *   **It is a door into the roll, and it is guarded like one.** Every field
 *   that decides *which school* a child lands in is derived from the
 *   authenticated context. The sheet is attacker-controlled input — it is
 *   literally a file a school emails to the office — so the tests below
 *   spend most of their time trying to get a row into somebody else's
 *   school, past the seat limit, or into the roll without the permission to
 *   add to it.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { login, authed } from '../helpers/api.js';
import { connectTestDb, closeTestDb, resetDb, seedTwoSchools } from '../helpers/fixtures.js';
import { Student } from '../../src/models/Student.js';
import { SchoolClass } from '../../src/models/SchoolClass.js';
import { Package } from '../../src/models/Package.js';
import { AuditLog } from '../../src/models/AuditLog.js';
import { AUDIT_ACTION } from '../../src/constants/domain.js';
import {
  parseCsv,
  parseDate,
  MAX_ROWS,
  MAX_CSV_CHARS,
} from '../../src/services/studentImportService.js';

let fx;
let admin;
let adminB;
let parent;
let teacher;
let ops;
let classA;

beforeAll(connectTestDb);
afterAll(closeTestDb);

beforeEach(async () => {
  await resetDb();
  await Package.deleteMany({});
  fx = await seedTwoSchools();

  ops = authed((await login('ops@platform.test')).accessToken);
  admin = authed((await login('admin@alpha.test')).accessToken);
  adminB = authed((await login('admin@beta.test')).accessToken);
  parent = authed((await login('parent@alpha.test')).accessToken);
  teacher = authed((await login('teacher@alpha.test')).accessToken);

  classA = await SchoolClass.create({
    schoolId: fx.schoolA._id,
    name: 'Grade 5',
    level: 5,
    sections: [{ name: 'A' }, { name: 'B' }],
  });
});

/** A file with the headings a school actually exports. */
const sheet = (...lines) =>
  ['Admission No,First Name,Last Name,Class,Section', ...lines].join('\n');

const preview = (as, csv) => as.post('/students/import/preview').send({ csv });
const commit = (as, csv) => as.post('/students/import').send({ csv });

const rollOf = (schoolId) =>
  Student.find({ schoolId }).select('admissionNumber firstName classId').lean();

/* ========================================================================== */
/* Reading the file                                                           */
/* ========================================================================== */

describe('the CSV reader', () => {
  it('keeps a comma that is inside quotes', () => {
    expect(parseCsv('a,"Smith, Jr.",c')).toEqual([['a', 'Smith, Jr.', 'c']]);
  });

  it('unescapes a doubled quote', () => {
    expect(parseCsv('a,"He said ""hi""",c')).toEqual([['a', 'He said "hi"', 'c']]);
  });

  it('treats CRLF as one line break', () => {
    expect(parseCsv('a,b\r\nc,d')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('drops blank lines rather than reading them as empty children', () => {
    expect(parseCsv('a,b\n\n\nc,d')).toHaveLength(2);
  });

  /** Every spreadsheet export carries one, and it hides in the first heading. */
  it('strips a byte-order mark', () => {
    expect(parseCsv('﻿name,age')[0][0]).toBe('name');
  });
});

describe('dates', () => {
  it('reads an unambiguous ISO date', () => {
    expect(parseDate('2015-03-05').toISOString()).toMatch(/^2015-03-05/);
  });

  /**
   * Day first, stated out loud. `05/03/2015` cannot be disambiguated by any
   * amount of cleverness, so the convention is fixed, documented, and shown
   * on the screen above the file picker.
   */
  it('reads a slash date day-first', () => {
    expect(parseDate('05/03/2015').toISOString()).toMatch(/^2015-03-05/);
  });

  it('refuses the 31st of February rather than rolling it into March', () => {
    expect(parseDate('31/02/2015')).toBeNull();
  });

  it('refuses a date in the future', () => {
    expect(parseDate('2099-01-01')).toBeNull();
  });

  it('refuses something that is not a date at all', () => {
    expect(parseDate('last Tuesday')).toBeNull();
  });
});

/* ========================================================================== */
/* The preview                                                                */
/* ========================================================================== */

describe('the preview', () => {
  it('writes absolutely nothing', async () => {
    const res = await preview(admin, sheet('A1,Asha,Rao,Grade 5,A', 'A2,Bilal,Khan,Grade 5,B'));

    expect(res.status).toBe(200);
    expect(res.body.data.counts).toMatchObject({ total: 2, create: 2, skip: 0, error: 0 });
    expect(await Student.countDocuments({})).toBe(0);
  });

  it('resolves the class by name, forgiving case and spacing', async () => {
    const res = await preview(admin, sheet('A1,Asha,Rao,grade5,A'));

    expect(res.body.data.rows[0]).toMatchObject({ verdict: 'CREATE', className: 'Grade 5' });
  });

  /**
   * The whole point of judging rows independently. A file with one bad line
   * must still tell the registrar about the other three.
   */
  it('reports every bad row at once instead of stopping at the first', async () => {
    const res = await preview(
      admin,
      sheet(
        'A1,Asha,Rao,Grade 5,A', // fine
        ',Bilal,Khan,Grade 5,A', // no admission number
        'A3,,Khan,Grade 5,A', // no name
        'A4,Dev,Shah,Grade 9,A', // no such class
      ),
    );

    expect(res.body.data.counts).toMatchObject({ total: 4, create: 1, error: 3 });

    const errors = res.body.data.rows.filter((r) => r.verdict === 'ERROR');
    expect(errors.map((r) => r.line)).toEqual([3, 4, 5]);
    expect(errors[2].errors[0]).toMatch(/No class called "Grade 9"/);
  });

  it('catches the same admission number twice in one file', async () => {
    const res = await preview(admin, sheet('A1,Asha,Rao,Grade 5,A', 'A1,Asha,Rao,Grade 5,A'));

    const second = res.body.data.rows[1];
    expect(second.verdict).toBe('ERROR');
    expect(second.errors[0]).toMatch(/Same admission number as row 2/);
  });

  it('marks a child already on file as a skip, not an error', async () => {
    await commit(admin, sheet('A1,Asha,Rao,Grade 5,A'));

    const res = await preview(admin, sheet('A1,Asha,Rao,Grade 5,A'));

    expect(res.body.data.counts).toMatchObject({ create: 0, skip: 1, error: 0 });
    expect(res.body.data.rows[0].reason).toMatch(/Already on file/);
  });

  it('refuses a section the class does not have', async () => {
    const res = await preview(admin, sheet('A1,Asha,Rao,Grade 5,Z'));

    expect(res.body.data.rows[0].errors[0]).toMatch(/has no section "Z"/);
  });

  it('names the headings it did not understand rather than ignoring them silently', async () => {
    const res = await preview(
      admin,
      ['Admission No,First Name,Favourite Colour', 'A1,Asha,blue'].join('\n'),
    );

    expect(res.body.data.ignoredColumns).toEqual(['Favourite Colour']);
  });

  it('refuses a file with no admission number column', async () => {
    const res = await preview(admin, 'First Name,Class\nAsha,Grade 5');

    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/admission number/i);
  });

  /** Two headings meaning one field would have one of them silently win. */
  it('refuses a file where two columns mean the same thing', async () => {
    const res = await preview(admin, 'Admission No,Name,First Name\nA1,Asha,Asha');

    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/mean the same thing/);
  });

  it('normalises gender and refuses a value it cannot read', async () => {
    const res = await preview(
      admin,
      [
        'Admission No,First Name,Class,Gender',
        'A1,Asha,Grade 5,F',
        'A2,Bilal,Grade 5,boy',
        'A3,Dev,Grade 5,purple',
      ].join('\n'),
    );

    const rows = res.body.data.rows;
    expect(rows[0].resolved.gender).toBe('FEMALE');
    expect(rows[1].resolved.gender).toBe('MALE');
    expect(rows[2].verdict).toBe('ERROR');
  });
});

/* ========================================================================== */
/* The commit                                                                 */
/* ========================================================================== */

describe('the commit', () => {
  it('creates the good rows and reports the bad ones', async () => {
    const res = await commit(
      admin,
      sheet('A1,Asha,Rao,Grade 5,A', 'A2,Bilal,Khan,Grade 5,B', 'A3,Dev,Shah,Grade 9,A'),
    );

    expect(res.status).toBe(200);
    expect(res.body.data.counts).toMatchObject({ created: 2, error: 1 });
    expect(res.body.data.rejected).toHaveLength(1);

    const roll = await rollOf(fx.schoolA._id);
    expect(roll.map((s) => s.admissionNumber).sort()).toEqual(['A1', 'A2']);
  });

  it('writes the optional columns through', async () => {
    await commit(
      admin,
      [
        'Admission No,First Name,Class,DOB,Gender,Transport,Guardian Phone',
        'A1,Asha,Grade 5,05/03/2015,F,no,+919812345678',
      ].join('\n'),
    );

    const student = await Student.findOne({ admissionNumber: 'A1' })
      .select('+dateOfBirth gender usesTransport emergencyContact')
      .lean();

    expect(student.gender).toBe('FEMALE');
    expect(student.usesTransport).toBe(false);
    expect(student.emergencyContact.phone).toBe('+919812345678');
    expect(student.dateOfBirth.toISOString()).toMatch(/^2015-03-05/);
  });

  /**
   * The property that makes a half-finished import safe to repeat. The second
   * run adds nothing because the admission number is the key.
   */
  it('is safe to run twice', async () => {
    const file = sheet('A1,Asha,Rao,Grade 5,A', 'A2,Bilal,Khan,Grade 5,B');

    await commit(admin, file);
    const second = await commit(admin, file);

    expect(second.body.data.counts).toMatchObject({ created: 0, skip: 2 });
    expect(await Student.countDocuments({ schoolId: fx.schoolA._id })).toBe(2);
  });

  it('never updates a child who is already on file', async () => {
    await commit(admin, sheet('A1,Asha,Rao,Grade 5,A'));
    await commit(admin, sheet('A1,SOMEONE,ELSE,Grade 5,A'));

    const student = await Student.findOne({ admissionNumber: 'A1' }).lean();
    expect(student.firstName).toBe('Asha');
  });

  it('records one audit row for the whole file, carrying the counts', async () => {
    await commit(admin, sheet('A1,Asha,Rao,Grade 5,A', 'A2,Bilal,Khan,Grade 9,A'));

    const rows = await AuditLog.find({ action: AUDIT_ACTION.STUDENTS_IMPORTED }).lean();

    expect(rows).toHaveLength(1);
    expect(rows[0].context).toMatchObject({ created: 1, rejected: 1 });
    expect(String(rows[0].schoolId)).toBe(String(fx.schoolA._id));
  });
});

/* ========================================================================== */
/* Trying to break in                                                         */
/* ========================================================================== */

describe('a hostile spreadsheet', () => {
  /**
   * The attack this endpoint exists to refuse. The sheet is the one piece of
   * input a school hands over wholesale, so every column that could decide
   * *which tenant* a child lands in has to be ignored.
   */
  it('ignores a schoolId column and files the child under the caller instead', async () => {
    const res = await commit(
      admin,
      [
        'Admission No,First Name,Class,schoolId',
        `A1,Asha,Grade 5,${fx.schoolB._id}`,
      ].join('\n'),
    );

    expect(res.status).toBe(200);
    expect(await Student.countDocuments({ schoolId: fx.schoolB._id })).toBe(0);

    const student = await Student.findOne({ admissionNumber: 'A1' }).lean();
    expect(String(student.schoolId)).toBe(String(fx.schoolA._id));
  });

  /** A resolved id in the file must not be able to replace a resolved name. */
  it('ignores a classId column', async () => {
    const strangerClass = await SchoolClass.create({
      schoolId: fx.schoolB._id,
      name: 'Beta Grade 5',
      level: 5,
    });

    await commit(
      admin,
      [
        'Admission No,First Name,Class,classId',
        `A1,Asha,Grade 5,${strangerClass._id}`,
      ].join('\n'),
    );

    const student = await Student.findOne({ admissionNumber: 'A1' }).lean();
    expect(String(student.classId)).toBe(String(classA._id));
  });

  /**
   * Class resolution is scoped, so the other school's roll is not even
   * nameable. B's admin importing A's class name gets an error, not a child
   * in A.
   */
  it('cannot reach a class that belongs to another school', async () => {
    const res = await preview(adminB, sheet('B1,Zara,Iqbal,Grade 5,A'));

    expect(res.body.data.rows[0].verdict).toBe('ERROR');
    expect(res.body.data.rows[0].errors[0]).toMatch(/No class called "Grade 5"/);
  });

  it('does not leak whether another school holds an admission number', async () => {
    const classB = await SchoolClass.create({
      schoolId: fx.schoolB._id,
      name: 'Grade 5',
      level: 5,
    });
    await commit(adminB, sheet('SHARED1,Zara,Iqbal,Grade 5,'));
    expect(classB).toBeTruthy();

    // The same admission number in school A is new, not a skip: the existence
    // check is tenant-scoped, so it says nothing about school B.
    const res = await preview(admin, sheet('SHARED1,Asha,Rao,Grade 5,A'));

    expect(res.body.data.rows[0].verdict).toBe('CREATE');
  });

  it('refuses a parent outright, at both endpoints', async () => {
    expect((await preview(parent, sheet('A1,Asha,Rao,Grade 5,A'))).status).toBe(403);
    expect((await commit(parent, sheet('A1,Asha,Rao,Grade 5,A'))).status).toBe(403);
    expect(await Student.countDocuments({})).toBe(0);
  });

  /**
   * A teacher can read the roll and cannot add to it. The preview is the
   * weaker-looking of the two endpoints and must cost the same permission,
   * because it answers *which of these admission numbers are already here* —
   * which is a read of the roll in bulk.
   */
  it('refuses a teacher the preview, not only the commit', async () => {
    expect((await preview(teacher, sheet('A1,Asha,Rao,Grade 5,A'))).status).toBe(403);
    expect((await commit(teacher, sheet('A1,Asha,Rao,Grade 5,A'))).status).toBe(403);
  });

  it('refuses an unauthenticated caller', async () => {
    const res = await authed('not-a-token')
      .post('/students/import')
      .send({ csv: sheet('A1,Asha,Rao,Grade 5,A') });

    expect(res.status).toBe(401);
  });

  /**
   * A platform operator holds no `student.create` in any school and has no
   * tenant of their own. Cross-tenant permission is not a licence to enrol
   * children.
   */
  it('refuses a platform operator, who has no school to import into', async () => {
    const res = await commit(ops, sheet('A1,Asha,Rao,Grade 5,A'));

    expect([400, 403]).toContain(res.status);
    expect(await Student.countDocuments({})).toBe(0);
  });

  it('refuses more rows than the limit, and writes none of them', async () => {
    const rows = Array.from({ length: MAX_ROWS + 1 }, (_, i) => `A${i},Child${i},X,Grade 5,A`);

    const res = await commit(admin, sheet(...rows));

    expect(res.status).toBe(409);
    expect(await Student.countDocuments({})).toBe(0);
  });

  it('refuses a payload larger than the text ceiling', async () => {
    const res = await commit(admin, `${sheet('A1,Asha,Rao,Grade 5,A')}\n${'x'.repeat(MAX_CSV_CHARS)}`);

    // Either our own ceiling (422 from the validator) or the body-size limit
    // upstream of it. What matters is that nothing was written.
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await Student.countDocuments({})).toBe(0);
  });

  it('refuses an empty body', async () => {
    expect((await commit(admin, '')).status).toBe(422);
  });

  /** A field longer than the schema allows is a row error, not a 500. */
  it('rejects an over-long admission number as a row, keeping its neighbours', async () => {
    const res = await commit(
      admin,
      sheet(`${'A'.repeat(41)},Asha,Rao,Grade 5,A`, 'A2,Bilal,Khan,Grade 5,B'),
    );

    expect(res.body.data.counts).toMatchObject({ created: 1, error: 1 });
    expect(await Student.countDocuments({})).toBe(1);
  });

  /**
   * Formula text is stored as written. It is not executed here and must not
   * be silently rewritten either — `=Ahmed` is a plausible surname prefix in
   * nobody's world, but mangling input on the way in is how a name ends up
   * wrong on a register.
   */
  it('stores a cell that looks like a spreadsheet formula as plain text', async () => {
    await commit(admin, sheet('A1,=cmd|calc,Rao,Grade 5,A'));

    const student = await Student.findOne({ admissionNumber: 'A1' }).lean();
    expect(student.firstName).toBe('=cmd|calc');
  });
});

/* ========================================================================== */
/* The seat limit                                                             */
/* ========================================================================== */

describe('the seat limit', () => {
  /** ₹1,200 a year, and room for exactly three children. */
  const threeSeats = {
    name: 'Tiny',
    code: `tiny-${Math.random().toString(36).slice(2, 8)}`,
    pricePerYearPaise: 120_000,
    setupFeePaise: 0,
    terms: [{ term: 'ONE_YEAR', discountPercent: 0 }],
    limits: { maxStudents: 3, maxBuses: null, maxStaff: null },
    features: {},
    trialDays: 14,
  };

  const sellThreeSeats = async () => {
    const pkg = (await ops.post('/platform/billing/packages').send(threeSeats)).body.data;

    await ops
      .post(`/platform/billing/schools/${fx.schoolA._id}/subscription`)
      .send({ packageId: pkg.publicId, term: 'ONE_YEAR' });
  };

  it('says before anything is written that the file will not fit', async () => {
    await sellThreeSeats();

    const res = await preview(
      admin,
      sheet(...Array.from({ length: 5 }, (_, i) => `A${i},Child${i},X,Grade 5,A`)),
    );

    expect(res.body.data.seats).toMatchObject({ used: 0, limit: 3, adding: 5, fits: false });
  });

  /**
   * The reason the check is made once against the whole file rather than per
   * row. Enforced only inside `createStudent`, a file three over the limit
   * would write up to the limit and then start failing — which leaves the
   * school with a partly-imported roll and no way to tell where it stopped.
   */
  it('refuses the whole file rather than filling the last seats', async () => {
    await sellThreeSeats();

    const res = await commit(
      admin,
      sheet(...Array.from({ length: 5 }, (_, i) => `A${i},Child${i},X,Grade 5,A`)),
    );

    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/allows 3 students/);
    expect(await Student.countDocuments({ schoolId: fx.schoolA._id })).toBe(0);
  });

  it('counts the children already on the roll, not only the file', async () => {
    await sellThreeSeats();
    await commit(admin, sheet('A1,Asha,Rao,Grade 5,A', 'A2,Bilal,Khan,Grade 5,B'));

    const res = await commit(admin, sheet('A3,Dev,Shah,Grade 5,A', 'A4,Esha,Pai,Grade 5,A'));

    expect(res.status).toBe(409);
    expect(await Student.countDocuments({ schoolId: fx.schoolA._id })).toBe(2);
  });

  it('lets a file that exactly fills the last seats through', async () => {
    await sellThreeSeats();

    const res = await commit(
      admin,
      sheet('A1,Asha,Rao,Grade 5,A', 'A2,Bilal,Khan,Grade 5,B', 'A3,Dev,Shah,Grade 5,A'),
    );

    expect(res.status).toBe(200);
    expect(res.body.data.counts.created).toBe(3);
  });

  /** A school with nothing sold to it has no limit, which is not zero. */
  it('imports freely where no subscription sets a limit', async () => {
    const res = await preview(admin, sheet('A1,Asha,Rao,Grade 5,A'));

    expect(res.body.data.seats).toBeNull();
  });
});
