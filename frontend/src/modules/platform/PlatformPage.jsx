import { useCallback, useMemo, useState } from 'react';
import { format, formatDistanceToNow } from 'date-fns';
import { AlertTriangle, Bus as BusIcon, Building2, Pencil, Plus, ShieldAlert, Users } from 'lucide-react';

import { platform as platformApi } from '../../api/resources.js';
import { useList, useRecord, useMutation, useDebounced } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { SchoolFormModal } from './SchoolFormModal.jsx';
import { TemporaryPasswordDialog } from '../accounts/TemporaryPasswordDialog.jsx';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  DataTable,
  DescriptionItem,
  ErrorState,
  IdCell,
  LoadingState,
  Drawer,
  NameCell,
  PageHeader,
  RowActions,
  Select,
  StatCard,
  StatusBadge,
  Tabs,
  Textarea,
} from '../../components/ui/index.js';

/**
 * The platform plane.
 *
 * What a system administrator operating this product across many schools
 * needs: which tenants exist and whether they are being used, what broke, and
 * what someone tried that they should not have. It is a different job from
 * running a school's transport, which is why it is a different screen rather
 * than more cards on the operations dashboard.
 *
 * Nothing here is tenant-scoped. That is the point of the screen and it is why
 * every request behind it needs `platform.cross_tenant` on top of the
 * permission for the thing being read.
 */

const PANEL_ID = 'platform-panel';

const SEVERITY_TONE = { CRITICAL: 'danger', HIGH: 'danger', MEDIUM: 'warn', LOW: 'idle' };

const WINDOWS = [
  { value: '24', label: 'Last 24 hours' },
  { value: '168', label: 'Last 7 days' },
  { value: '720', label: 'Last 30 days' },
  { value: '', label: 'All time' },
];

