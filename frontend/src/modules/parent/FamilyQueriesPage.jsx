import { useCallback, useState } from 'react';
import { format } from 'date-fns';
import { MessageSquarePlus, Plus } from 'lucide-react';

import { complaints as complaintsApi } from '../../api/resources.js';
import { useRecord } from '../../hooks/useResource.js';
import {
  Badge,
  Button,
  Card,
  CardBody,
  Drawer,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../components/ui/index.js';
import { ComplaintThread } from '../complaints/ComplaintThread.jsx';
import { RaiseQueryDrawer } from '../complaints/RaiseQueryDrawer.jsx';
import {
  categoryIcon,
  CATEGORY_LABEL,
  KIND_LABEL,
  STATUS_LABEL,
  STATUS_TONE,
} from '../complaints/complaintLook.js';

/**
 * A parent's own queries and complaints (`PA-09`).
 *
 * The list is theirs and only theirs — the server narrows it, so this screen
 * never has to filter and never has the chance to filter wrongly.
 *
 * Status is shown in the school's words rather than the enum's: a parent
 * reading "ACKNOWLEDGED" learns less than one reading "Acknowledged", and
 * "INVESTIGATING" is "Looking into it", which is what it means to them.
 */
export function FamilyQueriesPage() {
  const [raising, setRaising] = useState(false);
  const [open, setOpen] = useState(null);

  const fetcher = useCallback(() => complaintsApi.list(), []);
  const { data, loading, error, reload } = useRecord(fetcher, 'my-complaints');

  // Only the first load blanks the screen; a refresh behind the open thread
  // must not unmount it mid-conversation. See the note in `ComplaintsPage`.
  if (loading && !data) return <LoadingState label="Loading your messages…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const items = data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-gray-500 dark:text-gray-400">
          {items.length === 0
            ? 'Nothing raised yet.'
            : `${items.length} ${items.length === 1 ? 'thread' : 'threads'}.`}
        </p>
        <Button size="sm" icon={Plus} onClick={() => setRaising(true)}>
          Raise something
        </Button>
      </div>

      {items.length === 0 ? (
        <Card>
          <EmptyState
            icon={MessageSquarePlus}
            title="Nothing raised yet"
            description="A question about a route, a bus that did not come, anything about your child's journey. The school is told straight away and you will see their reply here."
          />
        </Card>
      ) : (
        <ul className="space-y-2">
          {items.map((complaint) => {
            const Icon = categoryIcon(complaint.category);
            const replies = complaint.messages?.length ?? 0;

            return (
              <li key={complaint.publicId}>
                <Card>
                  <CardBody className="p-0">
                    <button
                      type="button"
                      onClick={() => setOpen(complaint)}
                      className="flex w-full items-start gap-3 p-3 text-left transition-colors hover:bg-gray-50 dark:hover:bg-gray-700/40"
                    >
                      <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-900/40 dark:text-brand-300">
                        <Icon className="size-4" aria-hidden="true" />
                      </span>

                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                            {complaint.subject}
                          </span>
                          <Badge tone={STATUS_TONE[complaint.status] ?? 'idle'}>
                            {STATUS_LABEL[complaint.status] ?? complaint.status}
                          </Badge>
                        </span>

                        <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">
                          {KIND_LABEL[complaint.kind] ?? 'Query'} ·{' '}
                          {CATEGORY_LABEL[complaint.category] ?? complaint.category}
                          {complaint.raisedAt
                            ? ` · ${format(new Date(complaint.raisedAt), 'd MMM yyyy')}`
                            : ''}
                          {replies > 0
                            ? ` · ${replies} ${replies === 1 ? 'reply' : 'replies'}`
                            : ''}
                        </span>
                      </span>
                    </button>
                  </CardBody>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      {raising && (
        <RaiseQueryDrawer
          onClose={() => setRaising(false)}
          onRaised={() => {
            setRaising(false);
            reload();
          }}
        />
      )}

      {open && (
        <Drawer
          open
          onClose={() => setOpen(null)}
          title={open.subject}
          description="Your message and the school's reply"
          size="lg"
        >
          <ComplaintThread
            complaint={open}
            onChanged={(updated) => {
              setOpen(updated);
              reload();
            }}
          />
        </Drawer>
      )}
    </div>
  );
}

export default FamilyQueriesPage;
