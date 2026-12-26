import { useCallback, useMemo, useState } from 'react';
import { format, formatDistanceToNow } from 'date-fns';
import {
  AlertTriangle,
  Building2,
  Bus as BusIcon,
  CreditCard,
  Eye,
  Pencil,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';

import { platform as platformApi } from '../../api/resources.js';
import { useDispatch } from 'react-redux';
import { useList, useRecord, useMutation, useDebounced } from '../../hooks/useResource.js';
import { usePermission } from '../../hooks/useAuth.js';
import { OrgChartPage } from '../orgchart/OrgChartPage.jsx';
import { BillingTab } from './BillingTab.jsx';
import { BroadcastsTab } from './BroadcastsTab.jsx';
import { AnalyticsTab } from './AnalyticsTab.jsx';
import { addToast } from '../../store/uiSlice.js';
import { SellDrawer } from './SellDrawer.jsx';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { roleLabel } from '../../constants/roles.js';
import { SchoolFormModal } from './SchoolFormModal.jsx';
import { TemporaryPasswordDialog } from '../accounts/TemporaryPasswordDialog.jsx';
import {
  Alert,
  Badge,
  ActionIcon,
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
        { value: 'analytics', label: 'Analytics', permission: P.PLATFORM_ANALYTICS_VIEW },
        { value: 'schools', label: 'Schools', permission: P.SCHOOL_VIEW },
        { value: 'chart', label: 'Org chart', permission: P.ORG_CHART_VIEW },
        { value: 'billing', label: 'Billing', permission: P.SUBSCRIPTION_VIEW },
        { value: 'broadcasts', label: 'Broadcasts', permission: P.PLATFORM_BROADCAST },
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

  const tabBar = {
    tabs,
    activeTab: active,
    onTabChange: setTab,
    tabsLabel: 'Platform sections',
    panelId: PANEL_ID,
  };

  return (
    <div className="space-y-4">
      {/*
        Overview is a dashboard, not a list, so it has no box for the strip to
        sit on and keeps one of its own. The other four hand it to their table.
      */}
      {(active === 'overview' ||
        active === 'analytics' ||
        active === 'chart' ||
        active === 'billing') && (
        <Tabs tabs={tabs} value={active} onChange={setTab} label="Platform sections" panelId={PANEL_ID} />
      )}

      <div id={PANEL_ID} role="tabpanel" aria-labelledby={`tab-${active}`} tabIndex={-1}>
        {active === 'overview' && <OverviewTab />}
        {active === 'analytics' && <AnalyticsTab />}
        {active === 'chart' && <OrgChartPage />}
        {active === 'billing' && <BillingTab />}
        {active === 'schools' && <SchoolsTab tabBar={tabBar} />}
        {active === 'broadcasts' && <BroadcastsTab tabBar={tabBar} />}
        {active === 'errors' && <ErrorsTab tabBar={tabBar} />}
        {active === 'security' && <SecurityTab tabBar={tabBar} />}
        {active === 'audit' && <AuditTab tabBar={tabBar} />}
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
          Each one revoked a whole token family and signed that device out. Two tabs racing the
          same cookie no longer count — those are tolerated and recorded separately — so these
          are replays from outside the grace window, which is what theft looks like.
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
                // `roleLabel`, not the raw constant: "SCHOOL ADMIN" is the
                // enum shouting, and every other screen says "School
                // administrator".
                <DescriptionItem key={role} label={roleLabel(role)}>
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

function SchoolsTab({ tabBar }) {
  const { can } = usePermission();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [changing, setChanging] = useState(null);
  const [editing, setEditing] = useState(null);
  const [selling, setSelling] = useState(null);
  const [issued, setIssued] = useState(null);
  /* `SA-14`. Kept here rather than in `DataTable`: one screen needs it. */
  const [picked, setPicked] = useState([]);
  const [bulk, setBulk] = useState(false);
  const debouncedSearch = useDebounced(search);

  const fetcher = useCallback(
    (query) => platformApi.schools({ ...query, q: debouncedSearch, status: status || undefined }),
    [debouncedSearch, status],
  );
  const { items, meta, loading, error, isEmpty, setPage, setFilter, query, reload } =
    useList(fetcher);

  const toggle = (id) =>
    setPicked((current) =>
      current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
    );

  const columns = [
    /*
     * `SA-14`. Only for an operator who could change a status anyway — a
     * column of checkboxes that leads nowhere is worse than no column.
     */
    ...(can(P.SCHOOL_SUSPEND)
      ? [
          {
            key: 'pick',
            header: '',
            render: (s) => (
              <input
                type="checkbox"
                checked={picked.includes(s._id)}
                onChange={() => toggle(s._id)}
                aria-label={`Select ${s.name}`}
                className="size-4 rounded-sm border-gray-300 text-brand-500 focus:ring-brand-400 dark:border-gray-600 dark:bg-gray-700"
              />
            ),
          },
        ]
      : []),
    {
      key: 'name',
      sortKey: 'name',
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
      sortKey: 'createdAt',
      header: 'Joined',
      hideOnMobile: true,
      render: (s) => (
        <span className="text-gray-700 dark:text-gray-300">{format(new Date(s.createdAt), 'MMM yyyy')}</span>
      ),
    },
    {
      key: 'status',
      sortKey: 'status',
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
              <ActionIcon
                intent="edit"
                icon={Pencil}
                label={`Edit ${s.name}`}
                onClick={() => setEditing(s)}
              />
            )}
            {can(P.SCHOOL_SUSPEND) && (
              <ActionIcon
                intent="flag"
                icon={ShieldCheck}
                label={`Change the status of ${s.name}`}
                onClick={() => setChanging(s)}
              />
            )}
            {/*
              `SA-19`, `SA-20`. On the school's own row because a sale belongs
              to a school rather than to the catalogue — and because without
              it the subscribe and quotation endpoints had no way in at all.
            */}
            {can(P.SUBSCRIPTION_MANAGE) && (
              <ActionIcon
                intent="manage"
                icon={CreditCard}
                label={`Billing for ${s.name}`}
                onClick={() => setSelling(s)}
              />
            )}
          </RowActions>
        ),
    },
  ];

  /*
   * In the table's own toolbar: it acts on this list, so it belongs to it —
   * at the toolbar's height there, and at full size in the empty state, where
   * it is the only thing on the screen worth clicking.
   */
  const addButton = (size) =>
    can(P.SCHOOL_CREATE) && (
      <Button size={size} icon={Plus} onClick={() => setEditing({})}>
        Add school
      </Button>
    );

  /*
   * `SA-14`. Appears only once something is selected, and says how many —
   * "change 11 schools" is a different decision from "change the status",
   * and the button is the last place to say so.
   */
  const toolbarActions = (
    <div className="flex items-center gap-2">
      {picked.length > 0 && can(P.SCHOOL_SUSPEND) && (
        <Button size="sm" variant="secondary" icon={ShieldCheck} onClick={() => setBulk(true)}>
          Change {picked.length} {picked.length === 1 ? 'school' : 'schools'}
        </Button>
      )}
      {addButton('sm')}
    </div>
  );

  return (
    <div className="space-y-4">
      <DataTable
        {...tabBar}
        actions={toolbarActions}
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
        emptyAction={addButton('md')}
        sort={query.sort}
        onSort={(next) => setFilter({ sort: next })}
        filters={[
          {
            key: 'status',
            label: 'Status',
            value: status,
            onChange: setStatus,
            options: [
              { value: '', label: 'Any status' },
              { value: 'ACTIVE', label: 'Active' },
              { value: 'TRIAL', label: 'Trial' },
              { value: 'SUSPENDED', label: 'Suspended' },
              { value: 'CANCELLED', label: 'Cancelled' },
            ],
          },
        ]}
      />

      {selling && (
        <SellDrawer
          school={selling}
          onClose={() => setSelling(null)}
          onDone={reload}
        />
      )}

      {bulk && (
        <BulkStatusDrawer
          schoolIds={picked}
          schools={items.filter((s) => picked.includes(s._id))}
          onClose={() => setBulk(false)}
          onDone={() => {
            setBulk(false);
            setPicked([]);
            reload();
          }}
        />
      )}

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

/** The statuses an operator may set, in the order they are offered. */
const SCHOOL_STATUS_VALUES = ['ACTIVE', 'SUSPENDED', 'TRIAL', 'CANCELLED'];

/**
 * Change the status of several schools at once (`SA-14`).
 *
 * It names the schools rather than the count alone. "Suspend 11 schools" is
 * a number; a list is a thing an operator can check, and this is the one
 * action on the platform plane that stops eleven tenants working at once.
 *
 * A suspension needs a reason here exactly as it does for a single school —
 * eleven suspensions with no reason recorded is eleven times the problem.
 * The server enforces it too; this only saves the round trip.
 */
function BulkStatusDrawer({ schoolIds, schools, onClose, onDone }) {
  const dispatch = useDispatch();
  const [status, setStatus] = useState(SCHOOL_STATUS_VALUES[0]);
  const [reason, setReason] = useState('');
  const [result, setResult] = useState(null);

  const { run, loading, error } = useMutation(platformApi.bulkSetSchoolStatus);

  const needsReason = status === 'SUSPENDED';
  const ready = !needsReason || reason.trim().length > 0;

  const apply = async () => {
    const outcome = await run({ schoolIds, status, reason: reason.trim() || undefined });
    if (!outcome) return;

    setResult(outcome);

    dispatch(
      addToast({
        variant: outcome.failed > 0 ? 'warning' : 'success',
        message: `${outcome.changed} of ${outcome.requested} schools changed.`,
      }),
    );

    if (outcome.failed === 0) onDone();
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Change ${schoolIds.length} ${schoolIds.length === 1 ? 'school' : 'schools'}`}
      description="The same status, applied to each one. Every school keeps its own audit record."
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={result ? onDone : onClose}>
            {result ? 'Done' : 'Cancel'}
          </Button>
          {!result && (
            <Button disabled={!ready} loading={loading} onClick={apply}>
              Apply
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        {error && <Alert variant="error">{error.message}</Alert>}

        {!result && (
          <>
            <Select
              label="New status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              options={SCHOOL_STATUS_VALUES.map((v) => ({
                value: v,
                label: v.charAt(0) + v.slice(1).toLowerCase(),
              }))}
            />

            <Textarea
              label={needsReason ? 'Reason (required)' : 'Reason'}
              rows={3}
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
              hint={
                needsReason
                  ? 'Recorded against every school and shown to its administrators.'
                  : 'Clears any suspension reason these schools are carrying.'
              }
            />

            {needsReason && (
              <Alert variant="warning">
                Suspending stops these schools creating records. Reading, safety actions and a trip
                already running are unaffected.
              </Alert>
            )}

            <section>
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                Schools
              </h3>
              <ul className="max-h-56 divide-y divide-gray-100 overflow-auto rounded border border-gray-200 text-sm dark:divide-gray-700 dark:border-gray-700">
                {schools.map((s) => (
                  <li key={s._id} className="flex items-center gap-2 px-3 py-1.5">
                    <span className="min-w-0 flex-1 truncate">{s.name}</span>
                    <StatusBadge status={s.status} />
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}

        {/* Per school, because a batch that half worked is the case that matters. */}
        {result && (
          <ul className="divide-y divide-gray-100 rounded border border-gray-200 text-sm dark:divide-gray-700 dark:border-gray-700">
            {result.results.map((r) => (
              <li key={String(r.schoolId)} className="flex items-center gap-2 px-3 py-1.5">
                <span className="min-w-0 flex-1 truncate">{r.name ?? String(r.schoolId)}</span>
                {r.changed ? (
                  <StatusBadge status={r.status} />
                ) : (
                  <span className="truncate text-status-warn">{r.failureReason}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Drawer>
  );
}

/* -------------------------------------------------------------------------- */
/* Errors                                                                     */
/* -------------------------------------------------------------------------- */

function ErrorsTab({ tabBar }) {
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
            <ActionIcon
              intent="view"
              icon={Eye}
              label={`Open ${e.errorId}`}
              onClick={() => setOpened(e.errorId)}
            />
          </RowActions>
        ),
    },
  ];

  return (
    <div className="space-y-4">
      <DataTable
        {...tabBar}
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
        filters={[
          {
            key: 'severity',
            label: 'Severity',
            value: severity,
            onChange: setSeverity,
            options: [
              { value: '', label: 'Any severity' },
              { value: 'CRITICAL', label: 'Critical' },
              { value: 'HIGH', label: 'High' },
              { value: 'MEDIUM', label: 'Medium' },
              { value: 'LOW', label: 'Low' },
            ],
          },
          {
            key: 'resolved',
            label: 'State',
            value: resolved,
            // Unresolved is the useful default, so it is what "clear" returns
            // to — clearing should not bury today's errors in last month's
            // closed ones.
            defaultValue: 'false',
            onChange: setResolved,
            options: [
              { value: 'false', label: 'Unresolved' },
              { value: 'true', label: 'Resolved' },
              { value: '', label: 'Both' },
            ],
          },
          {
            key: 'sinceHours',
            label: 'Time window',
            value: sinceHours,
            defaultValue: sinceHours,
            onChange: setSinceHours,
            options: WINDOWS,
          },
        ]}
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
function SecurityTab({ tabBar }) {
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
      {...tabBar}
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
      filters={[
        {
          key: 'event',
          label: 'Event',
          value: event,
          onChange: setEvent,
          options: [
            { value: '', label: 'Any event' },
            { value: 'LOGIN_FAILED', label: 'Failed login' },
            { value: 'LOGIN_LOCKED', label: 'Account locked' },
            { value: 'CROSS_TENANT_ATTEMPT', label: 'Cross-tenant' },
            { value: 'REFRESH_REUSE_DETECTED', label: 'Token replay' },
            { value: 'REFRESH_RACE_TOLERATED', label: 'Token race' },
            { value: 'PERMISSION_DENIED', label: 'Permission denied' },
            { value: 'RELATIONSHIP_DENIED', label: 'Relationship denied' },
            { value: 'UNAUTHORIZED_ROOM_JOIN', label: 'Socket room refused' },
            { value: 'RATE_LIMIT_TRIPPED', label: 'Rate limited' },
          ],
        },
        {
          key: 'sinceHours',
          label: 'Time window',
          value: sinceHours,
          defaultValue: sinceHours,
          onChange: setSinceHours,
          options: WINDOWS,
        },
        {
          key: 'excludeAuthorized',
          label: 'Authorized platform access',
          value: excludeAuthorized,
          defaultValue: 'true',
          onChange: setExcludeAuthorized,
          options: [
            { value: 'true', label: 'Attempts only' },
            { value: '', label: 'Include my own access' },
          ],
        },
      ]}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* Audit                                                                      */
/* -------------------------------------------------------------------------- */

function AuditTab({ tabBar }) {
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
      {...tabBar}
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
      filters={[
        {
          key: 'crossTenantOnly',
          label: 'Actor',
          value: crossTenantOnly,
          onChange: setCrossTenantOnly,
          options: [
            { value: '', label: 'Everyone' },
            { value: 'true', label: 'System administrators only' },
          ],
        },
        {
          key: 'sinceHours',
          label: 'Time window',
          value: sinceHours,
          defaultValue: sinceHours,
          onChange: setSinceHours,
          options: WINDOWS,
        },
      ]}
    />
  );
}

export default PlatformPage;
