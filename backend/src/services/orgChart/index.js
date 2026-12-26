/**
 * The organisation chart.
 *
 * One tree that answers "who runs what", from whichever height the person
 * reading it is entitled to stand at:
 *
 *   platform → school → administrators
 *                     → contractor → bus → crew, route, devices and children
 *                     → classes → class → sections and children → parents, bus
 *                     → class teachers → class
 *                     → routes → route → stops
 *
 * The same shape serves three roles, and the root is not the only difference: a
 * system admin starts above the schools, a school administrator at their
 * school, a contractor at their own firm and sees only the operational half of
 * it (`SA-21`, `SC-29`, `CO-08`). Which branches a tree contains is decided by
 * the caller's own permissions, in `permissions.js`, so a transport manager's
 * chart and their directories cannot disagree about what exists.
 *
 * **On naming children.** This chart used to carry no child's name at all, on
 * the grounds that it was an operational map and the manifest was a separate
 * read. It now reaches individual children, because an administrator building a
 * school needs to see that a class has a roll, that a child has a parent who
 * can be telephoned, and that they have a seat on a bus — and those three facts
 * live in three different screens otherwise. Two things keep that safe:
 *
 *   - **Never in the root tree.** A name appears only inside a group somebody
 *     opened by name, through a second authorization pass.
 *   - **Behind `student.view`**, which no contractor, driver, caretaker or
 *     parent holds. The branch is pruned server-side, not hidden by the client.
 *
 * It carries no field marked `select: false` at any depth — no medical note, no
 * date of birth, no photograph — so it is an ordinary read with the same
 * footprint as the student directory, and needs no sensitive-field audit entry
 * the way `GET /students/:id?includeSensitive=true` does.
 *
 * **Query budget.** The root is a fixed number of reads whatever the school's
 * size — thirteen for an administrator, six for a contractor, because a branch
 * that is gated off is never queried. Everything that grows with enrolment is a
 * lazy group, and the worst of those is eight reads for a page of children.
 */
import { School } from '../../models/School.js';
import { Bus } from '../../models/Bus.js';
import { Contractor } from '../../models/Contractor.js';
import { Student } from '../../models/Student.js';
import { notFound, forbidden } from '../../errors/AppError.js';
import { GROUP, NODE, id, node, plural } from './nodes.js';
import { may } from './permissions.js';
import {
  administratorsBranch,
  classesBranch,
  fleetBranches,
  routesBranch,
  teacherBranch,
} from './branches.js';
import { GROUPS } from './groups.js';
import { searchChart } from './search.js';

/* -------------------------------------------------------------------------- */
/* Roots                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * The chart for one school, rooted at the school itself.
 *
 * For a contractor this is rooted at the school too — they work for it, and
 * hiding the name would be odd — but the only branches under it are their own.
 */
export async function schoolChart(ctx) {
  const school = await School.findById(ctx.schoolId).select('_id publicId name status').lean();
  if (!school) throw notFound('School');

  /*
   * Every branch at once. They share no data, and a school with a dozen classes
   * and forty buses should not pay for six sequential round trips to say so.
   */
  const [fleet, administrators, classes, teachers, routes] = await Promise.all([
    fleetBranches(ctx),
    administratorsBranch(ctx),
    classesBranch(ctx),
    teacherBranch(ctx),
    routesBranch(ctx),
  ]);

  // Order is the order an administrator builds a school in: who runs it, who
  // drives for it, who learns in it, and where the buses go.
  const branches = [administrators, ...fleet, classes, teachers, routes].filter(Boolean);

  return node({
    kind: NODE.SCHOOL,
    key: `SCHOOL:${school.publicId}`,
    label: school.name,
    caption: ctx.scope ? 'Your operation' : null,
    status: school.status,
    record: school,
    children: branches,
  });
}

/**
 * The platform chart: every school, with the counts that say how big each one
 * is, and no branches.
 *
 * Deliberately one level deep. Expanding every school would be a read of the
 * whole platform to render a picture, and the schools a system admin actually
 * wants to look into are the ones they click — which loads that school's own
 * chart through `schoolChart`.
 */
