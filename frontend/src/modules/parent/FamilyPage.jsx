import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Bus as BusIcon, MapPin, School } from 'lucide-react';

import { family } from '../../api/resources.js';
import { useRecord } from '../../hooks/useResource.js';
import {
  Badge,
  Card,
  CardBody,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from '../../components/ui/index.js';

/**
 * A parent's children.
 *
 * The first screen a guardian opens, twice a day, to answer one question: where
 * is my child. So each card leads with the answer — the boarding state in
 * words — and everything else is secondary.
 *
 * It asks for no identifier. The endpoint returns the signed-in parent's own
 * children, so there is no id to get wrong and nothing to enumerate.
 */
export function FamilyPage() {
  const fetchChildren = useCallback(() => family.children(), []);
  const { data: children, loading, error, reload } = useRecord(fetchChildren, 'me');

  if (loading) return <LoadingState label="Loading your children…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  if (!children?.length) {
    return (
      <EmptyState
        icon={School}
        title="No children linked yet"
        description="Your school has not linked any children to this account. Contact the school office and they can add them."
      />
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="My children"
        description={children.length === 1 ? "Today's transport" : `${children.length} children`}
      />

      <ul className="space-y-3">
        {children.map((child) => (
          <ChildCard key={child._id} child={child} />
        ))}
      </ul>
    </div>
  );
}

function ChildCard({ child }) {
  // A temporary assignment supersedes the permanent one — a replacement bus
  // after a breakdown. `effectiveAssignmentsFor` puts it first.
  const assignment = child.assignments?.[0];
  const isTemporary = assignment?.kind === 'TEMPORARY';

  return (
    <li>
      <Card>
        <CardBody className="space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-lg font-semibold text-gray-900 dark:text-gray-100">
                {child.firstName} {child.lastName}
              </p>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {child.classId?.name
                  ? `Class ${child.classId.name}`
                  : child.admissionNumber}
              </p>
            </div>
            {!child.usesTransport && <Badge>Not travelling</Badge>}
          </div>

          {!assignment ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              No bus has been assigned yet. The school office arranges this.
            </p>
          ) : (
            <>
              {isTemporary && (
                <div className="rounded-lg bg-status-warn-bg px-3 py-2 text-sm text-amber-900 ring-1 ring-inset ring-amber-200">
                  Travelling on a replacement bus today.
                </div>
              )}

              <dl className="space-y-2 text-sm">
                <div className="flex items-center gap-2">
                  <BusIcon className="size-4 shrink-0 text-gray-400 dark:text-gray-500" aria-hidden="true" />
                  <dt className="sr-only">Bus</dt>
                  <dd className="font-medium text-gray-900 dark:text-gray-100">
                    {assignment.busId?.fleetNumber ?? 'Assigned bus'}
                  </dd>
                </div>

                <div className="flex items-center gap-2">
                  <MapPin className="size-4 shrink-0 text-gray-400 dark:text-gray-500" aria-hidden="true" />
                  <dt className="sr-only">Stop</dt>
                  <dd className="text-gray-700 dark:text-gray-300">
                    {assignment.pickupStopId?.name ?? 'Your stop'}
                  </dd>
                </div>
              </dl>

              <Link
                to={`/family/track?child=${child.publicId}`}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-brand-700 px-4 text-sm font-medium text-white transition-colors hover:bg-brand-800"
              >
                <BusIcon className="size-4" aria-hidden="true" />
                Track the bus
              </Link>
            </>
          )}
        </CardBody>
      </Card>
    </li>
  );
}

export default FamilyPage;
