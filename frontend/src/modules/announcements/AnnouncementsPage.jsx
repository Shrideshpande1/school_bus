import { useCallback, useState } from 'react';
import { useDispatch } from 'react-redux';
import { format, formatDistanceToNow } from 'date-fns';
import { Archive, Eye, Megaphone, Plus, Send, Users } from 'lucide-react';

import { announcements as announcementsApi } from '../../api/resources.js';
import { useList, useMutation } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { addToast } from '../../store/uiSlice.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  ActionIcon,
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  NameCell,
} from '../../components/ui/index.js';
import { ComposeDrawer } from './ComposeDrawer.jsx';
import { AnnouncementDrawer } from './AnnouncementDrawer.jsx';
import { ANNOUNCEMENT_KIND_LABEL, ANNOUNCEMENT_KIND_TONE } from '../notifications/notificationLook.js';

/**
 * Announcements — the office's side.
 *
 * `docs/WORKFLOWS.md §9`, which had nothing behind it: the product could
 * notify a parent that a bus had arrived and had no way for a person to say
 * anything at all.
 *
 * The column that justifies the screen is "confirmed". An office that tells
 * 300 families about a dress code needs to know who has actually read it, and
 * a list that made you open each row to find out would not be used.
 */
const STATUS_TONE = { DRAFT: 'idle', PUBLISHED: 'ok', ARCHIVED: 'idle' };
const STATUS_LABEL = { DRAFT: 'Draft', PUBLISHED: 'Published', ARCHIVED: 'Archived' };