export async function platformChart() {
  const schools = await School.find({}).select('_id publicId name status').sort({ name: 1 }).lean();

  const schoolIds = schools.map((s) => s._id);

  const [busCounts, studentCounts, contractorCounts] = await Promise.all([
    Bus.aggregate([
      { $match: { schoolId: { $in: schoolIds } } },
      { $group: { _id: '$schoolId', count: { $sum: 1 } } },
    ]),
    Student.aggregate([
      { $match: { schoolId: { $in: schoolIds }, isActive: true } },
      { $group: { _id: '$schoolId', count: { $sum: 1 } } },
    ]),
    Contractor.aggregate([
      { $match: { schoolId: { $in: schoolIds } } },
      { $group: { _id: '$schoolId', count: { $sum: 1 } } },
    ]),
  ]);

  const toMap = (rows) => new Map(rows.map((row) => [id(row._id), row.count]));
  const buses = toMap(busCounts);
  const students = toMap(studentCounts);
  const contractors = toMap(contractorCounts);

  const children = schools.map((school) => {
    const key = id(school._id);
    const parts = [
      plural(contractors.get(key) ?? 0, 'contractor', 'contractors'),
      plural(buses.get(key) ?? 0, 'bus'),
      plural(students.get(key) ?? 0, 'student', 'students'),
    ];

    return node({
      kind: NODE.SCHOOL,
      key: `SCHOOL:${school.publicId}`,
      label: school.name,
      caption: parts.join(' · '),
      count: buses.get(key) ?? 0,
      status: school.status,
      record: school,
      /*
       * The ObjectId, not the public id: `x-school-id` is validated as an
       * ObjectId and the school switcher already works in these. Reaching a
       * school from here means acting inside it.
       */
      actOn: { schoolId: key },
      /*
       * Expanded by switching tenant, not by fetching — so it has children but
       * no `ref`. That is a different state from a lazy group, deliberately.
       */
      hasChildren: true,
      children: [],
    });
  });

  return node({
    kind: NODE.PLATFORM,
    key: 'PLATFORM',
    label: 'Platform',
    caption: plural(children.length, 'school', 'schools'),
    count: children.length,
    children,
  });
}

/* -------------------------------------------------------------------------- */
/* Lazy branches                                                              */
/* -------------------------------------------------------------------------- */

/**
 * The children of one lazily-loaded group.
 *
 * @param {object} ctx tenant context, carrying the actor and their permissions
 * @param {{group: string, id: string, page?: number, limit?: number}} request
 * @returns {Promise<{children: object[], total: number}>}
 */
export async function groupChildren(ctx, { group, id: ownerId, page = 1, limit = 25 }) {
  const spec = GROUPS[group];

  /*
   * Unreachable through the route, which checks the same names against a Zod
   * enum before the handler runs. Kept because this table is the authority on
   * what a group is, and a service should not depend on having been called
   * through one particular door.
   */
  if (!spec) throw notFound('Node');

  /*
   * Permission before lookup, deliberately.
   *
   * A caller who cannot read classes at all is refused without a database read,
   * so they cannot use this endpoint to learn which class ids exist. It is a
   * 403 rather than a 404 because they named a *kind*, not a record — that
   * classes have students is not a secret, and answering 404 would leave the UI
   * unable to tell "you may not" from "it is gone".
   *
   * Naming a record in another tenant is the opposite case and answers 404,
   * which falls out of the scoped lookup inside each loader.
   */
  if (!may(ctx, ...spec.requires)) {
    throw forbidden('You do not have permission to open this part of the chart.');
  }

  // Returned, not awaited: there is nothing to do with the result here, and
  // the `require-await` warning is the lesser of the two lint complaints.
  return spec.load(ctx, ownerId, { page, limit });
}

export { searchChart };
export { NODE, GROUP };
export default { schoolChart, platformChart, groupChildren, searchChart, NODE, GROUP };
