import { useCallback } from 'react';
import { format } from 'date-fns';
import { CircleCheck, Users } from 'lucide-react';

import { announcements as announcementsApi } from '../../api/resources.js';
import { useRecord } from '../../hooks/useResource.js';
import {
  Badge,
  DescriptionItem,
  Drawer,
  ErrorState,
  LoadingState,
} from '../../components/ui/index.js';
import { roleLabel } from '../../constants/roles.js';
import {
  ANNOUNCEMENT_KIND_LABEL,
  ANNOUNCEMENT_KIND_TONE,
} from '../notifications/notificationLook.js';

/**
 * One announcement, as the office sees it.
 *
 * The list answers "how many have confirmed"; this answers "who has not",
 * which is the actionable half. Nobody chases the people who have already
 * read it, so the panel shows the outstanding names and not the done ones.
 */
export function AnnouncementDrawer({ publicId, onClose }) {
  const fetcher = useCallback((id) => announcementsApi.get(id), []);
  const { data, loading, error, reload } = useRecord(fetcher, publicId);

  return (
    <Drawer open onClose={onClose} title={data?.title ?? 'Announcement'} size="lg">
      {loading && <LoadingState label="Loading…" />}
      {error && <ErrorState error={error} onRetry={reload} />}

      {data && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={ANNOUNCEMENT_KIND_TONE[data.kind] ?? 'idle'}>
              {ANNOUNCEMENT_KIND_LABEL[data.kind] ?? data.kind}
            </Badge>
            <Badge tone={data.status === 'PUBLISHED' ? 'ok' : 'idle'}>
              {data.status === 'PUBLISHED' ? 'Published' : data.status === 'DRAFT' ? 'Draft' : 'Archived'}
            </Badge>
          </div>

          {/* `whitespace-pre-line`: the office wrote paragraphs, not markup. */}
          <p className="whitespace-pre-line text-sm text-gray-800 dark:text-gray-100">
            {data.body}
          </p>

          <dl className="grid gap-3 border-t border-gray-200 pt-4 sm:grid-cols-2 dark:border-gray-700">
            {/* `DescriptionItem` renders its children and shows an em dash
                for nothing at all, so a null is passed through rather than
                turned into a dash here. */}
            <DescriptionItem label="Written by">{data.authorName}</DescriptionItem>
            <DescriptionItem label="Published">
              {data.publishedAt ? format(new Date(data.publishedAt), 'd MMM yyyy, HH:mm') : null}
            </DescriptionItem>
            <DescriptionItem label="Reached">
              {data.status === 'DRAFT' ? null : `${data.recipientCount} people`}
            </DescriptionItem>
            <DescriptionItem label="About">
              {data.eventOn ? format(new Date(data.eventOn), 'EEEE d MMMM yyyy') : null}
            </DescriptionItem>
          </dl>

          {data.requiresAcknowledgement && data.status !== 'DRAFT' && (
            <section className="space-y-2 border-t border-gray-200 pt-4 dark:border-gray-700">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-gray-100">
                <Users className="size-4" aria-hidden="true" />
                Confirmations
              </h3>

              <Progress done={data.acknowledgedCount ?? 0} total={data.recipientCount} />

              {data.outstanding?.length ? (
                <>
                  <p className="pt-1 text-xs font-medium text-gray-500 dark:text-gray-400">
                    Still to confirm
                  </p>
                  <ul className="max-h-64 space-y-1 overflow-y-auto">
                    {data.outstanding.map((person, i) => (
                      <li
                        key={`${person.name}-${i}`}
                        className="flex items-baseline justify-between gap-3 rounded bg-gray-50 px-2.5 py-1.5 text-sm dark:bg-gray-700/40"
                      >
                        <span className="truncate text-gray-800 dark:text-gray-100">
                          {person.name || 'Unnamed account'}
                        </span>
                        <span className="shrink-0 text-xs text-gray-500 dark:text-gray-400">
                          {person.role ? roleLabel(person.role) : person.reason}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="flex items-center gap-1.5 pt-1 text-sm font-medium text-status-ok">
                  <CircleCheck className="size-4" aria-hidden="true" />
                  Everyone has confirmed.
                </p>
              )}
            </section>
          )}
        </div>
      )}
    </Drawer>
  );
}

function Progress({ done, total }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  const complete = total > 0 && done >= total;

  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-semibold tabular-nums text-gray-900 dark:text-gray-100">
          {done} of {total}
        </span>
        <span className="text-xs text-gray-500 dark:text-gray-400">{pct}%</span>
      </div>

      <div
        className="h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700"
        role="progressbar"
        aria-valuenow={done}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-label="Confirmations received"
      >
        <div
          className={complete ? 'h-full bg-status-ok' : 'h-full bg-status-warn'}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export default AnnouncementDrawer;