export function AnnouncementsPage() {
  const dispatch = useDispatch();
  const { can } = usePermission();

  const [status, setStatus] = useState('');
  const [composing, setComposing] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [publishing, setPublishing] = useState(null);

  const fetcher = useCallback(
    (query) => announcementsApi.list({ ...query, status: status || undefined }),
    [status],
  );

  const { items, meta, loading, error, isEmpty, setPage, reload } = useList(fetcher);

  const publish = useMutation((id) => announcementsApi.publish(id));
  const archive = useMutation((id) => announcementsApi.archive(id));

  const confirmPublish = async () => {
    const result = await publish.run(publishing.publicId);
    setPublishing(null);

    dispatch(
      addToast(
        result.ok
          ? {
              tone: 'success',
              title: 'Published',
              message: `Sent to ${result.data.recipientCount} ${
                result.data.recipientCount === 1 ? 'person' : 'people'
              }.`,
            }
          : { tone: 'error', title: 'Could not publish', message: result.error.message },
      ),
    );

    if (result.ok) reload();
  };

  const columns = [
    {
      key: 'title',
      header: 'Announcement',
      render: (a) => <NameCell title={a.title} subtitle={a.authorName} />,
    },
    {
      key: 'kind',
      header: 'Kind',
      render: (a) => (
        <Badge tone={ANNOUNCEMENT_KIND_TONE[a.kind] ?? 'idle'}>
          {ANNOUNCEMENT_KIND_LABEL[a.kind] ?? a.kind}
        </Badge>
      ),
    },
    {
      key: 'audience',
      header: 'Audience',
      render: (a) => (
        <span className="text-sm text-gray-600 dark:text-gray-300">{audienceLabel(a.audience)}</span>
      ),
    },
    {
      key: 'reach',
      header: 'Reached',
      align: 'right',
      render: (a) =>
        a.status === 'DRAFT' ? (
          <span className="text-sm text-gray-400 dark:text-gray-500">—</span>
        ) : (
          <span className="tabular-nums text-sm text-gray-800 dark:text-gray-200">
            {a.recipientCount}
          </span>
        ),
    },
    {
      key: 'confirmed',
      header: 'Confirmed',
      align: 'right',
      render: (a) => {
        if (!a.requiresAcknowledgement) {
          return (
            <span className="text-xs text-gray-400 dark:text-gray-500">Not asked</span>
          );
        }
        if (a.status === 'DRAFT') {
          return <span className="text-sm text-gray-400 dark:text-gray-500">—</span>;
        }

        const done = a.acknowledgedCount ?? 0;
        const all = done >= a.recipientCount && a.recipientCount > 0;

        return (
          <span
            className={`tabular-nums text-sm font-medium ${
              all ? 'text-status-ok' : 'text-status-warn'
            }`}
          >
            {done} of {a.recipientCount}
          </span>
        );
      },
    },
    {
      key: 'when',
      header: 'When',
      render: (a) => (
        <span
          className="whitespace-nowrap text-sm text-gray-600 dark:text-gray-300"
          title={format(new Date(a.publishedAt ?? a.createdAt), 'd MMM yyyy, HH:mm')}
        >
          {formatDistanceToNow(new Date(a.publishedAt ?? a.createdAt), { addSuffix: true })}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (a) => <Badge tone={STATUS_TONE[a.status]}>{STATUS_LABEL[a.status]}</Badge>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      hideOnMobile: true,
      render: (a) => (
        <div className="flex items-center justify-end gap-1">
          <ActionIcon
            intent="view"
            icon={Eye}
            label={`Open ${a.title}`}
            onClick={() => setViewing(a.publicId)}
          />
          {a.status === 'DRAFT' && can(P.ANNOUNCEMENT_PUBLISH) && (
            <ActionIcon
              intent="approve"
              icon={Send}
              label={`Publish ${a.title}`}
              onClick={() => setPublishing(a)}
            />
          )}
          {a.status === 'PUBLISHED' && can(P.ANNOUNCEMENT_UPDATE) && (
            <ActionIcon
              intent="flag"
              icon={Archive}
              label={`Archive ${a.title}`}
              onClick={async () => {
                await archive.run(a.publicId);
                reload();
              }}
            />
          )}
        </div>
      ),
    },
  ];

  const summary = meta?.total
    ? [
        {
          label: 'Drafts',
          value: items.filter((a) => a.status === 'DRAFT').length,
          tone: 'idle',
          icon: Megaphone,
        },
        {
          label: 'Published',
          value: items.filter((a) => a.status === 'PUBLISHED').length,
          tone: 'ok',
          icon: Send,
        },
        {
          label: 'Awaiting confirmation',
          value: items.filter(
            (a) =>
              a.status === 'PUBLISHED' &&
              a.requiresAcknowledgement &&
              (a.acknowledgedCount ?? 0) < a.recipientCount,
          ).length,
          tone: 'warn',
          icon: Users,
        },
      ]
    : undefined;

  return (
    <div className="space-y-3">
      <DataTable
        columns={columns}
        items={items}
        meta={meta}
        loading={loading}
        error={error}
        isEmpty={isEmpty}
        onPage={setPage}
        onRetry={reload}
        onRefresh={reload}
        refreshing={loading}
        summary={summary}
        emptyTitle="No announcements yet"
        emptyDescription="Tell parents about an event, a holiday or a change to transport — and ask them to confirm they have read it."
        toolbar={
          can(P.ANNOUNCEMENT_CREATE) && (
            <Button size="sm" icon={Plus} onClick={() => setComposing({})}>
              Write one
            </Button>
          )
        }
        filters={[
          {
            key: 'status',
            label: 'Status',
            value: status,
            defaultValue: '',
            onChange: setStatus,
            options: [
              { value: '', label: 'All' },
              { value: 'DRAFT', label: 'Drafts' },
              { value: 'PUBLISHED', label: 'Published' },
              { value: 'ARCHIVED', label: 'Archived' },
            ],
          },
        ]}
      />

      {composing && (
        <ComposeDrawer
          onClose={() => setComposing(null)}
          onSaved={() => {
            setComposing(null);
            reload();
          }}
        />
      )}

      {viewing && (
        <AnnouncementDrawer
          publicId={viewing}
          onClose={() => setViewing(null)}
          onChanged={reload}
        />
      )}

      {publishing && (
        <ConfirmDialog
          open
          title="Publish this announcement?"
          /*
           * Publication is the irreversible step — it writes a receipt for
           * every recipient and puts the message in their inbox — and the
           * wording cannot be edited afterwards. Worth one dialog.
           */
          message={`“${publishing.title}” will be sent to everyone it is addressed to, and cannot be edited afterwards.`}
          confirmLabel="Publish"
          loading={publish.loading}
          onConfirm={confirmPublish}
          onCancel={() => setPublishing(null)}
        />
      )}
    </div>
  );
}

/** "All parents", "2 classes, 1 bus" — the rule, not the count it resolves to. */
function audienceLabel(audience = {}) {
  const parts = [];

  const GROUPS = {
    EVERYONE: 'Everyone',
    PARENTS: 'All parents',
    TEACHERS: 'All teachers',
    CREW: 'Drivers and caretakers',
    STAFF: 'School office',
  };

  for (const group of audience.groups ?? []) parts.push(GROUPS[group] ?? group);

  const classes = audience.classIds?.length ?? 0;
  const buses = audience.busIds?.length ?? 0;
  if (classes) parts.push(classes === 1 ? '1 class' : `${classes} classes`);
  if (buses) parts.push(buses === 1 ? '1 bus' : `${buses} buses`);

  return parts.length ? parts.join(' · ') : 'Nobody yet';
}

export default AnnouncementsPage;