export function PlatformPage() {
  const { can } = usePermission();

  const tabs = useMemo(
    () =>
      [
        { value: 'overview', label: 'Overview', permission: P.PLATFORM_ANALYTICS_VIEW },
        { value: 'schools', label: 'Schools', permission: P.SCHOOL_VIEW },
        { value: 'errors', label: 'Errors', permission: P.ERROR_LOGS_VIEW },
        { value: 'security', label: 'Security', permission: P.SECURITY_LOGS_VIEW },
        { value: 'audit', label: 'Audit trail', permission: P.AUDIT_VIEW },
      ].filter((tab) => can(tab.permission)),
    [can],
  );

  const [tab, setTab] = useState(() => tabs[0]?.value);
  const active = tabs.some((t) => t.value === tab) ? tab : tabs[0]?.value;

  if (!active) {
    return <PageHeader title="Platform" description="You do not have platform access." />;
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Platform" description="Every school on this installation" />

      <Tabs tabs={tabs} value={active} onChange={setTab} label="Platform sections" panelId={PANEL_ID} />

      <div id={PANEL_ID} role="tabpanel" aria-labelledby={`tab-${active}`} tabIndex={-1}>
        {active === 'overview' && <OverviewTab />}
        {active === 'schools' && <SchoolsTab />}
        {active === 'errors' && <ErrorsTab />}
        {active === 'security' && <SecurityTab />}
        {active === 'audit' && <AuditTab />}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Overview                                                                   */
/* -------------------------------------------------------------------------- */

function OverviewTab() {
  const fetcher = useCallback(() => platformApi.summary(), []);
  const { data, loading, error, reload } = useRecord(fetcher, 'platform');

  if (loading) return <LoadingState label="Loading the platform summary…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return null;

  const { schools, usage, health } = data;

  // Security events come back as a tally keyed by event name; the ones worth
  // surfacing up here are the ones that mean someone reached for another tenant.
  const crossTenant = health.securityEventsLast24h?.CROSS_TENANT_ATTEMPT ?? 0;
  const refreshReuse = health.securityEventsLast24h?.REFRESH_REUSE_DETECTED ?? 0;

  return (
    <div className="space-y-4">
      {health.unresolvedSeriousErrors > 0 && (
        <Alert
          variant="error"
          title={`${health.unresolvedSeriousErrors} unresolved high or critical error(s)`}
        >
          Each one is an operator's to triage — nothing clears them automatically.
        </Alert>
      )}

      {refreshReuse > 0 && (
        <Alert variant="error" title={`${refreshReuse} refresh-token replay(s) in the last 24 hours`}>
          Each one revoked a whole token family. Worth confirming it was a client bug and not theft.
        </Alert>
      )}

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-300">Tenants</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Schools" value={schools.total} icon={Building2} />
          <StatCard label="Active" value={schools.active} tone="ok" />
          <StatCard label="Trial" value={schools.trial} tone="info" />
          <StatCard
            label="Suspended"
            value={schools.suspended}
            tone={schools.suspended > 0 ? 'warn' : 'idle'}
          />
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-300">Usage</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Users" value={usage.users} icon={Users} />
          <StatCard label="Students" value={usage.students} />
          <StatCard label="Buses" value={usage.buses} icon={BusIcon} />
          <StatCard
            label="Trips today"
            value={usage.tripsToday}
            hint={`${usage.activeTrips} running now`}
          />
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-300">Last 24 hours</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            label="Open emergencies"
            value={health.openEmergencies}
            tone={health.openEmergencies > 0 ? 'danger' : 'idle'}
            icon={ShieldAlert}
          />
          <StatCard
            label="Critical errors"
            value={health.errorsLast24h?.CRITICAL ?? 0}
            tone={(health.errorsLast24h?.CRITICAL ?? 0) > 0 ? 'danger' : 'idle'}
            icon={AlertTriangle}
          />
          <StatCard label="High errors" value={health.errorsLast24h?.HIGH ?? 0} tone="warn" />
          <StatCard
            label="Cross-tenant attempts"
            value={crossTenant}
            tone={crossTenant > 0 ? 'warn' : 'idle'}
            hint="Authorized platform access is counted here too"
          />
        </div>
      </section>

      <Card>
        <CardHeader title="Accounts by role" />
        <CardBody>
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            {Object.entries(usage.usersByRole ?? {})
              .sort(([, a], [, b]) => b - a)
              .map(([role, count]) => (
                <DescriptionItem key={role} label={role.replace(/_/g, ' ')}>
                  {count}
                </DescriptionItem>
              ))}
          </dl>
        </CardBody>
      </Card>

      <p className="text-xs text-gray-400 dark:text-gray-500">
        Generated {formatDistanceToNow(new Date(data.generatedAt), { addSuffix: true })}.
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Schools                                                                    */
/* -------------------------------------------------------------------------- */

function SchoolsTab() {
  const { can } = usePermission();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [changing, setChanging] = useState(null);
  const [editing, setEditing] = useState(null);
  const [issued, setIssued] = useState(null);
  const debouncedSearch = useDebounced(search);

  const fetcher = useCallback(
    (query) => platformApi.schools({ ...query, q: debouncedSearch, status: status || undefined }),
    [debouncedSearch, status],
  );
  const { items, meta, loading, error, isEmpty, setPage, setFilter, query, reload } =
    useList(fetcher);

  const columns = [
    {
      key: 'name',
      header: 'School',
      render: (s) => <NameCell title={s.name} subtitle={s.city ?? s.slug} />,
    },
    {
      key: 'usage',
      header: 'Usage',
      render: (s) => (
        <span className="text-sm text-gray-600 dark:text-gray-300 tabular-nums">
          {s.students} students · {s.buses} buses · {s.users} users
        </span>
      ),
    },
    {
      key: 'since',
      header: 'Joined',
      hideOnMobile: true,
      render: (s) => (
        <span className="text-gray-700 dark:text-gray-300">{format(new Date(s.createdAt), 'MMM yyyy')}</span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (s) => (
        <div className="space-y-1">
          <StatusBadge status={s.status} />
          {s.suspendedReason && (
            <p className="max-w-[18rem] truncate text-xs text-gray-500 dark:text-gray-400" title={s.suspendedReason}>
              {s.suspendedReason}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      hideOnMobile: true,
      render: (s) =>
        (
          <RowActions>
            {can(P.SCHOOL_UPDATE) && (
              <Button
                variant="ghost"
                size="sm"
                icon={Pencil}
                aria-label={`Edit ${s.name}`}
                onClick={() => setEditing(s)}
              >
                Edit
              </Button>
            )}
            {can(P.SCHOOL_SUSPEND) && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Change the status of ${s.name}`}
                onClick={() => setChanging(s)}
              >
                Status
              </Button>
            )}
          </RowActions>
        ),
    },
  ];

  const addButton = can(P.SCHOOL_CREATE) && (
    <Button icon={Plus} onClick={() => setEditing({})}>
      Add school
    </Button>
  );

  return (
    <div className="space-y-4">
      <div className="flex justify-end">{addButton}</div>

      <DataTable
        columns={columns}
        items={items}
        meta={meta}
        loading={loading}
        error={error}
        isEmpty={isEmpty}
        onPage={setPage}
        sort={query.sort}
        onSort={(next) => setFilter({ sort: next })}
        onRefresh={reload}
        refreshing={loading}
        onRetry={reload}
        onSearch={setSearch}
        searchValue={search}
        searchPlaceholder="Search schools"
        emptyTitle="No schools match"
        emptyDescription="Every tenant on this installation is listed here."
        emptyAction={addButton}
        toolbar={
          <Select
            aria-label="Filter by status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            options={[
              { value: '', label: 'Any status' },
              { value: 'ACTIVE', label: 'Active' },
              { value: 'TRIAL', label: 'Trial' },
              { value: 'SUSPENDED', label: 'Suspended' },
              { value: 'CANCELLED', label: 'Cancelled' },
            ]}
          />
        }
      />

      {changing && (
        <SchoolStatusModal
          school={changing}
          onClose={() => setChanging(null)}
          onSaved={() => {
            setChanging(null);
            reload();
          }}
        />
      )}

      {editing && (
        <SchoolFormModal
          school={editing._id ? editing : null}
          onClose={() => setEditing(null)}
          onCreated={(data) => {
            setEditing(null);
            setIssued(data);
            reload();
          }}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}

      {issued && (
        <TemporaryPasswordDialog
          title={`${issued.school.name} created`}
          name={issued.administrator.fullName}
          email={issued.administrator.email}
          password={issued.temporaryPassword}
          onClose={() => setIssued(null)}
        />
      )}
    </div>
  );
}

/**
 * Suspension is the sharpest control in this product.
 *
 * It is what stops a tenant that has not paid — and it is also what stops that
 * school's parents seeing where their children are. The modal says so, and the
 * reason is required rather than optional, because the record of why has to be
 * made at the moment it is done.
 */
function SchoolStatusModal({ school, onClose, onSaved }) {
  const [status, setStatus] = useState(school.status);
  const [reason, setReason] = useState('');

  const save = useMutation(() =>
    platformApi.setSchoolStatus(school._id, { status, ...(reason ? { reason } : {}) }),
  );

  const suspending = status === 'SUSPENDED';
  const blocked = suspending && reason.trim().length === 0;

  const submit = async () => {
    const result = await save.run();
    if (result.ok) onSaved();
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={`${school.name} — status`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.loading}>
            Cancel
          </Button>
          <Button
            variant={suspending ? 'danger' : 'primary'}
            onClick={submit}
            loading={save.loading}
            disabled={blocked}
          >
            {suspending ? 'Suspend school' : 'Save status'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {save.error && (
          <Alert variant="error" correlationId={save.error.correlationId}>
            {save.error.message}
          </Alert>
        )}

        <Select
          label="Status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          options={[
            { value: 'ACTIVE', label: 'Active' },
            { value: 'TRIAL', label: 'Trial' },
            { value: 'SUSPENDED', label: 'Suspended' },
            { value: 'CANCELLED', label: 'Cancelled' },
          ]}
        />

        {suspending && (
          <Alert variant="warning" title="This school's parents will lose live tracking">
            Suspension stops the tenant. Children already on a bus stay on the manifest, but nobody at
            the school can watch them.
          </Alert>
        )}

        <Textarea
          label="Reason"
          required={suspending}
          hint={suspending ? 'Recorded on the school and in the audit trail.' : 'Optional.'}
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
    </Drawer>
  );
}

/* -------------------------------------------------------------------------- */
/* Errors                                                                     */
/* -------------------------------------------------------------------------- */

function ErrorsTab() {
  const [severity, setSeverity] = useState('');
  const [resolved, setResolved] = useState('false');
  const [sinceHours, setSinceHours] = useState('168');
  const [opened, setOpened] = useState(null);

  const fetcher = useCallback(
    (query) =>
      platformApi.errors({
        ...query,
        severity: severity || undefined,
        resolved: resolved || undefined,
        sinceHours: sinceHours || undefined,
      }),
    [severity, resolved, sinceHours],
  );
  const { items, meta, loading, error, isEmpty, setPage, setFilter, query, reload } =
    useList(fetcher);

  const columns = [
    {
      key: 'what',
      header: 'Error',
      render: (e) => (
        <div className="min-w-0 space-y-1">
          <p className="truncate font-medium text-gray-900 dark:text-gray-100">{e.code ?? `HTTP ${e.statusCode}`}</p>
          <p className="truncate text-xs text-gray-500 dark:text-gray-400" title={e.message}>
            {e.message}
          </p>
        </div>
      ),
    },
    {
      key: 'where',
      header: 'Where',
      hideOnMobile: true,
      render: (e) => (
        <NameCell
          title={`${e.method ?? ''} ${e.routePattern ?? e.endpoint ?? ''}`.trim()}
          subtitle={e.schoolName}
        />
      ),
    },
    {
      key: 'severity',
      header: 'Severity',
      render: (e) => <Badge tone={SEVERITY_TONE[e.severity] ?? 'idle'}>{e.severity}</Badge>,
    },
    {
      key: 'when',
      header: 'When',
      render: (e) => (
        <span className="whitespace-nowrap text-sm text-gray-600 dark:text-gray-300">
          {formatDistanceToNow(new Date(e.occurredAt), { addSuffix: true })}
        </span>
      ),
    },
    {
      key: 'state',
      header: '',
      align: 'right',
      render: (e) =>
        e.resolvedAt ? (
          <Badge tone="ok">Resolved</Badge>
        ) : (
          <RowActions>
            <Button variant="ghost" size="sm" aria-label={`Open ${e.errorId}`} onClick={() => setOpened(e.errorId)}>
              Open
            </Button>
          </RowActions>
        ),
    },
  ];

  return (
    <div className="space-y-4">
      <DataTable
        columns={columns}
        items={items}
        meta={meta}
        loading={loading}
        error={error}
        isEmpty={isEmpty}
        onPage={setPage}
        sort={query.sort}
        onSort={(next) => setFilter({ sort: next })}
        onRefresh={reload}
        refreshing={loading}
        onRetry={reload}
        emptyTitle="Nothing broke"
        emptyDescription="No errors recorded in this window. Widen it if you are looking for something older."
        toolbar={
          <>
            <Select
              aria-label="Filter by severity"
              value={severity}
              onChange={(e) => setSeverity(e.target.value)}
              options={[
                { value: '', label: 'Any severity' },
                { value: 'CRITICAL', label: 'Critical' },
                { value: 'HIGH', label: 'High' },
                { value: 'MEDIUM', label: 'Medium' },
                { value: 'LOW', label: 'Low' },
              ]}
            />
            <Select
              aria-label="Filter by state"
              value={resolved}
              onChange={(e) => setResolved(e.target.value)}
              options={[
                { value: 'false', label: 'Unresolved' },
                { value: 'true', label: 'Resolved' },
                { value: '', label: 'Both' },
              ]}
            />
            <Select
              aria-label="Time window"
              value={sinceHours}
              onChange={(e) => setSinceHours(e.target.value)}
              options={WINDOWS}
            />
          </>
        }
      />

      {opened && (
        <ErrorDetailModal
          errorId={opened}
          onClose={() => setOpened(null)}
          onResolved={() => {
            setOpened(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

/**
 * The one place a stack trace is shown.
 *
 * It is here rather than in the list because a list carrying thousands of them
 * would be both enormous and a far larger thing to have leaked by a bug in the
 * client. The server serves it from this endpoint alone.
 */
function ErrorDetailModal({ errorId, onClose, onResolved }) {
  const [note, setNote] = useState('');

  const fetcher = useCallback(() => platformApi.error(errorId), [errorId]);
  const { data, loading, error, reload } = useRecord(fetcher, errorId);

  const resolve = useMutation(() => platformApi.resolveError(errorId, note));

  const submit = async () => {
    const result = await resolve.run();
    if (result.ok) onResolved();
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={errorId}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={resolve.loading}>
            Close
          </Button>
          <Button onClick={submit} loading={resolve.loading} disabled={note.trim().length === 0}>
            Mark resolved
          </Button>
        </>
      }
    >
      {loading && <LoadingState label="Loading the error record…" />}
      {error && <ErrorState error={error} onRetry={reload} />}

      {data && (
        <div className="space-y-4">
          <Alert variant="error" title={data.code ?? `HTTP ${data.statusCode}`}>
            {data.message}
          </Alert>

          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            <DescriptionItem label="Severity">{data.severity}</DescriptionItem>
            <DescriptionItem label="Category">{data.category}</DescriptionItem>
            <DescriptionItem label="Endpoint">{`${data.method ?? ''} ${data.endpoint ?? '—'}`}</DescriptionItem>
            <DescriptionItem label="School">{data.schoolName ?? 'Platform'}</DescriptionItem>
            <DescriptionItem label="User">{data.userName ? `${data.userName} (${data.role})` : null}</DescriptionItem>
            <DescriptionItem label="When">
              {format(new Date(data.occurredAt), 'd MMM yyyy, HH:mm:ss')}
            </DescriptionItem>
            <DescriptionItem label="Correlation ID">
              {data.correlationId ? <IdCell value={data.correlationId} /> : null}
            </DescriptionItem>
            <DescriptionItem label="Took">{data.durationMs ? `${data.durationMs} ms` : null}</DescriptionItem>
          </dl>

          {data.stack && (
            <details className="rounded-lg bg-gray-50 dark:bg-gray-800 p-3 ring-1 ring-gray-200 dark:ring-gray-700">
              <summary className="cursor-pointer text-sm font-medium text-gray-700 dark:text-gray-300">
                Stack trace
              </summary>
              <pre className="mt-2 max-h-64 overflow-auto text-xs leading-relaxed text-gray-600 dark:text-gray-300">
                {data.stack}
              </pre>
            </details>
          )}

          {resolve.error && (
            <Alert variant="error" correlationId={resolve.error.correlationId}>
              {resolve.error.message}
            </Alert>
          )}

          <Textarea
            label="What was done"
            required
            hint="Kept on the record and in the audit trail."
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      )}
    </Drawer>
  );
}

/* -------------------------------------------------------------------------- */
/* Security                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Attempts, not actions.
 *
 * A single failed login is noise; the value is in the pattern, which is why
 * this list is filterable by event and defaults to the last 24 hours. A
 * cross-tenant attempt is the one that matters most here — in a product
 * holding children's locations, somebody reaching for another school's data is
 * the event the whole tenancy design exists to make visible.
 */
function SecurityTab() {
  const [event, setEvent] = useState('');
  const [sinceHours, setSinceHours] = useState('24');
  /*
   * Defaults to hiding the operator's own authorized access. Browsing one
   * tenant writes a record per request, and leaving those in buries the row
   * that actually means something under a page of the reader's own footprints.
   */
  const [excludeAuthorized, setExcludeAuthorized] = useState('true');

  const fetcher = useCallback(
    (query) =>
      platformApi.securityLogs({
        ...query,
        event: event || undefined,
        sinceHours: sinceHours || undefined,
        excludeAuthorized: excludeAuthorized || undefined,
      }),
    [event, sinceHours, excludeAuthorized],
  );
  const { items, meta, loading, error, isEmpty, setPage, setFilter, query, reload } =
    useList(fetcher);

  const columns = [
    {
      key: 'event',
      header: 'Event',
      render: (log) => (
        <div className="space-y-1">
          <Badge tone={SEVERITY_TONE[log.severity] ?? 'idle'} dot>
            {log.event.replace(/_/g, ' ').toLowerCase()}
          </Badge>
          {log.detail?.authorized && (
            <p className="text-xs text-gray-500 dark:text-gray-400">Authorized platform access</p>
          )}
        </div>
      ),
    },
    {
      key: 'who',
      header: 'Who',
      render: (log) => (
        <NameCell
          title={
            log.userId
              ? `${log.userId.firstName} ${log.userId.lastName ?? ''}`.trim()
              : (log.identifier ?? 'Unknown')
          }
          subtitle={log.role ?? log.ip}
        />
      ),
    },
    {
      key: 'school',
      header: 'School',
      hideOnMobile: true,
      render: (log) => (
        <NameCell
          title={log.schoolId?.name ?? 'Platform'}
          subtitle={log.targetSchoolId ? `reached for ${log.targetSchoolId.name}` : undefined}
        />
      ),
    },
    {
      key: 'where',
      header: 'Endpoint',
      hideOnMobile: true,
      render: (log) => (
        <span className="font-mono text-xs text-gray-500 dark:text-gray-400">
          {`${log.method ?? ''} ${log.endpoint ?? '—'}`.trim()}
        </span>
      ),
    },
    {
      key: 'when',
      header: 'When',
      render: (log) => (
        <span className="whitespace-nowrap text-sm text-gray-600 dark:text-gray-300">
          {formatDistanceToNow(new Date(log.occurredAt), { addSuffix: true })}
        </span>
      ),
    },
  ];

  return (
    <DataTable
      columns={columns}
      items={items}
      meta={meta}
      loading={loading}
      error={error}
      isEmpty={isEmpty}
      onPage={setPage}
      sort={query.sort}
      onSort={(next) => setFilter({ sort: next })}
      onRefresh={reload}
      refreshing={loading}
      onRetry={reload}
      rowKey={(row) => row._id}
      emptyTitle="Nothing attempted"
      emptyDescription="No security events in this window."
      toolbar={
        <>
          <Select
            aria-label="Filter by event"
            value={event}
            onChange={(e) => setEvent(e.target.value)}
            options={[
              { value: '', label: 'Any event' },
              { value: 'LOGIN_FAILED', label: 'Failed login' },
              { value: 'LOGIN_LOCKED', label: 'Account locked' },
              { value: 'CROSS_TENANT_ATTEMPT', label: 'Cross-tenant' },
              { value: 'REFRESH_REUSE_DETECTED', label: 'Token replay' },
              { value: 'PERMISSION_DENIED', label: 'Permission denied' },
              { value: 'RELATIONSHIP_DENIED', label: 'Relationship denied' },
              { value: 'UNAUTHORIZED_ROOM_JOIN', label: 'Socket room refused' },
              { value: 'RATE_LIMIT_TRIPPED', label: 'Rate limited' },
            ]}
          />
          <Select
            aria-label="Time window"
            value={sinceHours}
            onChange={(e) => setSinceHours(e.target.value)}
            options={WINDOWS}
          />
          <Select
            aria-label="Authorized platform access"
            value={excludeAuthorized}
            onChange={(e) => setExcludeAuthorized(e.target.value)}
            options={[
              { value: 'true', label: 'Attempts only' },
              { value: '', label: 'Include my own access' },
            ]}
          />
        </>
      }
    />
  );
}

/* -------------------------------------------------------------------------- */
/* Audit                                                                      */
/* -------------------------------------------------------------------------- */

function AuditTab() {
  const [crossTenantOnly, setCrossTenantOnly] = useState('');
  const [sinceHours, setSinceHours] = useState('168');

  const fetcher = useCallback(
    (query) =>
      platformApi.auditLogs({
        ...query,
        crossTenantOnly: crossTenantOnly || undefined,
        sinceHours: sinceHours || undefined,
      }),
    [crossTenantOnly, sinceHours],
  );
  const { items, meta, loading, error, isEmpty, setPage, setFilter, query, reload } =
    useList(fetcher);

  const columns = [
    {
      key: 'action',
      header: 'Action',
      render: (log) => (
        <div className="space-y-1">
          <p className="font-medium text-gray-900 dark:text-gray-100">{log.action.replace(/_/g, ' ').toLowerCase()}</p>
          {log.target?.label && <p className="text-xs text-gray-500 dark:text-gray-400">{log.target.label}</p>}
        </div>
      ),
    },
    {
      key: 'actor',
      header: 'By',
      render: (log) => (
        <div className="space-y-1">
          <NameCell title={log.actor?.name ?? 'System'} subtitle={log.actor?.role} />
          {log.actor?.crossTenant && (
            <Badge tone="warn" dot>
              Cross-tenant
            </Badge>
          )}
        </div>
      ),
    },
    {
      key: 'school',
      header: 'School',
      hideOnMobile: true,
      render: (log) => <span className="text-gray-700 dark:text-gray-300">{log.schoolId?.name ?? 'Platform'}</span>,
    },
    {
      key: 'when',
      header: 'When',
      render: (log) => (
        <span className="whitespace-nowrap text-sm text-gray-600 dark:text-gray-300">
          {format(new Date(log.occurredAt), 'd MMM, HH:mm')}
        </span>
      ),
    },
  ];

  return (
    <DataTable
      columns={columns}
      items={items}
      meta={meta}
      loading={loading}
      error={error}
      isEmpty={isEmpty}
      onPage={setPage}
      sort={query.sort}
      onSort={(next) => setFilter({ sort: next })}
      onRefresh={reload}
      refreshing={loading}
      onRetry={reload}
      rowKey={(row) => row._id}
      emptyTitle="No recorded actions"
      emptyDescription="State-changing actions across every school appear here."
      toolbar={
        <>
          <Select
            aria-label="Filter the actor"
            value={crossTenantOnly}
            onChange={(e) => setCrossTenantOnly(e.target.value)}
            options={[
              { value: '', label: 'Everyone' },
              { value: 'true', label: 'System administrators only' },
            ]}
          />
          <Select
            aria-label="Time window"
            value={sinceHours}
            onChange={(e) => setSinceHours(e.target.value)}
            options={WINDOWS}
          />
        </>
      }
    />
  );
}

export default PlatformPage;
