import { useCallback, useEffect, useRef, useState } from 'react';
import { format, formatDistanceToNow } from 'date-fns';
import clsx from 'clsx';
import { Check, CircleCheck, Megaphone } from 'lucide-react';

import { announcements as announcementsApi } from '../../api/resources.js';
import { useRecord, useMutation } from '../../hooks/useResource.js';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../components/ui/index.js';
import {
  announcementIcon,
  ANNOUNCEMENT_KIND_LABEL,
  ANNOUNCEMENT_KIND_TONE,
} from './notificationLook.js';

/**
 * What the school has told me.
 *
 * Separate from the inbox beside it, and not a duplicate of it. A notification
 * is a nudge and is swept after ninety days; an announcement is a record of
 * something the school said, and the acknowledgement under it is a record of
 * my having read it. A parent asked in March to confirm they saw February's
 * notice needs the February notice to still be here.
 *
 * `focus` is a public id from a deep link — the bell links straight to an
 * announcement, and arriving at a list of twelve with no idea which one was
 * meant is a dead end.
 */
export function MyAnnouncements({ focus }) {
  const fetchMine = useCallback(() => announcementsApi.mine(), []);
  const { data, loading, error, reload } = useRecord(fetchMine, 'my-announcements');

  const acknowledge = useMutation((id) => announcementsApi.acknowledge(id));
  const focused = useRef(null);

  /* Scroll the deep-linked announcement into view once the list has rendered. */
  useEffect(() => {
    if (focus && focused.current) {
      focused.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [focus, data]);

  const [justAcknowledged, setJustAcknowledged] = useState(new Set());

  if (loading) return <LoadingState label="Loading announcements…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const items = data ?? [];

  if (items.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={Megaphone}
          title="Nothing from the school yet"
          description="Notices, events and holidays the school sends you will be kept here."
        />
      </Card>
    );
  }

  const confirm = async (announcement) => {
    setJustAcknowledged((current) => new Set(current).add(announcement.publicId));
    const result = await acknowledge.run(announcement.publicId);
    if (!result.ok) {
      setJustAcknowledged((current) => {
        const next = new Set(current);
        next.delete(announcement.publicId);
        return next;
      });
    }
  };

  /** Outstanding acknowledgements first: they are the ones that need an action. */
  const sorted = [...items].sort((a, b) => {
    const open = (x) => (x.requiresAcknowledgement && !x.acknowledgedAt ? 0 : 1);
    return open(a) - open(b);
  });

  return (
    <ul className="space-y-3">
      {sorted.map((announcement) => {
        const Icon = announcementIcon(announcement.kind);
        const acknowledged =
          Boolean(announcement.acknowledgedAt) || justAcknowledged.has(announcement.publicId);
        const needsAction = announcement.requiresAcknowledgement && !acknowledged;

        return (
          <li
            key={announcement.publicId}
            ref={announcement.publicId === focus ? focused : null}
          >
            <Card
              className={clsx(
                needsAction && 'ring-2 ring-status-warn/40',
                announcement.publicId === focus && 'ring-2 ring-brand-500',
              )}
            >
              <div className="space-y-3 p-4">
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-900/40 dark:text-brand-300">
                    <Icon className="size-4.5" aria-hidden="true" />
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                        {announcement.title}
                      </h3>
                      <Badge tone={ANNOUNCEMENT_KIND_TONE[announcement.kind] ?? 'idle'}>
                        {ANNOUNCEMENT_KIND_LABEL[announcement.kind] ?? 'Notice'}
                      </Badge>
                    </div>

                    <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                      {announcement.authorName ? `${announcement.authorName} · ` : ''}
                      {announcement.publishedAt
                        ? formatDistanceToNow(new Date(announcement.publishedAt), {
                            addSuffix: true,
                          })
                        : ''}
                      {announcement.reason ? ` · ${announcement.reason}` : ''}
                    </p>
                  </div>
                </div>

                {/* `whitespace-pre-line`: the office wrote paragraphs, not HTML. */}
                <p className="whitespace-pre-line text-sm text-gray-700 dark:text-gray-200">
                  {announcement.body}
                </p>

                {announcement.eventOn && (
                  <p className="text-xs font-medium text-gray-600 dark:text-gray-300">
                    When: {format(new Date(announcement.eventOn), 'EEEE d MMMM yyyy')}
                  </p>
                )}

                {announcement.requiresAcknowledgement && (
                  <div className="flex flex-wrap items-center gap-3 border-t border-gray-100 pt-3 dark:border-gray-700">
                    {acknowledged ? (
                      <p className="flex items-center gap-1.5 text-sm font-medium text-status-ok">
                        <CircleCheck className="size-4" aria-hidden="true" />
                        You have confirmed this
                      </p>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          icon={Check}
                          loading={acknowledge.loading}
                          onClick={() => confirm(announcement)}
                        >
                          I have read this
                        </Button>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          The school is asking everyone to confirm
                          {announcement.acknowledgeBy
                            ? ` by ${format(new Date(announcement.acknowledgeBy), 'd MMMM')}`
                            : ''}
                          .
                        </p>
                      </>
                    )}
                  </div>
                )}
              </div>
            </Card>
          </li>
        );
      })}
    </ul>
  );
}

export default MyAnnouncements;
