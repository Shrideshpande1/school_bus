import { useCallback } from 'react';
import { format } from 'date-fns';
import { Users } from 'lucide-react';

import { crewMessages as crewMessagesApi } from '../../api/resources.js';
import { useRecord } from '../../hooks/useResource.js';
import { Badge, Card, CardBody, CardHeader } from '../../components/ui/index.js';

/**
 * What the crew told people about this run (`CA-08`).
 *
 * On the trip's own screen rather than a list of its own, because this is the
 * screen a school opens when a parent rings to ask what happened on Tuesday —
 * and "we did tell you at 07:52, and here is what we said" is the answer to
 * half of those calls.
 *
 * Shown as a record, not a conversation. The crew cannot be replied to here;
 * a parent's reply comes back as a query (`PA-09`), which is what keeps the
 * channel one-way and approved.
 */
const AUDIENCE_LABEL = {
  TRIP_PARENTS: 'parents',
  CLASS_TEACHERS: 'class teachers',
  OFFICE: 'the office',
};

export function TripMessages({ tripId }) {
  const fetcher = useCallback(() => crewMessagesApi.forTrip(tripId), [tripId]);
  const { data, loading, error } = useRecord(fetcher, tripId);

  // Quiet on both: a run with nothing said is the normal case, and a failure
  // here must not take the audit trail beside it down with it.
  if (loading || error) return null;

  const messages = data ?? [];
  if (messages.length === 0) return null;

  return (
    <Card>
      <CardHeader
        title="What the crew told people"
        description="Sent from the bus through the school, never from a personal number"
      />

      <CardBody>
        <ul className="space-y-2">
          {messages.map((message) => {
            const reached = Object.entries(message.reach ?? {})
              .filter(([, count]) => count > 0)
              .map(([audience, count]) => `${count} ${AUDIENCE_LABEL[audience] ?? audience}`)
              .join(', ');

            return (
              <li
                key={message.publicId}
                className="rounded border border-gray-200 px-3 py-2 dark:border-gray-700"
              >
                <div className="flex flex-wrap items-baseline gap-2">
                  <p className="text-sm font-medium text-gray-900 dark:text-gray-100">
                    {message.title}
                  </p>
                  <span className="text-xs tabular-nums text-gray-500 dark:text-gray-400">
                    {message.sentAt ? format(new Date(message.sentAt), 'HH:mm') : ''}
                  </span>
                  {message.sentByName && (
                    <Badge tone="idle">{message.sentByName}</Badge>
                  )}
                </div>

                <p className="mt-0.5 text-sm text-gray-700 dark:text-gray-200">{message.body}</p>

                {reached && (
                  <p className="mt-1 flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
                    <Users className="size-3.5 shrink-0" aria-hidden="true" />
                    Reached {reached}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </CardBody>
    </Card>
  );
}

export default TripMessages;
