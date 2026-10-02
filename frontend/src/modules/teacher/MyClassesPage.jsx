import { useCallback, useState } from 'react';
import { Bus as BusIcon, GraduationCap, Users } from 'lucide-react';

import { teaching as teachingApi } from '../../api/resources.js';
import { useRecord } from '../../hooks/useResource.js';
import { useAuth } from '../../hooks/useAuth.js';
import {
  Badge,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  Tabs,
} from '../../components/ui/index.js';

/**
 * A teacher's own classes, and how their children get to school.
 *
 * Until now a teacher signed in and landed on the operations dashboard, which
 * needs `trip.view` — a permission they do not hold — so they met a 403 and had
 * nowhere else to go. This is the screen that was missing.
 *
 * What it answers is the question a class teacher actually has: *which of my
 * children travel, and on what*. A class is not a travel unit — the children in
 * one are spread across several buses and stops — so this is the only place
 * that mapping is visible. It is read-only by design: a teacher holds
 * `class.view`, `student.view` and `manifest.view`, and nothing that writes.
 */
export function MyClassesPage() {
  const { user } = useAuth();
  const fetcher = useCallback(() => teachingApi.myClasses(), []);
  const { data, loading, error, reload } = useRecord(fetcher, 'my-classes');
  const [active, setActive] = useState(null);

  if (loading) return <LoadingState label="Loading your classes…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const classes = data?.classes ?? [];

  if (classes.length === 0) {
    return (
      <div className="space-y-6">
        <PageHeader title="My classes" description={user?.school?.name} />
        <Card>
          <EmptyState
            icon={GraduationCap}
            title="No classes assigned to you yet"
            description="Once the school office lists you as the teacher for a class, it will appear here with each child's transport."
          />
        </Card>
      </div>
    );
  }

  const tabs = classes.map((klass) => ({
    value: String(klass._id),
    label: klass.name,
    count: klass.students.length,
  }));

  const current = classes.find((k) => String(k._id) === active) ?? classes[0];
  const travelling = current.students.filter((s) => s.usesTransport);

  return (
    <div className="space-y-6">
      <PageHeader
        title="My classes"
        description={`${classes.length} class${classes.length === 1 ? '' : 'es'} · ${user?.school?.name ?? ''}`}
      />

      {classes.length > 1 && (
        <Tabs
          tabs={tabs}
          value={String(current._id)}
          onChange={setActive}
          label="Your classes"
          panelId="class-panel"
        />
      )}

      <div id="class-panel" role="tabpanel" tabIndex={-1}>
        <Card>
          <CardHeader
            title={current.name}
            action={
              <span className="text-sm text-gray-500 dark:text-gray-400">
                {travelling.length} of {current.students.length} use transport
              </span>
            }
          />
          <CardBody className="p-0">
            {current.students.length === 0 ? (
              <EmptyState icon={Users} title="No students in this class yet" />
            ) : (
              <ul className="divide-y divide-gray-100 dark:divide-gray-700">
                {current.students.map((student) => (
                  <StudentRow key={student._id} student={student} />
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

/**
 * One child, and the bus they are on today.
 *
 * A child with no transport is shown plainly rather than hidden — "walks to
 * school" is an answer to the question, and leaving them out would make the
 * class list disagree with the register.
 */
function StudentRow({ student }) {
  const assignment = student.assignments?.[0];

  /*
   * Stacked on a phone, side by side from `sm` up. Laying them out in one row
   * at every width squeezed the name column until every child read "Ta…",
   * which makes a class list useless on the device a teacher actually holds.
   */
  return (
    <li className="px-4 py-3 sm:flex sm:items-center sm:gap-3">
      <div className="min-w-0 sm:flex-1">
        <p className="font-medium text-gray-900 dark:text-gray-100">
          {`${student.firstName} ${student.lastName ?? ''}`.trim()}
        </p>
        <p className="truncate text-xs text-gray-500 dark:text-gray-400">{student.admissionNumber}</p>
      </div>

      <div className="mt-1.5 flex flex-wrap items-center gap-2 sm:mt-0 sm:shrink-0 sm:justify-end">
        {!student.usesTransport ? (
          <Badge tone="idle">Does not use transport</Badge>
        ) : assignment ? (
          <>
            <Badge tone="info">
              <BusIcon className="mr-1 size-3" aria-hidden="true" />
              {assignment.busId?.fleetNumber ?? 'Bus'}
            </Badge>
            {assignment.routeId?.name && (
              <span className="text-xs text-gray-500 dark:text-gray-400">{assignment.routeId.name}</span>
            )}
            {assignment.kind === 'TEMPORARY' && <Badge tone="warn">Temporary</Badge>}
          </>
        ) : (
          /* Uses transport but has no active assignment — the office needs to know. */
          <Badge tone="warn" dot>
            No bus assigned
          </Badge>
        )}
      </div>
    </li>
  );
}

export default MyClassesPage;
